/**
 * core/graph —— 图索引、拓扑、静态校验
 * 关键原则：端口 id 的唯一来源是 NodeSpec；连线两端都必须能在 spec 里找到。
 */

import { EngineError } from './errors.ts';
import type { Issue, NodeInstance, NodeSpec, PortRef, Workflow } from './types.ts';

export function parseRef(ref: string): PortRef | null {
  const i = ref.indexOf(':');
  if (i <= 0 || i >= ref.length - 1) return null;
  const nodeId = ref.slice(0, i);
  const portId = ref.slice(i + 1);
  if (portId.includes(':')) return null;
  return { nodeId, portId };
}

export function refToString(ref: PortRef): string {
  return `${ref.nodeId}:${ref.portId}`;
}

export interface GraphIndex {
  nodes: NodeInstance[];
  nodeById: Map<string, NodeInstance>;
  /** to 端口 → 上游来源（多个来源只取第一个用于求值，全部保留用于校验） */
  incoming: Map<string, PortRef[]>;
  outgoing: Map<string, PortRef[]>;
  dependents: Map<string, string[]>;
  indegree: Map<string, number>;
}

export function buildIndex(workflow: Workflow): GraphIndex {
  const nodeById = new Map<string, NodeInstance>();
  const incoming = new Map<string, PortRef[]>();
  const outgoing = new Map<string, PortRef[]>();
  const dependents = new Map<string, string[]>();
  const indegree = new Map<string, number>();

  for (const node of workflow.nodes) {
    nodeById.set(node.id, node);
    dependents.set(node.id, []);
    indegree.set(node.id, 0);
  }

  // 同一对节点之间的多条连线只算一条依赖，避免入度重复计数
  const seenPairs = new Set<string>();

  for (const conn of workflow.connections) {
    const from = parseRef(conn.from);
    const to = parseRef(conn.to);
    if (!from || !to) continue;

    const key = refToString(to);
    const list = incoming.get(key);
    if (list) list.push(from);
    else incoming.set(key, [from]);

    const outKey = refToString(from);
    const outs = outgoing.get(outKey);
    if (outs) outs.push(to);
    else outgoing.set(outKey, [to]);

    if (nodeById.has(from.nodeId) && nodeById.has(to.nodeId)) {
      const pair = `${from.nodeId}->${to.nodeId}`;
      if (!seenPairs.has(pair)) {
        seenPairs.add(pair);
        const deps = dependents.get(from.nodeId);
        if (deps) deps.push(to.nodeId);
        indegree.set(to.nodeId, (indegree.get(to.nodeId) ?? 0) + 1);
      }
    }
  }

  return { nodes: workflow.nodes, nodeById, incoming, outgoing, dependents, indegree };
}

export function topologicalOrder(workflow: Workflow): string[] {
  const index = buildIndex(workflow);
  const indegree = new Map(index.indegree);
  const queue: string[] = [];

  for (const [nodeId, degree] of indegree) {
    if (degree === 0) queue.push(nodeId);
  }

  const order: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift();
    if (id === undefined) break;
    order.push(id);
    for (const next of index.dependents.get(id) ?? []) {
      const d = (indegree.get(next) ?? 0) - 1;
      indegree.set(next, d);
      if (d === 0) queue.push(next);
    }
  }

  if (order.length !== workflow.nodes.length) {
    const unresolved = workflow.nodes.filter((n) => !order.includes(n.id)).map((n) => n.id);
    throw new EngineError('validation', `工作流存在环或不可达节点：${unresolved.join(', ')}`);
  }

  return order;
}

/**
 * 静态校验：在运行前把能查的错全查出来。
 * 这一步替代 v2 的“运行到一半才抛 Prompt is required”。
 */
export function validateWorkflow(
  workflow: Workflow,
  specForNode: (node: NodeInstance) => NodeSpec | undefined,
): Issue[] {
  const issues: Issue[] = [];
  const index = buildIndex(workflow);

  // 1. 节点 id 唯一
  const ids = new Map<string, number>();
  for (const node of workflow.nodes) {
    ids.set(node.id, (ids.get(node.id) ?? 0) + 1);
  }
  for (const [id, count] of ids) {
    if (count > 1) issues.push({ code: 'WF_DUPLICATE_NODE_ID', message: `节点 id 重复：${id}`, nodeId: id });
  }

  // 2. 节点类型已注册 + 参数合法
  for (const node of workflow.nodes) {
    const spec = specForNode(node);
    if (!spec) {
      issues.push({
        code: 'WF_UNKNOWN_NODE_TYPE',
        message: `未注册的节点类型：${node.type}`,
        nodeId: node.id,
      });
      continue;
    }

    for (const port of spec.inputs) {
      const key = `${node.id}:${port.id}`;
      const hasEdge = index.incoming.has(key);
      if (hasEdge) continue;

      const paramSpec = spec.params.find((p) => p.id === port.id);
      const hasParam = node.params[port.id] !== undefined || paramSpec?.default !== undefined;
      if (!hasParam && port.required === true) {
        issues.push({
          code: 'NODE_MISSING_REQUIRED_INPUT',
          message: `节点 ${node.id}（${spec.name}）的必填输入 "${port.id}" 没有连线，也没有默认值`,
          nodeId: node.id,
          portId: port.id,
        });
      }
    }

    // 降级输出不能凭空捏端口：拼错应在运行前暴露
    if (spec.failure?.mode === 'fallback') {
      const keys = Object.keys(spec.failure.outputs ?? {});
      if (keys.length === 0) {
        issues.push({
          code: 'NODE_FALLBACK_INVALID',
          message: `节点 ${node.id}（${spec.name}）声明 fallback，但没有给出任何降级输出`,
          nodeId: node.id,
        });
      }
      for (const portId of keys) {
        if (spec.outputs.some((p) => p.id === portId)) continue;
        issues.push({
          code: 'NODE_FALLBACK_INVALID',
          message: `节点 ${node.id} 的降级输出 "${portId}" 不是有效输出端口（可用：${
            spec.outputs.map((p) => p.id).join(', ') || '无'
          }）`,
          nodeId: node.id,
          portId,
        });
      }
    }
  }

  // 3. 连线两端合法 + 类型兼容
  for (const conn of workflow.connections) {
    const from = parseRef(conn.from);
    const to = parseRef(conn.to);
    if (!from || !to) {
      issues.push({ code: 'CONN_BAD_FORMAT', message: `连线格式错误：${conn.from} → ${conn.to}` });
      continue;
    }

    const fromNode = index.nodeById.get(from.nodeId);
    const toNode = index.nodeById.get(to.nodeId);
    if (!fromNode || !toNode) {
      issues.push({
        code: 'CONN_UNKNOWN_NODE',
        message: `连线引用了不存在的节点：${conn.from} → ${conn.to}`,
      });
      continue;
    }

    if (from.nodeId === to.nodeId) {
      issues.push({ code: 'CONN_SELF_LOOP', message: `节点不能连自己：${from.nodeId}`, nodeId: from.nodeId });
    }

    const fromSpec = specForNode(fromNode);
    const toSpec = specForNode(toNode);
    if (!fromSpec || !toSpec) continue;

    const fromPort = fromSpec.outputs.find((p) => p.id === from.portId);
    const toPort = toSpec.inputs.find((p) => p.id === to.portId);

    if (!fromPort) {
      issues.push({
        code: 'CONN_UNKNOWN_PORT',
        message: `${fromNode.type} 没有输出端口 "${from.portId}"（可用：${fromSpec.outputs.map((p) => p.id).join(', ') || '无'}）`,
        nodeId: fromNode.id,
        portId: from.portId,
      });
      continue;
    }
    if (!toPort) {
      issues.push({
        code: 'CONN_UNKNOWN_PORT',
        message: `${toNode.type} 没有输入端口 "${to.portId}"（可用：${toSpec.inputs.map((p) => p.id).join(', ') || '无'}）`,
        nodeId: toNode.id,
        portId: to.portId,
      });
      continue;
    }

    const ft = fromPort.type;
    const tt = toPort.type;
    if (ft !== 'any' && tt !== 'any' && ft !== tt) {
      issues.push({
        code: 'CONN_TYPE_MISMATCH',
        message: `类型不兼容：${fromNode.id}:${from.portId}(${ft}) → ${toNode.id}:${to.portId}(${tt})`,
        nodeId: toNode.id,
        portId: to.portId,
      });
    }
  }

  // 4. 同一输入端口多来源：默认视为静默丢数据，必须显式声明 multiple
  for (const [key, refs] of index.incoming) {
    if (refs.length <= 1) continue;
    const to = parseRef(key);
    if (!to) continue;
    const toNode = index.nodeById.get(to.nodeId);
    if (!toNode) continue;
    const toSpec = specForNode(toNode);
    if (!toSpec) continue;
    const port = toSpec.inputs.find((p) => p.id === to.portId);
    if (!port) continue;
    if (port.multiple === true) continue;
    const sources = refs.map(refToString).join('、');
    issues.push({
      code: 'CONN_MULTIPLE_SOURCES',
      message: `节点 ${to.nodeId} 的输入 "${to.portId}" 接了多个来源（${sources}）；请先汇合再接入，或把该端口声明为 multiple`,
      nodeId: to.nodeId,
      portId: to.portId,
    });
  }

  // 5. quorum 数量必须落在真实上游节点数内
  const upstreamCount = new Map<string, Set<string>>();
  for (const node of workflow.nodes) upstreamCount.set(node.id, new Set());
  for (const [from, dependents] of index.dependents) {
    for (const to of dependents) upstreamCount.get(to)?.add(from);
  }
  for (const node of workflow.nodes) {
    const spec = specForNode(node);
    const join = spec?.join;
    if (!join || join.mode !== 'quorum') continue;
    const total = upstreamCount.get(node.id)?.size ?? 0;
    const count = join.count ?? Math.ceil(total / 2);
    if (total === 0) continue;
    if (!Number.isFinite(count) || count < 1 || count > total) {
      issues.push({
        code: 'NODE_JOIN_INVALID',
        message: `节点 ${node.id} 的 quorum 阈值 ${String(count)} 超出上游数量（1–${total}）`,
        nodeId: node.id,
      });
    }
  }

  // 6. 环
  try {
    topologicalOrder(workflow);
  } catch (e) {
    if (e instanceof EngineError) {
      issues.push({ code: 'WF_CYCLE', message: e.message });
    } else {
      throw e;
    }
  }

  return issues;
}
