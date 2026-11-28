/**
 * core/engine —— 引擎组合根
 * 职责：解析 → 静态校验 → 调度 → 断点 → 账本 → 汇总。
 * 不碰 DOM、不碰网络、不碰任何宿主 API。
 */

import type { CheckpointStore, NodeCheckpoint } from './checkpoint.ts';
import { MemoryCheckpointStore } from './checkpoint.ts';
import { createNodeContext } from './context.ts';
import { CancelledError, EngineError, isRetryable, toEngineError } from './errors.ts';
import type { EngineEvent, EventSink } from './events.ts';
import { buildIndex, parseRef, refToString, topologicalOrder, validateWorkflow } from './graph.ts';
import type { GraphIndex } from './graph.ts';
import { hashOf } from './hash.ts';
import type { BudgetConfig, LedgerSnapshot, PriceRule } from './ledger.ts';
import { UsageLedger } from './ledger.ts';
import type { NodeRegistry } from './registry.ts';
import { schedule } from './scheduler.ts';
import type { HostPort } from './host-port.ts';
import type { Issue, RunStatus, UsageDraft, UsageRecord, NodeExecutionRecord, Workflow } from './types.ts';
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

export class Engine {
  private readonly registry: NodeRegistry;
  private readonly host: HostPort;
  private readonly checkpoint: CheckpointStore;
  private readonly prices: PriceRule[];
  private readonly budget: BudgetConfig;
  private readonly onEvent: EventSink;
  private readonly now: () => number;
  private seq = 0;

  constructor(options: EngineOptions) {
    this.registry = options.registry;
    this.host = options.host;
    this.checkpoint = options.checkpoint ?? new MemoryCheckpointStore();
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
    this.onEvent({ type: 'run.start', runId, nodeCount: workflow.nodes.length });

    let status: RunStatus = 'completed';
    let error: RunSummary['error'] = null;

    try {
      await schedule({
        workflow,
        index,
        maxConcurrency,
        signal: controller.signal,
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
          });
        },
      });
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
  }): Promise<void> {
    const { nodeId, index, outputs, records, ledger, runSignal, emit, retry, nodeTimeoutMs } = args;
    const node = index.nodeById.get(nodeId);
    if (!node) throw new EngineError('validation', `节点不存在：${nodeId}`);

    const impl = this.registry.get(node.type);
    const spec = this.registry.specFor(node);
    if (!impl || !spec) throw new EngineError('validation', `未注册的节点类型：${node.type}`, nodeId);

    const inputHash = this.fingerprint(
      node.id,
      node.type,
      node.params,
      spec.inputs.map((p) => p.id),
      index,
      outputs,
      args.vars,
    );
    const startedAt = this.now();

    if (args.resume) {
      const cp = await this.checkpoint.get(args.runId, node.id);
      if (cp && cp.inputHash === inputHash) {
        for (const [key, value] of Object.entries(cp.outputs)) outputs.set(key, value);
        records.push({
          nodeId: node.id,
          nodeType: node.type,
          status: 'reused',
          attempts: 0,
          startedAt,
          endedAt: this.now(),
          inputHash,
          usage: null,
          error: null,
        });
        emit({ type: 'node.reuse', nodeId: node.id });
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

        records.push({
          nodeId: node.id,
          nodeType: node.type,
          status: 'completed',
          attempts: attempt,
          startedAt,
          endedAt,
          inputHash,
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
  ): string {
    const inbound = portIds.map((portId) => {
      const refs = index.incoming.get(`${nodeId}:${portId}`) ?? [];
      return {
        port: portId,
        from: refs.map((r) => {
          const key = refToString(r);
          return { ref: key, hash: hashOf(outputs.get(key)) };
        }),
      };
    });

    return hashOf({ type: nodeType, params, inbound, vars });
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
