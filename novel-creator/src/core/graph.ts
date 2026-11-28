// ║  模块 04：图算法                                                 ║
// ║  拓扑排序、依赖分析、死锁检测                                      ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module Graph — 图算法
 */

import type { Workflow, AdjacencyList, PortType, NodeSpec, Port } from './types';
import { getNodeSpec } from './node-registry';

/**
 * 构建邻接表
 * @param workflow 工作流
 * @returns 邻接表结构
 */
export function buildAdjacencyList(workflow: Workflow): AdjacencyList {
  const nodes = workflow.nodes.map(n => n.id);
  const inDegree = new Map<string, number>();
  const outDegree = new Map<string, number>();
  const edges = new Map<string, string[]>();
  const reverseEdges = new Map<string, string[]>();

  // 初始化
  for (const nodeId of nodes) {
    inDegree.set(nodeId, 0);
    outDegree.set(nodeId, 0);
    edges.set(nodeId, []);
    reverseEdges.set(nodeId, []);
  }

  // 构建边
  for (const conn of workflow.connections) {
    const [fromNode] = conn.from.split(':');
    const [toNode] = conn.to.split(':');

    if (!edges.has(fromNode) || !reverseEdges.has(toNode)) {
      continue; // 跳过无效连接
    }

    edges.get(fromNode)!.push(toNode);
    reverseEdges.get(toNode)!.push(fromNode);
    inDegree.set(toNode, inDegree.get(toNode)! + 1);
    outDegree.set(fromNode, outDegree.get(fromNode)! + 1);
  }

  return { nodes, inDegree, outDegree, edges, reverseEdges };
}

/**
 * 拓扑排序（Kahn 算法）
 * @param workflow 工作流
 * @returns 排序后的节点 ID 数组
 * @throws {Error} 如果存在环
 */
export function topologicalSort(workflow: Workflow): string[] {
  const { nodes, inDegree, edges } = buildAdjacencyList(workflow);
  const queue: string[] = [];
  const result: string[] = [];

  // 入度为 0 的节点入队
  for (const nodeId of nodes) {
    if (inDegree.get(nodeId) === 0) {
      queue.push(nodeId);
    }
  }

  while (queue.length > 0) {
    const nodeId = queue.shift()!;
    result.push(nodeId);

    for (const nextId of edges.get(nodeId) || []) {
      inDegree.set(nextId, inDegree.get(nextId)! - 1);
      if (inDegree.get(nextId) === 0) {
        queue.push(nextId);
      }
    }
  }

  // 检测环
  if (result.length !== nodes.length) {
    throw new Error('Workflow contains a cycle');
  }

  return result;
}

/**
 * 获取节点的所有前置依赖节点
 * @param workflow 工作流
 * @param nodeId 目标节点 ID
 * @returns 依赖节点 ID 数组
 */
export function getDependencies(workflow: Workflow, nodeId: string): string[] {
  const { reverseEdges } = buildAdjacencyList(workflow);
  return reverseEdges.get(nodeId) || [];
}

/**
 * 获取节点的所有下游节点
 * @param workflow 工作流
 * @param nodeId 源节点 ID
 * @returns 下游节点 ID 数组
 */
export function getDownstream(workflow: Workflow, nodeId: string): string[] {
  const { edges } = buildAdjacencyList(workflow);
  return edges.get(nodeId) || [];
}

/**
 * 检查节点是否就绪（所有前置依赖已完成）
 * @param workflow 工作流
 * @param nodeId 节点 ID
 * @param completed 已完成的节点集合
 * @returns 是否就绪
 */
export function isNodeReady(workflow: Workflow, nodeId: string, completed: Set<string>): boolean {
  if (completed.has(nodeId)) return false;

  const deps = getDependencies(workflow, nodeId);
  return deps.every(dep => completed.has(dep));
}

/**
 * 获取所有就绪的节点
 * @param workflow 工作流
 * @param completed 已完成的节点集合
 * @param pending 待执行的节点集合
 * @returns 就绪节点 ID 数组
 */
export function getReadyNodes(
  workflow: Workflow,
  completed: Set<string>,
  pending: Set<string>
): string[] {
  const ready: string[] = [];

  for (const nodeId of pending) {
    if (completed.has(nodeId)) continue;
    if (isNodeReady(workflow, nodeId, completed)) {
      ready.push(nodeId);
    }
  }

  return ready;
}

/**
 * 检测死锁
 * @param workflow 工作流
 * @param completed 已完成的节点集合
 * @param pending 待执行的节点集合
 * @returns 是否存在死锁
 */
export function detectDeadlock(
  workflow: Workflow,
  completed: Set<string>,
  pending: Set<string>
): boolean {
  const ready = getReadyNodes(workflow, completed, pending);
  return ready.length === 0 && pending.size > completed.size;
}

/**
 * 计算节点深度（从根节点到该节点的最长路径）
 * @param workflow 工作流
 * @param nodeId 节点 ID
 * @returns 深度值
 */
export function getNodeDepth(workflow: Workflow, nodeId: string): number {
  const { reverseEdges, inDegree } = buildAdjacencyList(workflow);
  
  if (inDegree.get(nodeId) === 0) {
    return 0;
  }

  const deps = reverseEdges.get(nodeId) || [];
  if (deps.length === 0) {
    return 0;
  }

  let maxDepth = 0;
  for (const dep of deps) {
    const depth = getNodeDepth(workflow, dep);
    maxDepth = Math.max(maxDepth, depth);
  }

  return maxDepth + 1;
}

/**
 * 获取工作流中所有根节点（无输入连接的节点）
 * @param workflow 工作流
 * @returns 根节点 ID 数组
 */
export function getRootNodes(workflow: Workflow): string[] {
  const { inDegree, nodes } = buildAdjacencyList(workflow);
  return nodes.filter(id => inDegree.get(id) === 0);
}

/**
 * 获取工作流中所有叶子节点（无输出连接的节点）
 * @param workflow 工作流
 * @returns 叶子节点 ID 数组
 */
export function getLeafNodes(workflow: Workflow): string[] {
  const { outDegree, nodes } = buildAdjacencyList(workflow);
  return nodes.filter(id => outDegree.get(id) === 0);
}

/**
 * 查找两个节点之间的所有路径
 * @param workflow 工作流
 * @param fromNode 起始节点
 * @param toNode 目标节点
 * @returns 路径节点 ID 数组的数组
 */
export function findAllPaths(
  workflow: Workflow,
  fromNode: string,
  toNode: string
): string[][] {
  const { edges } = buildAdjacencyList(workflow);
  const paths: string[][] = [];
  const currentPath: string[] = [fromNode];

  function dfs(current: string) {
    if (current === toNode) {
      paths.push([...currentPath]);
      return;
    }

    const neighbors = edges.get(current) || [];
    for (const neighbor of neighbors) {
      if (!currentPath.includes(neighbor)) {
        currentPath.push(neighbor);
        dfs(neighbor);
        currentPath.pop();
      }
    }
  }

  dfs(fromNode);
  return paths;
}

/**
 * 验证连接是否有效
 * @param workflow 工作流
 * @param fromNodeId 源节点 ID
 * @param fromPortId 源端口 ID
 * @param toNodeId 目标节点 ID
 * @param toPortId 目标端口 ID
 * @returns 错误信息，无错误则返回空字符串
 */
export function validateConnection(
  workflow: Workflow,
  fromNodeId: string,
  fromPortId: string,
  toNodeId: string,
  toPortId: string
): string {
  const fromNode = workflow.nodes.find(n => n.id === fromNodeId);
  const toNode = workflow.nodes.find(n => n.id === toNodeId);

  if (!fromNode) return `Source node "${fromNodeId}" not found`;
  if (!toNode) return `Target node "${toNodeId}" not found`;

  // Validate port type compatibility using node registry
  const fromSpec: NodeSpec | undefined = getNodeSpec(fromNode.type);
  const toSpec: NodeSpec | undefined = getNodeSpec(toNode.type);

  if (fromSpec && toSpec) {
    const fromPort: Port | undefined = [...fromSpec.outputs, ...fromSpec.inputs].find(p => p.id === fromPortId);
    const toPort: Port | undefined = [...toSpec.inputs, ...toSpec.outputs].find(p => p.id === toPortId);

    if (fromPort && toPort) {
      const fromType: PortType = fromPort.type || 'any';
      const toType: PortType = toPort.type || 'any';

      if (fromType !== 'any' && toType !== 'any' && fromType !== toType) {
        const compatibleTypes: Record<string, string[]> = {
          string: ['string', 'any'],
          image: ['image', 'any'],
          audio: ['audio', 'any'],
          array: ['array', 'any'],
          object: ['object', 'any'],
          any: ['string', 'image', 'audio', 'array', 'object', 'any']
        };

        const allowed = compatibleTypes[fromType] || ['any'];
        if (!allowed.includes(toType)) {
          return `Port type mismatch: cannot connect "${fromType}" to "${toType}"`;
        }
      }
    }
  }

  // 检测循环依赖
  const testWorkflow: Workflow = {
    ...workflow,
    connections: [
      ...workflow.connections,
      { id: 'temp', from: `${fromNodeId}:${fromPortId}`, to: `${toNodeId}:${toPortId}` }
    ]
  };

  try {
    topologicalSort(testWorkflow);
  } catch (e) {
    return 'Connection would create a cycle';
  }

  return '';
}
