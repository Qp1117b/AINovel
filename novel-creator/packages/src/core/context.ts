/**
 * core/context —— 节点执行上下文
 * 这里是 v2 最大的一处硬伤所在地：输入必须按连线解析，输出必须校验端口存在。
 */

import { EngineError, MissingInputError } from './errors.ts';
import { CharacterFunctionRegistry, invokeCharacterFunction } from './function-registry.ts';
import type {
  FunctionAccessPolicy,
  FunctionCallResult,
  FunctionProfile,
} from './function-registry.ts';
import type { GraphIndex } from './graph.ts';
import { parseRef, refToString } from './graph.ts';
import type { HostPort } from './host-port.ts';
import type { NodeInstance, NodeSpec, UsageDraft } from './types.ts';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type NodeLogger = (level: LogLevel, message: string, data?: unknown) => void;

export interface NodeContext {
  readonly runId: string;
  readonly nodeId: string;
  readonly nodeType: string;
  /** 按连线取上游输出；没有连线时回落到参数默认值；都没有且必填 → MissingInputError */
  input<T>(portId: string): T;
  /** multiple 端口专用：按连线顺序取全部来源 */
  inputs<T>(portId: string): T[];
  inputOptional<T>(portId: string): T | undefined;
  /** 写输出时会校验端口是否在 NodeSpec.outputs 中，端口拼错立刻失败 */
  output(portId: string, value: unknown): void;
  param<T>(id: string): T | undefined;
  paramOrDefault<T>(id: string, fallback: T): T;
  /** 运行级变量（如长篇的 memory / recent / retrieved），不参与端口连线 */
  var<T>(name: string): T | undefined;
  /**
   * 调用角色卡 functions 中声明的函数。
   * 必须已有 handler；会校验 input/output schema、permissions 与 sideEffect。
   */
  callFunction(profile: FunctionProfile, functionId: string, input: unknown): Promise<FunctionCallResult>;
  readonly host: HostPort;
  readonly signal: AbortSignal;
  log: NodeLogger;
  /** 流式增量，经事件总线送到运行台 */
  stream(delta: string): void;
  addUsage(usage: UsageDraft): void;
}

export interface NodeContextInit {
  runId: string;
  node: NodeInstance;
  spec: NodeSpec;
  index: GraphIndex;
  upstreamOutputs: ReadonlyMap<string, unknown>;
  host: HostPort;
  signal: AbortSignal;
  logger: NodeLogger;
  onToken?: (delta: string) => void;
  vars?: Readonly<Record<string, unknown>>;
  /** 角色 functions 的 handler 注册表；不传则调用函数时会报未注册 */
  functions?: CharacterFunctionRegistry;
  /** 本次运行允许的权限与副作用 */
  functionAccess?: FunctionAccessPolicy;
}

export interface NodeContextHandle {
  ctx: NodeContext;
  localOutputs: Map<string, unknown>;
  collectUsage(): UsageDraft | null;
}

export function createNodeContext(init: NodeContextInit): NodeContextHandle {
  const { runId, node, spec, index, upstreamOutputs, host, signal, logger } = init;
  const localOutputs = new Map<string, unknown>();
  const usages: UsageDraft[] = [];
  const functions = init.functions ?? new CharacterFunctionRegistry();

  const specParam = (id: string) => spec.params.find((p) => p.id === id);

  const resolve = (portId: string): unknown => {
    const key = `${node.id}:${portId}`;
    const sources = index.incoming.get(key);
    if (sources && sources.length > 0) {
      const first = sources[0];
      if (first) {
        const sourceKey = refToString(first);
        if (upstreamOutputs.has(sourceKey)) return upstreamOutputs.get(sourceKey);
        throw new EngineError(
          'missing_input',
          `节点 ${node.id} 的输入 "${portId}" 依赖上游 ${sourceKey}，但该输出尚未产生`,
          node.id,
        );
      }
    }

    if (Object.prototype.hasOwnProperty.call(node.params, portId)) {
      return node.params[portId];
    }

    const param = specParam(portId);
    if (param && param.default !== undefined) return param.default;

    const port = spec.inputs.find((p) => p.id === portId);
    if (port?.required === true) throw new MissingInputError(node.id, portId);
    return undefined;
  };

  const resolveMany = (portId: string): unknown[] => {
    const key = `${node.id}:${portId}`;
    const sources = index.incoming.get(key) ?? [];
    if (sources.length === 0) {
      const value = resolve(portId);
      return value === undefined ? [] : [value];
    }
    const available = sources.flatMap((source) => {
      const sourceKey = refToString(source);
      if (upstreamOutputs.has(sourceKey)) return [upstreamOutputs.get(sourceKey)];
      return [];
    });
    if (available.length === 0) throw new MissingInputError(node.id, portId);
    return available;
  };

  const ctx: NodeContext = {
    runId,
    nodeId: node.id,
    nodeType: node.type,
    host,
    signal,
    log: (level, message, data) => logger(level, `[${node.id}] ${message}`, data),

    input<T>(portId: string): T {
      const port = spec.inputs.find((p) => p.id === portId);
      const sources = index.incoming.get(`${node.id}:${portId}`) ?? [];
      if (port?.multiple === true && sources.length > 1) {
        throw new EngineError(
          'validation',
          `节点 ${node.id} 的输入 "${portId}" 是多来源端口，请用 ctx.inputs() 读取全部来源，避免静默丢数据`,
          node.id,
        );
      }
      const value = resolve(portId);
      if (value === undefined) throw new MissingInputError(node.id, portId);
      return value as T;
    },

    inputs<T>(portId: string): T[] {
      return resolveMany(portId) as T[];
    },

    inputOptional<T>(portId: string): T | undefined {
      return resolve(portId) as T | undefined;
    },

    output(portId: string, value: unknown): void {
      if (!spec.outputs.some((p) => p.id === portId)) {
        throw new EngineError(
          'validation',
          `节点 ${node.id}（${node.type}）没有输出端口 "${portId}"，可能是端口名拼错（可用：${spec.outputs
            .map((p) => p.id)
            .join(', ') || '无'}）`,
          node.id,
        );
      }
      localOutputs.set(`${node.id}:${portId}`, value);
    },

    param<T>(id: string): T | undefined {
      if (Object.prototype.hasOwnProperty.call(node.params, id)) return node.params[id] as T;
      return specParam(id)?.default as T | undefined;
    },

    paramOrDefault<T>(id: string, fallback: T): T {
      const value = this.param<T>(id);
      return value === undefined ? fallback : value;
    },

    var<T>(name: string): T | undefined {
      return init.vars?.[name] as T | undefined;
    },

    async callFunction(profile, functionId, input): Promise<FunctionCallResult> {
      return invokeCharacterFunction({
        registry: functions,
        profile,
        functionId,
        input,
        ...(init.functionAccess ? { access: init.functionAccess } : {}),
        host,
        signal,
        runId,
        nodeId: node.id,
        vars: init.vars ?? {},
        addUsage: (usage) => usages.push(usage),
        log: (level, message, data) => logger(level, `[${node.id}] ${message}`, data),
      });
    },

    stream(delta: string): void {
      init.onToken?.(delta);
    },

    addUsage(usage: UsageDraft): void {
      usages.push(usage);
    },
  };

  return {
    ctx,
    localOutputs,
    collectUsage(): UsageDraft | null {
      if (usages.length === 0) return null;
      const total: UsageDraft = {
        inputTokens: 0,
        outputTokens: 0,
        provider: usages[0]?.provider ?? 'unknown',
        model: usages[0]?.model ?? 'unknown',
      };
      let units = 0;
      for (const u of usages) {
        total.inputTokens += u.inputTokens;
        total.outputTokens += u.outputTokens;
        units += u.units ?? 0;
      }
      if (units > 0) total.units = units;
      return total;
    },
  };
}

/** 连线来源是否已经全部完成（调度器用不到，留给画布/调试用） */
export function upstreamKeysFor(index: GraphIndex, nodeId: string, portId: string): string[] {
  const refs = index.incoming.get(`${nodeId}:${portId}`) ?? [];
  return refs.map((r) => {
    const parsed = parseRef(refToString(r));
    return parsed ? refToString(parsed) : refToString(r);
  });
}
