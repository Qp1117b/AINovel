/**
 * core/scheduler —— 就绪队列调度
 * 与 v2 的区别：没有批次屏障。任一节点完成立刻释放下游，并发槽位始终满载。
 */

import { CancelledError, EngineError, toEngineError } from './errors.ts';
import type { GraphIndex } from './graph.ts';
import type { Workflow } from './types.ts';

export interface ScheduleOptions {
  workflow: Workflow;
  index: GraphIndex;
  maxConcurrency: number;
  signal: AbortSignal;
  /** 执行单个节点；失败时抛 EngineError */
  execute(nodeId: string): Promise<void>;
}

interface TaskOutcome {
  nodeId: string;
  error: EngineError | null;
}

export async function schedule(options: ScheduleOptions): Promise<void> {
  const { workflow, index, signal } = options;
  const maxConcurrency = Math.max(1, Math.floor(options.maxConcurrency));
  const total = workflow.nodes.length;

  const rank = new Map<string, number>();
  workflow.nodes.forEach((node, i) => rank.set(node.id, i));

  const indegree = new Map(index.indegree);
  const ready: string[] = [];
  for (const [nodeId, degree] of indegree) {
    if (degree === 0) ready.push(nodeId);
  }
  ready.sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));

  const completed = new Set<string>();
  const inflight = new Map<string, Promise<TaskOutcome>>();

  while (completed.size < total) {
    if (signal.aborted) throw new CancelledError();

    while (inflight.size < maxConcurrency && ready.length > 0) {
      const nodeId = ready.shift();
      if (nodeId === undefined) break;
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
      const degree = (indegree.get(dependent) ?? 0) - 1;
      indegree.set(dependent, degree);
      if (degree === 0 && !completed.has(dependent)) ready.push(dependent);
    }
  }
}
