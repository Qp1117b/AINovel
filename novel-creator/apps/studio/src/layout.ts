/**
 * 画布排版：auto 节点按拓扑层级从左到右，manual 节点保留自己的位置。
 * 只为“打开就能看懂”，不参与调度。
 */

import type { Workflow } from '@engine/core';

export interface XY {
  x: number;
  y: number;
}

export function layeredLayout(workflow: Workflow): Record<string, XY> {
  const ids = workflow.nodes.map((n) => n.id);
  const indegree = new Map<string, number>(ids.map((id) => [id, 0]));
  const children = new Map<string, string[]>(ids.map((id) => [id, []]));

  for (const c of workflow.connections) {
    const from = c.from.split(':')[0] ?? '';
    const to = c.to.split(':')[0] ?? '';
    if (!from || !to) continue;
    children.get(from)?.push(to);
    indegree.set(to, (indegree.get(to) ?? 0) + 1);
  }

  const depth = new Map<string, number>();
  const queue = ids.filter((id) => (indegree.get(id) ?? 0) === 0);
  for (const id of queue) depth.set(id, 0);

  while (queue.length > 0) {
    const id = queue.shift() as string;
    for (const next of children.get(id) ?? []) {
      depth.set(next, Math.max(depth.get(next) ?? 0, (depth.get(id) ?? 0) + 1));
      indegree.set(next, (indegree.get(next) ?? 1) - 1);
      if ((indegree.get(next) ?? 0) === 0) queue.push(next);
    }
  }

  const lanes = new Map<number, number>();
  const positions: Record<string, XY> = {};
  for (const node of workflow.nodes) {
    if (node.layout === 'manual' && node.position) {
      positions[node.id] = { x: node.position.x, y: node.position.y };
      continue;
    }
    const d = depth.get(node.id) ?? 0;
    const lane = lanes.get(d) ?? 0;
    lanes.set(d, lane + 1);
    positions[node.id] = { x: d * 280, y: lane * 118 };
  }
  return positions;
}
