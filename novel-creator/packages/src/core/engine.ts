/**
 * core/engine —— 引擎组合根
 * 职责：解析 → 静态校验 → 调度 → 断点 → 账本 → 汇总。
 * 不碰 DOM、不碰网络、不碰任何宿主 API。
 */

import type { ContentCache } from './content-cache.ts';
import { MemoryContentCache } from './content-cache.ts';
import type { CheckpointStore, NodeCheckpoint } from './checkpoint.ts';
import { MemoryCheckpointStore } from './checkpoint.ts';
import { createNodeContext } from './context.ts';
import { CancelledError, EngineError, isRetryable, toEngineError } from './errors.ts';
import type { EngineEvent, EventSink } from './events.ts';
import { CharacterFunctionRegistry } from './function-registry.ts';
import type { FunctionAccessPolicy } from './function-registry.ts';
import { buildIndex, parseRef, refToString, topologicalOrder, validateWorkflow } from './graph.ts';
import type { GraphIndex } from './graph.ts';
import { hashOf } from './hash.ts';
import type { BudgetConfig, LedgerSnapshot, PriceRule } from './ledger.ts';
import { UsageLedger } from './ledger.ts';
import type { NodeRegistry } from './registry.ts';
import { schedule } from './scheduler.ts';
import type { HostPort } from './host-port.ts';
import type {
  Issue,
  NodeInstance,
  NodeSpec,
  RunStatus,
  UsageDraft,
  UsageRecord,
  NodeExecutionRecord,
  Workflow,
} from './types.ts';
import { parseWorkflow } from './schema.ts';

export interface RetryPolicy {
  /** 含首次的总尝试次数 */
  attempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export interface EngineOptions {
  registry: NodeRegistry;
  host: HostPort;
  checkpoint?: CheckpointStore;
  /** 跨运行内容缓存；不填则节点缓存声明不生效，断点恢复仍可用 */
  cache?: ContentCache;
  /** 角色 functions 的 handler 注册表；不填则 functions 只能投影，不能执行 */
  functions?: CharacterFunctionRegistry;
  /** 默认的角色函数权限；可在 RunOptions.functionAccess 按运行覆盖 */
  functionAccess?: FunctionAccessPolicy;
  prices?: PriceRule[];
  budget?: BudgetConfig;
  onEvent?: EventSink;
  now?: () => number;
}

export interface RunOptions {
  runId?: string;
  resume?: boolean;
  signal?: AbortSignal;
  maxConcurrency?: number;
  nodeTimeoutMs?: number;
  retry?: Partial<RetryPolicy>;
  /** 运行级变量：长篇上下文等由服务层注入，节点用 ctx.var() 读取 */
  vars?: Record<string, unknown>;
  /** project 作用域缓存的命名空间（通常传项目 ID），防止不同项目串味 */
  cacheNamespace?: string;
  /** 强制本次运行不读内容缓存，但仍写入新结果 */
  bypassCache?: boolean;
  /** 本次运行的角色函数权限与副作用策略；不填只允许 none/read、不授予额外权限 */
  functionAccess?: FunctionAccessPolicy;
}

export interface RunSummary {
  runId: string;
  workflowId: string;
  status: RunStatus;
  records: NodeExecutionRecord[];
  outputs: Record<string, Record<string, unknown>>;
  usage: LedgerSnapshot;
  error: { kind: string; message: string; nodeId: string | null } | null;
  issues: Issue[];
  startedAt: number;
  finishedAt: number;
  durationMs: number;
  /** 断点恢复的节点数 */
  checkpointHits: number;
  /** 内容缓存命中的节点数 */
  cacheHits: number;
  /** 本次运行中走降级输出的节点 id */
  degradedNodes: string[];
}

const DEFAULT_RETRY: RetryPolicy = { attempts: 3, baseDelayMs: 120, maxDelayMs: 2000 };

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new CancelledError());
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort(): void {
      clearTimeout(timer);
      reject(new CancelledError());
    }
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 只有“外部依赖没给出结果”的错误才允许降级。
 * 取消、预算、校验/编程错误永远不能靠 fallback 掩盖。
 */
function fallbackFor(
  spec: NodeSpec,
  error: EngineError,
  aborted: boolean,
): Record<string, unknown> | null {
  const policy = spec.failure;
  if (!policy || policy.mode !== 'fallback' || !policy.outputs) return null;
  if (aborted || error.kind === 'cancelled' || error.kind === 'budget' || error.kind === 'validation') {
    return null;
  }
  const allowed = policy.on ?? (['host', 'timeout', 'unknown'] as const);
  if (!allowed.some((kind) => kind === error.kind)) return null;
  const entries = Object.entries(policy.outputs);
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

export class Engine {
  private readonly registry: NodeRegistry;
  private readonly host: HostPort;
  private readonly checkpoint: CheckpointStore;
  private readonly cache: ContentCache;
  private readonly functions: CharacterFunctionRegistry;
  private readonly functionAccess: FunctionAccessPolicy | undefined;
  private readonly prices: PriceRule[];
  private readonly budget: BudgetConfig;
  private readonly onEvent: EventSink;
  private readonly now: () => number;
  private seq = 0;

  constructor(options: EngineOptions) {
    this.registry = options.registry;
    this.host = options.host;
    this.checkpoint = options.checkpoint ?? new MemoryCheckpointStore();
    this.cache = options.cache ?? new MemoryContentCache({ maxEntries: 0 });
    this.functions = options.functions ?? new CharacterFunctionRegistry();
    this.functionAccess = options.functionAccess;
    this.prices = options.prices ?? [];
    this.budget = options.budget ?? { limit: null, warnRatio: 0.8 };
    this.onEvent = options.onEvent ?? (() => {});
    this.now = options.now ?? Date.now;
  }

  /** 给 UI 用的预检：不执行，只报问题 */
  validate(workflowLike: unknown): Issue[] {
    const workflow = parseWorkflow(workflowLike);
    return validateWorkflow(workflow, (node) => this.registry.specFor(node));
  }

  async run(workflowLike: unknown, options: RunOptions = {}): Promise<RunSummary> {
    const workflow = parseWorkflow(workflowLike);
    const issues = validateWorkflow(workflow, (node) => this.registry.specFor(node));
    if (issues.length > 0) {
      throw new EngineError('validation', '工作流校验未通过：\n' + issues.map((i) => `- ${i.message}`).join('\n'));
    }

    // 提前拓扑检查：环在启动前就报，不留到运行中
    topologicalOrder(workflow);

    // 同一毫秒内连跑多个辅助工作流时，只靠时间戳会撞 ID、覆盖运行记录，追加进程内序号。
    const runId = options.runId ?? `run-${this.now().toString(36)}-${(this.seq++).toString(36)}`;
    const resume = options.resume === true;
    const retry: RetryPolicy = { ...DEFAULT_RETRY, ...options.retry };
    const nodeTimeoutMs = options.nodeTimeoutMs ?? 180_000;
    const maxConcurrency = options.maxConcurrency ?? 4;
    const functionAccess = options.functionAccess ?? this.functionAccess;

    const index = buildIndex(workflow);
    const outputs = new Map<string, unknown>();
    const records: NodeExecutionRecord[] = [];
    const ledger = new UsageLedger(this.prices, this.budget);
    const vars = options.vars ?? {};

    const controller = new AbortController();
    const external = options.signal;
    const onExternalAbort = (): void => controller.abort();
    if (external) {
      if (external.aborted) controller.abort();
      else external.addEventListener('abort', onExternalAbort, { once: true });
    }

    const startedAt = this.now();
    const reuse = { checkpoint: 0, cache: 0 };
    const degraded = new Set<string>();
    this.onEvent({ type: 'run.start', runId, nodeCount: workflow.nodes.length });

    let status: RunStatus = 'completed';
    let error: RunSummary['error'] = null;

    try {
      await schedule({
        workflow,
        index,
        maxConcurrency,
        signal: controller.signal,
        joinFor: (nodeId: string) => {
          const node = index.nodeById.get(nodeId);
          return node ? this.registry.specFor(node)?.join : undefined;
        },
        execute: async (nodeId: string) => {
          await this.executeNode({
            runId,
            workflow,
            index,
            outputs,
            records,
            ledger,
            nodeId,
            resume,
            retry,
            nodeTimeoutMs,
            runSignal: controller.signal,
            emit: this.onEvent,
            vars,
            cacheNamespace: options.cacheNamespace,
            bypassCache: options.bypassCache === true,
            functionAccess,
            reuse,
            degraded,
          });
        },
      });
      status = degraded.size > 0 ? 'partial' : 'completed';
    } catch (e) {
      const err = toEngineError(e, null);
      status = err.kind === 'cancelled' ? 'cancelled' : 'failed';
      error = { kind: err.kind, message: err.message, nodeId: err.nodeId };
    } finally {
      external?.removeEventListener('abort', onExternalAbort);
    }

    const finishedAt = this.now();
    const durationMs = finishedAt - startedAt;

    this.onEvent({ type: 'run.finish', runId, status, durationMs });

    return {
      runId,
      workflowId: workflow.id,
      status,
      records,
      outputs: groupOutputs(outputs),
      usage: ledger.snapshot(),
      error,
      issues,
      startedAt,
      finishedAt,
      durationMs,
      checkpointHits: reuse.checkpoint,
      cacheHits: reuse.cache,
      degradedNodes: [...degraded],
    };
  }

  private async executeNode(args: {
    runId: string;
    workflow: Workflow;
    index: GraphIndex;
    outputs: Map<string, unknown>;
    records: NodeExecutionRecord[];
    ledger: UsageLedger;
    nodeId: string;
    resume: boolean;
    retry: RetryPolicy;
    nodeTimeoutMs: number;
    runSignal: AbortSignal;
    emit: EventSink;
    vars: Record<string, unknown>;
    cacheNamespace: string | undefined;
    bypassCache: boolean;
    functionAccess: FunctionAccessPolicy | undefined;
    reuse: { checkpoint: number; cache: number };
    degraded: Set<string>;
  }): Promise<void> {
    const { nodeId, index, outputs, records, ledger, runSignal, emit, retry, nodeTimeoutMs } = args;
    const node = index.nodeById.get(nodeId);
    if (!node) throw new EngineError('validation', `节点不存在：${nodeId}`);

    const impl = this.registry.get(node.type);
    const spec = this.registry.specFor(node);
    if (!impl || !spec) throw new EngineError('validation', `未注册的节点类型：${node.type}`, nodeId);

    const varsForHash = spec.varDeps
      ? Object.fromEntries(spec.varDeps.map((key) => [key, args.vars[key]]))
      : args.vars;

    const inputHash = this.fingerprint(
      node.id,
      node.type,
      node.params,
      spec.inputs.map((p) => p.id),
      index,
      outputs,
      varsForHash,
      spec.implVersion,
    );
    const cacheKey = this.contentCacheKey({
      node,
      spec,
      index,
      outputs,
      vars: varsForHash,
      runId: args.runId,
      namespace: args.cacheNamespace,
    });
    const startedAt = this.now();

    if (args.resume) {
      const cp = await this.checkpoint.get(args.runId, node.id);
      if (cp && cp.inputHash === inputHash) {
        for (const [key, value] of Object.entries(cp.outputs)) outputs.set(key, value);
        records.push({
          nodeId: node.id,
          nodeType: node.type,
          status: 'reused',
          reuse: 'checkpoint',
          attempts: 0,
          startedAt,
          endedAt: this.now(),
          inputHash,
          usage: null,
          error: null,
        });
        args.reuse.checkpoint += 1;
        emit({ type: 'node.reuse', nodeId: node.id, source: 'checkpoint' });
        return;
      }
    }

    if (!args.bypassCache && cacheKey) {
      const hit = await this.cache.get(cacheKey);
      if (hit) {
        // 缓存存端口相对值，命中后按当前节点 id 重新挂载，跨节点复用不会串 key。
        for (const [portId, value] of Object.entries(hit.outputs)) {
          outputs.set(`${node.id}:${portId}`, value);
        }
        const endedAt = this.now();
        records.push({
          nodeId: node.id,
          nodeType: node.type,
          status: 'reused',
          reuse: 'cache',
          attempts: 0,
          startedAt,
          endedAt,
          inputHash,
          cacheKey,
          usage: null,
          error: null,
        });
        args.reuse.cache += 1;
        emit({ type: 'node.reuse', nodeId: node.id, source: 'cache', cacheKey });
        return;
      }
    }

    let attempt = 0;
    let lastError: EngineError | null = null;

    while (attempt < retry.attempts) {
      attempt += 1;

      if (runSignal.aborted) throw new CancelledError('运行已取消', node.id);

      const timeoutController = new AbortController();
      const timer = setTimeout(() => timeoutController.abort(), nodeTimeoutMs);
      const signal = AbortSignal.any([runSignal, timeoutController.signal]);

      const handle = createNodeContext({
        runId: args.runId,
        node,
        spec,
        index,
        upstreamOutputs: outputs,
        host: this.host,
        signal,
        logger: () => {},
        onToken: (delta) => emit({ type: 'token', nodeId: node.id, delta }),
        vars: args.vars,
        functions: this.functions,
        ...(args.functionAccess ? { functionAccess: args.functionAccess } : {}),
      });

      emit({ type: 'node.start', runId: args.runId, nodeId: node.id, nodeType: node.type, attempt });

      try {
        await impl.compute(node, handle.ctx);

        const usage = handle.collectUsage();
        let usageRecord: UsageRecord | null = null;

        for (const [key, value] of handle.localOutputs) outputs.set(key, value);

        const endedAt = this.now();

        if (usage) {
          usageRecord = ledger.record(usage, endedAt - startedAt);
        }

        const checkpoint: NodeCheckpoint = {
          nodeId: node.id,
          inputHash,
          outputs: Object.fromEntries(handle.localOutputs),
          usage: usage ?? null,
          at: endedAt,
        };
        await this.checkpoint.set(args.runId, checkpoint);

        if (cacheKey) {
          const ttl = spec.cache?.ttlMs;
          const portOutputs = Object.fromEntries(
            [...handle.localOutputs].map(([key, value]) => [key.slice(key.indexOf(':') + 1), value]),
          );
          await this.cache.set({
            key: cacheKey,
            nodeType: node.type,
            outputs: portOutputs,
            usage: usage ?? null,
            createdAt: endedAt,
            expiresAt: typeof ttl === 'number' && ttl > 0 ? endedAt + ttl : null,
            meta: {
              implVersion: spec.implVersion ?? null,
              cacheVersion: spec.cache?.version ?? null,
              runId: args.runId,
              scope: spec.cache?.scope ?? 'none',
            },
          });
        }

        records.push({
          nodeId: node.id,
          nodeType: node.type,
          status: 'completed',
          attempts: attempt,
          startedAt,
          endedAt,
          inputHash,
          ...(cacheKey ? { cacheKey } : {}),
          usage: usageRecord,
          error: null,
        });

        emit({
          type: 'node.complete',
          nodeId: node.id,
          nodeType: node.type,
          outputs: [...handle.localOutputs.keys()],
          ms: endedAt - startedAt,
          cost: usageRecord ? usageRecord.cost : null,
        });

        if (usage) {
          const snapshot = ledger.snapshot();
          emit({
            type: 'usage',
            inputTokens: snapshot.inputTokens,
            outputTokens: snapshot.outputTokens,
            cost: snapshot.cost,
            warning: snapshot.warning,
          });
          ledger.assertWithinBudget();
        }

        return;
      } catch (e) {
        const mapped = timeoutController.signal.aborted
          ? new EngineError('timeout', `节点 ${node.id} 超时（${nodeTimeoutMs}ms）`, node.id)
          : toEngineError(e, node.id);

        if (runSignal.aborted) throw new CancelledError('运行已取消', node.id);

        lastError = mapped;

        if (attempt >= retry.attempts || !isRetryable(mapped)) {
          const fallback = fallbackFor(spec, mapped, runSignal.aborted);
          if (fallback) {
            const ports = Object.keys(fallback);
            const unknown = ports.filter((portId) => !spec.outputs.some((p) => p.id === portId));
            if (unknown.length > 0) {
              throw new EngineError(
                'validation',
                `节点 ${node.id} 的降级输出端口无效：${unknown.join(', ')}`,
                node.id,
              );
            }
            for (const [portId, value] of Object.entries(fallback)) {
              outputs.set(`${node.id}:${portId}`, value);
            }
            const endedAt = this.now();
            records.push({
              nodeId: node.id,
              nodeType: node.type,
              status: 'degraded',
              attempts: attempt,
              startedAt,
              endedAt,
              inputHash,
              usage: null,
              error: { kind: mapped.kind, message: mapped.message },
            });
            args.degraded.add(node.id);
            emit({
              type: 'node.degraded',
              nodeId: node.id,
              nodeType: node.type,
              error: mapped.toInfo(),
              outputs: ports,
            });
            return;
          }

          records.push({
            nodeId: node.id,
            nodeType: node.type,
            status: 'failed',
            attempts: attempt,
            startedAt,
            endedAt: this.now(),
            inputHash,
            usage: null,
            error: { kind: mapped.kind, message: mapped.message },
          });
          emit({ type: 'node.error', nodeId: node.id, nodeType: node.type, error: mapped.toInfo() });
          throw mapped;
        }

        const delayMs = Math.min(retry.baseDelayMs * 2 ** (attempt - 1), retry.maxDelayMs);
        emit({ type: 'node.retry', nodeId: node.id, attempt, delayMs, reason: mapped.message });
        await sleep(delayMs, runSignal);
      } finally {
        clearTimeout(timer);
      }
    }

    throw lastError ?? new EngineError('unknown', `节点 ${node.id} 执行失败`, node.id);
  }

  private fingerprint(
    nodeId: string,
    nodeType: string,
    params: Record<string, unknown>,
    portIds: string[],
    index: GraphIndex,
    outputs: Map<string, unknown>,
    vars: Record<string, unknown>,
    implVersion?: string,
  ): string {
    return hashOf({
      type: nodeType,
      params,
      inbound: this.inboundFingerprint(nodeId, portIds, index, outputs),
      vars,
      implVersion: implVersion ?? null,
    });
  }

  /**
   * 内容缓存 key 与断点指纹分开：
   * - 断点看“整颗节点 + 全部参数”，代码/参数一变就重跑；
   * - 缓存允许 keyFields 只盯真正影响产出的参数，并显式带 scope/version/namespace。
   */
  private contentCacheKey(args: {
    node: NodeInstance;
    spec: NodeSpec;
    index: GraphIndex;
    outputs: Map<string, unknown>;
    vars: Record<string, unknown>;
    runId: string;
    namespace: string | undefined;
  }): string {
    const policy = args.spec.cache;
    if (!policy || policy.scope === 'none') return '';

    const params = policy.keyFields
      ? Object.fromEntries(policy.keyFields.map((key) => [key, args.node.params[key]]))
      : args.node.params;

    return hashOf({
      type: args.node.type,
      implVersion: args.spec.implVersion ?? null,
      cacheVersion: policy.version ?? null,
      scope: policy.scope,
      namespace:
        policy.scope === 'project'
          ? (args.namespace ?? 'project:default')
          : policy.scope === 'run'
            ? args.runId
            : 'global',
      params,
      inbound: this.inboundFingerprint(
        args.node.id,
        args.spec.inputs.map((p) => p.id),
        args.index,
        args.outputs,
      ),
      vars: args.vars,
    });
  }

  private inboundFingerprint(
    nodeId: string,
    portIds: string[],
    index: GraphIndex,
    outputs: Map<string, unknown>,
  ): Array<{ port: string; from: Array<{ ref: string; hash: string }> }> {
    return portIds.map((portId) => {
      const refs = index.incoming.get(`${nodeId}:${portId}`) ?? [];
      return {
        port: portId,
        from: refs.map((r) => {
          const key = refToString(r);
          return { ref: key, hash: hashOf(outputs.get(key)) };
        }),
      };
    });
  }
}

function groupOutputs(outputs: Map<string, unknown>): Record<string, Record<string, unknown>> {
  const grouped: Record<string, Record<string, unknown>> = {};
  for (const [key, value] of outputs) {
    const ref = parseRef(key);
    if (!ref) continue;
    const bucket = grouped[ref.nodeId] ?? {};
    bucket[ref.portId] = value;
    grouped[ref.nodeId] = bucket;
  }
  return grouped;
}

export type { UsageDraft };
