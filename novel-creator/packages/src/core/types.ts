/**
 * core/types —— 领域类型
 * 刻意与 v2 的 types.ts 保持同一语汇，降低迁移成本。
 */

import type { ErrorKind } from './errors.ts';

export type PortType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'object'
  | 'array'
  | 'image'
  | 'audio'
  | 'video'
  | 'any';

export type NodeCategory = 'llm' | 'image' | 'audio' | 'video' | 'control' | 'io' | 'utility';

export type ParamType = 'string' | 'number' | 'boolean' | 'select' | 'json' | 'text';

export interface Port {
  id: string;
  name: string;
  type: PortType;
  required?: boolean;
  /** 允许一个输入端口接多个来源；多个来源必须由 join/merge 节点显式消费 */
  multiple?: boolean;
}

export type CacheScope = 'none' | 'run' | 'project' | 'global';

export interface NodeJoinPolicy {
  /**
   * all：等全部上游成功；
   * any：任一上游成功即可提前释放；
   * quorum：达到 count 个上游成功即释放。
   * 注意：当前只改变“何时就绪”，不改分支失败策略。
   */
  mode: 'all' | 'any' | 'quorum';
  count?: number;
}

export interface NodeCachePolicy {
  scope: CacheScope;
  /** 节点实现/提示词版本；版本变化会让旧缓存失效 */
  version?: string;
  /** 缓存有效期；不填则由 cache 实现决定 */
  ttlMs?: number;
  /** 只把这些参数纳入缓存 key；不填表示全部参数 */
  keyFields?: string[];
}

/**
 * 节点降级策略。默认 fail：重试耗尽后运行失败。
 * fallback：遇到 `on` 允许的错误且重试耗尽时，写入 `outputs` 作为降级产物，
 * 让下游继续，运行状态标记 partial。`cancelled` / `budget` 永不降级。
 */
export interface NodeFailurePolicy {
  mode: 'fail' | 'fallback';
  /** 允许降级的错误类型；不填默认 host / timeout / unknown */
  on?: ErrorKind[];
  /** 降级时写入的输出端口值；key 必须是 NodeSpec.outputs 的端口 */
  outputs?: Record<string, unknown>;
}

export interface ParamSpec {
  id: string;
  name: string;
  type: ParamType;
  default?: unknown;
  options?: string[];
  min?: number;
  max?: number;
}

export interface NodeSpec {
  type: string;
  category: NodeCategory;
  name: string;
  description: string;
  inputs: Port[];
  outputs: Port[];
  params: ParamSpec[];
  /** 节点实现版本；进入断点/缓存指纹，避免代码改了还复用旧结果 */
  implVersion?: string;
  /** 节点真正读取的运行变量；不填表示对所有 vars 敏感（兼容旧节点） */
  varDeps?: string[];
  /** 内容缓存策略；不填表示不复用 */
  cache?: NodeCachePolicy;
  /** 上游汇合策略；不填等价 all */
  join?: NodeJoinPolicy;
  /** 失败降级策略；不填等价 fail */
  failure?: NodeFailurePolicy;
  /** 节点依赖的角色槽位（用于可接入性提示，不参与端口类型校验） */
  requiresSlots?: string[];
  /** 节点产出的角色槽位；下游适配器按槽位对接，而不是猜字段名 */
  providesSlots?: string[];
  /**
   * 由节点参数派生输入端口（例如模板按 {{占位符}} 生成端口）。
   * 端口仍然只从 spec 来，只是这份 spec 与节点实例相关。
   */
  deriveInputs?: (node: NodeInstance, spec: NodeSpec) => Port[];
}

export interface Position {
  x: number;
  y: number;
}

export interface NodeInstance {
  id: string;
  type: string;
  params: Record<string, unknown>;
  position?: Position;
  /** auto = 自动分层；manual = 用户拖动/新插入节点，保留 position */
  layout?: 'auto' | 'manual';
}

/** 连接以 "nodeId:portId" 表示，端口 id 只能来自 NodeSpec */
export interface Connection {
  from: string;
  to: string;
}

export interface Workflow {
  id: string;
  name: string;
  version: '2.0';
  nodes: NodeInstance[];
  connections: Connection[];
}

export interface PortRef {
  nodeId: string;
  portId: string;
}

export interface UsageDraft {
  inputTokens: number;
  outputTokens: number;
  provider: string;
  model: string;
  /** 媒体类按“次”计费；文本调用留空 */
  units?: number;
}

export interface UsageRecord extends UsageDraft {
  /** 未定价模型为 null，而不是猜 0 */
  cost: number | null;
  ms: number;
}

export type RunStatus = 'completed' | 'partial' | 'failed' | 'cancelled';

export interface NodeExecutionRecord {
  nodeId: string;
  nodeType: string;
  status: 'completed' | 'reused' | 'degraded' | 'failed' | 'skipped';
  /** 复用来历：断点恢复 / 内容缓存 */
  reuse?: 'checkpoint' | 'cache';
  attempts: number;
  startedAt: number;
  endedAt: number;
  inputHash: string;
  cacheKey?: string;
  usage: UsageRecord | null;
  error: { kind: string; message: string } | null;
}

export interface Issue {
  code: string;
  message: string;
  nodeId?: string;
  portId?: string;
}
