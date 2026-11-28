// ║  模块 01：类型定义                                                ║
// ║  所有核心数据结构的 TypeScript 接口定义                            ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module Types — 核心类型定义
 */

// ==================== 基本类型 ====================

/** 端口类型 */
export type PortType = 'string' | 'image' | 'audio' | 'array' | 'object' | 'any';

/** 端口方向 */
export type PortDirection = 'input' | 'output';

/** 节点分类 */
export type NodeCategory = 'llm' | 'image' | 'audio' | 'control' | 'io' | 'utility';

/** 节点执行状态 */
export type NodeStatus = 'idle' | 'pending' | 'running' | 'completed' | 'error';

/** API 类型 */
export type APIType = 'text' | 'image' | 'audio';

/** 条件类型 */
export type ConditionType = 'contains' | 'equals' | 'regex' | 'exists' | 'custom';

/** 输入模式 */
export type InputMode = 'text' | 'select' | 'confirm';

/** 合并类型 */
export type MergeType = 'concat' | 'first' | 'last' | 'merge';

/** 内存类型 */
export type MemoryType = 'last' | 'all' | 'summary';

/** 状态书模式 */
export type StateBookMode = 'read' | 'write' | 'update' | 'delete';

// ==================== 端口定义 ====================

/** 端口定义 */
export interface Port {
  id: string;
  name: string;
  type: PortType;
  direction: PortDirection;
  required?: boolean;
  defaultValue?: unknown;
}

// ==================== 参数定义 ====================

/** 参数规格 */
export interface ParamSpec {
  id: string;
  name: string;
  type: 'string' | 'number' | 'boolean' | 'select' | 'json' | 'text';
  options?: string[];
  default?: unknown;
  min?: number;
  max?: number;
}

// ==================== 节点定义 ====================

/** 节点计算函数类型 */
export type ComputeFunction = (node: NodeInstance, ctx: ExecutionContext) => Promise<void>;

/** 节点规格（定义）*/
export interface NodeSpec {
  type: string;
  category: NodeCategory;
  name: string;
  description: string;
  inputs: Port[];
  outputs: Port[];
  params: ParamSpec[];
  defaultParams: Record<string, unknown>;
  compute?: ComputeFunction;
}

// ==================== 连接引用 ====================

/** 连接引用 */
export interface ConnectionRef {
  fromNode: string;
  fromPort: string;
}

// ==================== 节点实例 ====================

/** 节点实例 */
export interface NodeInstance {
  id: string;
  type: string;
  position: { x: number; y: number };
  params: Record<string, unknown>;
  inputs: Record<string, ConnectionRef | null>;
  outputs?: Record<string, unknown>;
  state?: NodeStatus;
}

// ==================== 连接 ====================

/** 连接 */
export interface Connection {
  id: string;
  from: string;  // "nodeId:portId"
  to: string;    // "nodeId:portId"
}

// ==================== 工作流 ====================

/** 工作流元数据 */
export interface WorkflowMetadata {
  created: number;
  modified: number;
  author: string;
  description?: string;
}

/** 工作流 */
export interface Workflow {
  id: string;
  name: string;
  version: '2.0';
  nodes: NodeInstance[];
  connections: Connection[];
  metadata: WorkflowMetadata;
}

// ==================== 执行上下文 ====================

/** API 响应 */
export interface APIResponse {
  text?: string;
  image?: string;
  audio?: string;
  tokens?: {
    input: number;
    output: number;
  };
  error?: string;
}

/** 执行上下文 */
export interface ExecutionContext {
  workflow: Workflow;
  nodeStates: Map<string, NodeStatus>;
  dataFlow: Map<string, unknown>;
  abortSignal: AbortSignal;

  getPortValue(nodeId: string, portId: string): unknown;
  setPortValue(nodeId: string, portId: string, value: unknown): void;
  isNodeReady(nodeId: string): boolean;
  callAPI(type: APIType, config: Record<string, unknown>): Promise<APIResponse>;
  emit(event: string, data: unknown): void;
}

// ==================== 事件类型 ====================

/** 执行器事件 */
export interface ExecutorEvents {
  nodeStart: { nodeId: string };
  nodeComplete: { nodeId: string };
  nodeError: { nodeId: string; error: Error };
  progress: { completed: number; total: number; currentBatch: string[] };
  complete: void;
  apiCall: { type: APIType; config: Record<string, unknown> };
  userInput: {
    nodeId: string;
    prompt: string;
    inputMode: InputMode;
    options: string[];
    callback: (value: unknown) => void;
  };
}

/** 编辑器事件 */
export interface EditorEvents {
  nodeSelected: string | null;
  nodeMoved: { nodeId: string; position: { x: number; y: number } };
  connectionCreated: { from: string; to: string };
  connectionDeleted: string;
  workflowChanged: Workflow;
  canvasClick: { x: number; y: number };
}

// ==================== 辅助类型 ====================

/** 图的邻接表 */
export interface AdjacencyList {
  nodes: string[];
  inDegree: Map<string, number>;
  outDegree: Map<string, number>;
  edges: Map<string, string[]>;
  reverseEdges: Map<string, string[]>;
}

/** 序列化格式 */
export interface SerializedConnection {
  fromNode: string;
  fromPort: string;
  toNode: string;
  toPort: string;
}

/** 迁移结果 */
export interface MigrationResult {
  workflow: Workflow;
  warnings: string[];
  errors: string[];
}
