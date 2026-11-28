/**
 * core/workflow-template —— 可保存、可导入、可复用的工作流片段
 *
 * 模板是“画布快照”，不是运行态：只保存节点、连线与入口，不保存状态/产物。
 * 落回画布时统一走 id 重映射，保证同一模板可以多次插入而互不覆盖。
 */

import type { Connection, NodeInstance, Workflow } from './types.ts';

export const WORKFLOW_TEMPLATE_SCHEMA = 'novel-creator/workflow-template@1' as const;

export interface WorkflowTemplate {
  schema: typeof WORKFLOW_TEMPLATE_SCHEMA;
  id: string;
  name: string;
  description: string;
  createdAt: number;
  updatedAt: number;
  /** 入口节点：没有入边的节点；可能存在多个（并行起点） */
  entries: string[];
  nodes: NodeInstance[];
  connections: Connection[];
}

export interface WorkflowTemplateSummary {
  id: string;
  name: string;
  description: string;
  nodeCount: number;
  connectionCount: number;
  entryCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface InstantiatedTemplate {
  nodes: NodeInstance[];
  connections: Connection[];
  entries: string[];
  idMap: Record<string, string>;
}

const MAX_NODES = 240;
const MAX_CONNECTIONS = 720;
const TEMPLATE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const NODE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function splitRef(ref: string): { nodeId: string; portId: string } | null {
  const index = ref.indexOf(':');
  if (index <= 0 || index === ref.length - 1) return null;
  return { nodeId: ref.slice(0, index), portId: ref.slice(index + 1) };
}

function normalizeNode(raw: unknown, index: number): NodeInstance {
  if (!isRecord(raw)) throw new Error(`模板第 ${index + 1} 个节点不是对象`);
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const type = typeof raw.type === 'string' ? raw.type.trim() : '';
  if (!NODE_ID.test(id)) throw new Error(`节点 id 非法：${id || '(空)'}`);
  if (!/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/i.test(type)) throw new Error(`节点类型非法：${type || '(空)'}`);
  if (!isRecord(raw.params)) throw new Error(`节点 ${id} 缺少 params 对象`);
  const node: NodeInstance = { id, type, params: clone(raw.params) };
  if (raw.layout === 'auto' || raw.layout === 'manual') node.layout = raw.layout;
  if (isRecord(raw.position) && Number.isFinite(raw.position.x) && Number.isFinite(raw.position.y)) {
    node.position = { x: Number(raw.position.x), y: Number(raw.position.y) };
  }
  return node;
}

function normalizeConnection(raw: unknown, index: number, nodeIds: Set<string>): Connection {
  if (!isRecord(raw)) throw new Error(`模板第 ${index + 1} 条连线不是对象`);
  const from = typeof raw.from === 'string' ? raw.from.trim() : '';
  const to = typeof raw.to === 'string' ? raw.to.trim() : '';
  const source = splitRef(from);
  const target = splitRef(to);
  if (!source || !target) throw new Error(`连线格式必须是 node:port：${from || '(空)'} → ${to || '(空)'}`);
  if (!nodeIds.has(source.nodeId) || !nodeIds.has(target.nodeId)) {
    throw new Error(`连线引用了不存在的节点：${from} → ${to}`);
  }
  if (source.nodeId === target.nodeId) throw new Error(`节点不能连到自己：${from} → ${to}`);
  return { from, to };
}

function inferEntries(nodes: NodeInstance[], connections: Connection[]): string[] {
  const incoming = new Set(connections.map((connection) => splitRef(connection.to)?.nodeId).filter(Boolean));
  return nodes.map((node) => node.id).filter((id) => !incoming.has(id));
}

export function createWorkflowTemplate(
  workflow: Workflow,
  options: { id?: string; name?: string; description?: string; now?: number } = {},
): WorkflowTemplate {
  const now = options.now ?? Date.now();
  const id = options.id ?? `tpl_${now}_${Math.random().toString(36).slice(2, 7)}`;
  const name = (options.name ?? workflow.name).trim();
  if (!name) throw new Error('模板名不能为空');
  if (!TEMPLATE_ID.test(id)) throw new Error(`模板 id 非法：${id}`);
  if (workflow.nodes.length === 0) throw new Error('画布为空，不能保存为模板');
  const template: WorkflowTemplate = {
    schema: WORKFLOW_TEMPLATE_SCHEMA,
    id,
    name: name.slice(0, 80),
    description: (options.description ?? '').slice(0, 240),
    createdAt: now,
    updatedAt: now,
    entries: inferEntries(workflow.nodes, workflow.connections),
    nodes: clone(workflow.nodes),
    connections: clone(workflow.connections),
  };
  return parseWorkflowTemplate(template);
}

export function parseWorkflowTemplate(raw: unknown): WorkflowTemplate {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      throw new Error('模板不是合法 JSON');
    }
  }
  if (!isRecord(value)) throw new Error('模板必须是对象');
  if (value.schema !== WORKFLOW_TEMPLATE_SCHEMA) {
    throw new Error(`模板 schema 必须是 ${WORKFLOW_TEMPLATE_SCHEMA}`);
  }
  const id = typeof value.id === 'string' ? value.id.trim() : '';
  if (!TEMPLATE_ID.test(id)) throw new Error(`模板 id 非法：${id || '(空)'}`);
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  if (!name) throw new Error('模板名不能为空');
  if (name.length > 80) throw new Error('模板名不能超过 80 字');
  const description = typeof value.description === 'string' ? value.description.trim().slice(0, 240) : '';
  const createdAt = Number(value.createdAt);
  const updatedAt = Number(value.updatedAt);
  if (!Number.isFinite(createdAt) || !Number.isFinite(updatedAt)) throw new Error('模板时间戳非法');

  if (!Array.isArray(value.nodes) || value.nodes.length === 0) throw new Error('模板至少要有 1 个节点');
  if (value.nodes.length > MAX_NODES) throw new Error(`模板节点不能超过 ${MAX_NODES} 个`);
  const nodes = value.nodes.map(normalizeNode);
  const nodeIds = new Set(nodes.map((node) => node.id));
  if (nodeIds.size !== nodes.length) throw new Error('模板存在重复节点 id');

  if (!Array.isArray(value.connections)) throw new Error('模板 connections 必须是数组');
  if (value.connections.length > MAX_CONNECTIONS) throw new Error(`模板连线不能超过 ${MAX_CONNECTIONS} 条`);
  const connections = value.connections.map((connection, index) =>
    normalizeConnection(connection, index, nodeIds),
  );

  const entries = Array.isArray(value.entries)
    ? value.entries.filter((entry): entry is string => typeof entry === 'string' && nodeIds.has(entry))
    : [];
  const resolvedEntries = entries.length > 0 ? [...new Set(entries)] : inferEntries(nodes, connections);
  if (resolvedEntries.length === 0) throw new Error('模板缺少入口节点');

  return {
    schema: WORKFLOW_TEMPLATE_SCHEMA,
    id,
    name,
    description,
    createdAt,
    updatedAt,
    entries: resolvedEntries,
    nodes,
    connections,
  };
}

export function serializeWorkflowTemplate(template: WorkflowTemplate): string {
  return JSON.stringify(parseWorkflowTemplate(template), null, 2);
}

export function summarizeWorkflowTemplate(template: WorkflowTemplate): WorkflowTemplateSummary {
  return {
    id: template.id,
    name: template.name,
    description: template.description,
    nodeCount: template.nodes.length,
    connectionCount: template.connections.length,
    entryCount: template.entries.length,
    createdAt: template.createdAt,
    updatedAt: template.updatedAt,
  };
}

/** 把模板节点/连线重映射到目标画布，避免 id 冲突；返回的 entries 已同步改名 */
export function instantiateWorkflowTemplate(
  template: WorkflowTemplate,
  existingIds: Iterable<string> = [],
  options: { prefix?: string } = {},
): InstantiatedTemplate {
  const source = parseWorkflowTemplate(template);
  const used = new Set(existingIds);
  const prefix = options.prefix ?? '';
  const idMap: Record<string, string> = {};
  let salt = 0;
  for (const node of source.nodes) {
    let candidate = `${prefix}${node.id}`;
    while (used.has(candidate)) {
      salt += 1;
      candidate = `${prefix}${node.id}_${salt}`;
    }
    used.add(candidate);
    idMap[node.id] = candidate;
  }
  const nodes = source.nodes.map((node) => ({ ...clone(node), id: idMap[node.id]! }));
  const connections = source.connections.map((connection) => {
    const from = splitRef(connection.from)!;
    const to = splitRef(connection.to)!;
    return {
      from: `${idMap[from.nodeId]!}:${from.portId}`,
      to: `${idMap[to.nodeId]!}:${to.portId}`,
    };
  });
  return {
    nodes,
    connections,
    entries: source.entries.map((entry) => idMap[entry]!),
    idMap,
  };
}
