// ║  模块 07：连接管理                                               ║
// ║  连接的创建、验证、渲染辅助                                        ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module Connection — 连接管理
 */

import type { Connection, NodeInstance, SerializedConnection, PortType } from './types';

/**
 * 解析连接字符串
 * @param connStr 连接字符串 "nodeId:portId"
 * @returns 解析结果
 */
export function parseConnectionString(connStr: string): { nodeId: string; portId: string } | null {
  const parts = connStr.split(':');
  if (parts.length !== 2) return null;
  return { nodeId: parts[0], portId: parts[1] };
}

/**
 * 创建连接字符串
 * @param nodeId 节点 ID
 * @param portId 端口 ID
 * @returns 连接字符串
 */
export function createConnectionString(nodeId: string, portId: string): string {
  return `${nodeId}:${portId}`;
}

/**
 * 从连接对象提取序列化格式
 * @param connection 连接对象
 * @returns 序列化格式
 */
export function serializeConnection(connection: Connection): SerializedConnection {
  const from = parseConnectionString(connection.from);
  const to = parseConnectionString(connection.to);

  return {
    fromNode: from?.nodeId || '',
    fromPort: from?.portId || '',
    toNode: to?.nodeId || '',
    toPort: to?.portId || ''
  };
}

/**
 * 从序列化格式创建连接对象
 * @param serialized 序列化格式
 * @returns 连接对象
 */
export function deserializeConnection(serialized: SerializedConnection): Connection {
  return {
    id: `conn-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
    from: createConnectionString(serialized.fromNode, serialized.fromPort),
    to: createConnectionString(serialized.toNode, serialized.toPort)
  };
}

/**
 * 检查两个连接是否相同
 * @param a 连接 A
 * @param b 连接 B
 */
export function connectionsEqual(a: Connection, b: Connection): boolean {
  return a.from === b.from && a.to === b.to;
}

/**
 * 检查连接是否涉及指定节点
 * @param connection 连接
 * @param nodeId 节点 ID
 */
export function connectionInvolvesNode(connection: Connection, nodeId: string): boolean {
  const fromNode = parseConnectionString(connection.from)?.nodeId;
  const toNode = parseConnectionString(connection.to)?.nodeId;
  return fromNode === nodeId || toNode === nodeId;
}

/**
 * 获取连接的断点位置（用于绘制连接线）
 * @param connection 连接
 * @param nodes 所有节点
 * @param nodePositions 节点位置映射
 */
export function getConnectionBreakpoints(
  connection: Connection,
  nodes: NodeInstance[],
  nodePositions: Map<string, { x: number; y: number; width: number; height: number }>
): { start: { x: number; y: number }; end: { x: number; y: number }; cp1?: { x: number; y: number }; cp2?: { x: number; y: number } } | null {
  const from = parseConnectionString(connection.from);
  const to = parseConnectionString(connection.to);

  if (!from || !to) return null;

  const fromPos = nodePositions.get(from.nodeId);
  const toPos = nodePositions.get(to.nodeId);

  if (!fromPos || !toPos) return null;

  // 计算端口位置
  const start = {
    x: fromPos.x + fromPos.width,
    y: fromPos.y + fromPos.height / 2
  };

  const end = {
    x: toPos.x,
    y: toPos.y + toPos.height / 2
  };

  // 如果距离较远，添加贝塞尔曲线控制点
  const distance = Math.abs(end.x - start.x);
  if (distance > 200) {
    const cpOffset = distance * 0.4;
    return {
      start,
      end,
      cp1: { x: start.x + cpOffset, y: start.y },
      cp2: { x: end.x - cpOffset, y: end.y }
    };
  }

  return { start, end };
}

/**
 * 计算贝塞尔曲线控制点
 * @param start 起点
 * @param end 终点
 * @param curvature 曲率 (0-1)
 */
export function calculateBezierControlPoints(
  start: { x: number; y: number },
  end: { x: number; y: number },
  curvature: number = 0.4
): { cp1: { x: number; y: number }; cp2: { x: number; y: number } } {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const offset = Math.min(Math.abs(dx), 100) * curvature;

  return {
    cp1: { x: start.x + offset, y: start.y },
    cp2: { x: end.x - offset, y: end.y }
  };
}

/**
 * 检测点是否在连接线附近
 * @param connection 连接
 * @param point 待检测点
 * @param nodes 所有节点
 * @param nodePositions 节点位置映射
 * @param threshold 阈值
 */
export function isPointNearConnection(
  connection: Connection,
  point: { x: number; y: number },
  nodes: NodeInstance[],
  nodePositions: Map<string, { x: number; y: number; width: number; height: number }>,
  threshold: number = 10
): boolean {
  const breakpoints = getConnectionBreakpoints(connection, nodes, nodePositions);
  if (!breakpoints) return false;

  const { start, end, cp1, cp2 } = breakpoints;

  // 如果有控制点，检测贝塞尔曲线
  if (cp1 && cp2) {
    // 简化检测：检查点到线段的距离
    return isPointNearLine(start, cp1, point, threshold) ||
           isPointNearLine(cp1, cp2, point, threshold) ||
           isPointNearLine(cp2, end, point, threshold);
  }

  return isPointNearLine(start, end, point, threshold);
}

/**
 * 检测点是否在线段附近
 */
function isPointNearLine(
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  point: { x: number; y: number },
  threshold: number
): boolean {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const lengthSq = dx * dx + dy * dy;

  if (lengthSq === 0) {
    const d = Math.sqrt((point.x - p1.x) ** 2 + (point.y - p1.y) ** 2);
    return d <= threshold;
  }

  const t = Math.max(0, Math.min(1, ((point.x - p1.x) * dx + (point.y - p1.y) * dy) / lengthSq));
  const projX = p1.x + t * dx;
  const projY = p1.y + t * dy;
  const dist = Math.sqrt((point.x - projX) ** 2 + (point.y - projY) ** 2);

  return dist <= threshold;
}

/**
 * 获取连接的方向类型
 * @param fromPortId 源端口 ID
 * @param toPortId 目标端口 ID
 */
export function getPortType(fromPortId: string, toPortId: string, fromPortType?: PortType, toPortType?: PortType): 'same' | 'compatible' | 'incompatible' {
  const fromType = fromPortType || 'any';
  const toType = toPortType || 'any';

  if (fromType === 'any' || toType === 'any') return 'compatible';
  if (fromType === toType) return 'same';

  const typeHierarchy: Record<string, string[]> = {
    string: ['string'],
    image: ['image', 'string'],
    audio: ['audio', 'string'],
    array: ['array'],
    object: ['object']
  };

  const compatibleTargets = typeHierarchy[fromType] || [];
  return compatibleTargets.includes(toType) ? 'compatible' : 'incompatible';
}

/**
 * 验证连接的唯一性
 * @param connections 现有连接数组
 * @param newFrom 新连接的起点
 * @param newTo 新连接的目标
 */
export function isConnectionDuplicate(
  connections: Connection[],
  newFrom: string,
  newTo: string
): boolean {
  return connections.some(conn => conn.from === newFrom && conn.to === newTo);
}

/**
 * 获取节点的所有连接（入站和出站）
 * @param nodeId 节点 ID
 * @param connections 所有连接
 */
export function getNodeConnections(nodeId: string, connections: Connection[]): {
  inbound: Connection[];
  outbound: Connection[];
} {
  return {
    inbound: connections.filter(c => c.to.startsWith(nodeId + ':')),
    outbound: connections.filter(c => c.from.startsWith(nodeId + ':'))
  };
}
