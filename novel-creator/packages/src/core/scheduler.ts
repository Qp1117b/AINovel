/**
 * core/scheduler —— 就绪队列调度
 *
 * 与 v2 的区别：没有批次屏障，任一节点完成立刻释放下游。
 * 汇合策略只决定“何时算凑够上游”：all 等全部，any 等第一个，quorum 等够 N 个。
 * 失败仍然是 fail-fast；any/quorum 不负责吞掉失败分支。
 */

import { CancelledError, EngineError, toEngineError } from './errors.ts';
import type { GraphIndex } from './graph.ts';
import type { NodeJoinPolicy, Workflow } from './types.ts';

export interface ScheduleOptions {
  workflow: Workflow;
  index: GraphIndex;
  maxConcurrency: number;
  signal: AbortSignal;
  /** 节点汇合策略；不传按 all 处理 */
  joinFor?(nodeId: string): NodeJoinPolicy | undefined;
  /** 执行单个节点；失败时抛 EngineError */
  execute(nodeId: string): Promise<void>;
}

interface TaskOutcome {
  nodeId: string;
  error: EngineError | null;
}

function joinThreshold(upstreamCount: number, join: NodeJoinPolicy | undefined): number {
  if (upstreamCount <= 0) return 0;
  if (!join || join.mode === 'all') return upstreamCount;
  if (join.mode === 'any') return 1;
  const count = Math.floor(join.count ?? Math.ceil(upstreamCount / 2));
  return Math.min(upstreamCount, Math.max(1, count));
}

export async function schedule(options: ScheduleOptions): Promise<void> {
  const { workflow, index, signal } = options;
  const maxConcurrency = Math.max(1, Math.floor(options.maxConcurrency));
  const total = workflow.nodes.length;

  const rank = new Map<string, number>();
  workflow.nodes.forEach((node, i) => rank.set(node.id, i));

  // 反查每个节点的唯一上游节点（同一对节点多条边只算一个依赖）
  const upstream = new Map<string, Set<string>>();
  for (const node of workflow.nodes) upstream.set(node.id, new Set());
  for (const [from, dependents] of index.dependents) {
    for (const to of dependents) upstream.get(to)?.add(from);
  }

  const threshold = new Map<string, number>();
  const arrived = new Map<string, number>();
  for (const node of workflow.nodes) {
    threshold.set(node.id, joinThreshold(upstream.get(node.id)?.size ?? 0, options.joinFor?.(node.id)));
    arrived.set(node.id, 0);
  }

  const ready: string[] = [];
  const queued = new Set<string>();
  const enqueue = (nodeId: string): void => {
    if (queued.has(nodeId)) return;
    queued.add(nodeId);
    ready.push(nodeId);
  };

  for (const node of workflow.nodes) {
    if ((threshold.get(node.id) ?? 0) === 0) enqueue(node.id);
  }
  ready.sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));

  const completed = new Set<string>();
  const inflight = new Map<string, Promise<TaskOutcome>>();

  while (completed.size < total) {
    if (signal.aborted) throw new CancelledError();

    while (inflight.size < maxConcurrency && ready.length > 0) {
      const nodeId = ready.shift();
      if (nodeId === undefined) break;
      queued.delete(nodeId);
      if (completed.has(nodeId) || inflight.has(nodeId)) continue;

      const task = options
        .execute(nodeId)
        .then<TaskOutcome>(() => ({ nodeId, error: null }))
        .catch((e: unknown): TaskOutcome => ({ nodeId, error: toEngineError(e, nodeId) }));

      inflight.set(nodeId, task);
    }

    if (inflight.size === 0) {
      throw new EngineError('validation', `没有可执行节点，图可能包含环或不可达节点（已完成 ${completed.size}/${total}）`);
    }

    const outcome = await Promise.race([...inflight.values()]);
    inflight.delete(outcome.nodeId);

    if (outcome.error) {
      // 先等在跑的节点收尾，避免宿主请求悬空
      await Promise.allSettled([...inflight.values()]);
      throw outcome.error;
    }

    completed.add(outcome.nodeId);
    for (const dependent of index.dependents.get(outcome.nodeId) ?? []) {
      if (completed.has(dependent)) continue;
      const next = (arrived.get(dependent) ?? 0) + 1;
      arrived.set(dependent, next);
      if (next >= (threshold.get(dependent) ?? 0)) enqueue(dependent);
    }
  }
}
