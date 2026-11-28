// ║  模块 05：执行引擎                                               ║
// ║  工作流执行、节点调度、并行控制                                    ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module Executor — 执行引擎
 */

import type { Workflow, NodeStatus, ExecutionContext, APIResponse, NodeInstance } from './types';
import { EventBus } from './event-bus';
import { getNodeSpec } from './node-registry';
import { topologicalSort, getReadyNodes, detectDeadlock } from './graph';

interface ExecutorEvents {
  nodeStart: { nodeId: string };
  nodeComplete: { nodeId: string };
  nodeError: { nodeId: string; error: Error };
  progress: { completed: number; total: number; currentBatch: string[] };
  complete: void;
  apiCall: { type: 'text' | 'image' | 'audio'; config: Record<string, unknown> };
  userInput: {
    nodeId: string;
    prompt: string;
    inputMode: string;
    options: string[];
    callback: (value: unknown) => void;
  };
}

/**
 * 执行引擎
 * 负责工作流的执行调度、节点并行执行、状态管理
 */
export class Executor extends EventBus {
  private workflow: Workflow | null = null;
  private nodeStates: Map<string, NodeStatus> = new Map();
  private dataFlow: Map<string, unknown> = new Map();
  private abortController: AbortController | null = null;
  private maxConcurrency = 4;

  constructor() {
    super();
  }

  /**
   * 设置最大并发数
   * @param max 最大并发节点数
   */
  setMaxConcurrency(max: number): void {
    this.maxConcurrency = Math.max(1, max);
  }

  /**
   * 加载工作流
   * @param workflow 工作流定义
   */
  loadWorkflow(workflow: Workflow): void {
    this.workflow = workflow;
    this.nodeStates.clear();
    this.dataFlow.clear();

    for (const node of workflow.nodes) {
      this.nodeStates.set(node.id, 'idle');
    }
  }

  /**
   * 获取当前工作流
   */
  getWorkflow(): Workflow | null {
    return this.workflow;
  }

  /**
   * 执行工作流
   * @param signal 可选的 AbortSignal
   */
  async execute(signal?: AbortSignal): Promise<void> {
    if (!this.workflow) {
      throw new Error('No workflow loaded');
    }

    this.abortController = signal ? null : new AbortController();
    const abortSignal = signal || this.abortController!.signal;

    const order = topologicalSort(this.workflow);
    const completed = new Set<string>();
    const pending = new Set(order);

    this.emit('progress', { completed: 0, total: order.length, currentBatch: [] });

    while (pending.size > 0) {
      if (abortSignal.aborted) {
        throw new Error('Execution aborted');
      }

      const ready = getReadyNodes(this.workflow, completed, pending);

      if (detectDeadlock(this.workflow, completed, pending)) {
        throw new Error('Deadlock detected: circular dependency or unmet inputs');
      }

      // 并行执行就绪节点（限制并发数）
      const batch = ready.slice(0, this.maxConcurrency);
      await Promise.all(batch.map(id => this.executeNode(id)));

      batch.forEach(id => {
        completed.add(id);
        pending.delete(id);
      });

      this.emit('progress', {
        completed: completed.size,
        total: order.length,
        currentBatch: batch
      });
    }

    this.emit('complete');
  }

  /**
   * 中止执行
   */
  abort(): void {
    if (this.abortController) {
      this.abortController.abort();
    }
  }

  /**
   * 执行单个节点
   * @param nodeId 节点 ID
   */
  async executeNode(nodeId: string): Promise<void> {
    if (!this.workflow) return;

    const node = this.workflow.nodes.find(n => n.id === nodeId);
    if (!node) return;

    const spec = getNodeSpec(node.type);
    if (!spec) {
      throw new Error(`Unknown node type: ${node.type}`);
    }

    this.nodeStates.set(nodeId, 'running');
    this.emit('nodeStart', { nodeId });

    try {
      // 构建执行上下文
      const ctx = this.buildContext(nodeId);

      // 执行节点计算函数
      if (spec.compute) {
        await spec.compute(node, ctx);
      }

      this.nodeStates.set(nodeId, 'completed');
      this.emit('nodeComplete', { nodeId });
    } catch (error) {
      this.nodeStates.set(nodeId, 'error');
      const err = error instanceof Error ? error : new Error(String(error));
      this.emit('nodeError', { nodeId, error: err });
      throw err;
    }
  }

  /**
   * 构建执行上下文
   * @param nodeId 当前节点 ID
   */
  private buildContext(nodeId: string): ExecutionContext {
    const workflow = this.workflow!;

    return {
      workflow,
      nodeStates: this.nodeStates,
      dataFlow: this.dataFlow,
      abortSignal: this.abortController?.signal || new AbortController().signal,

      getPortValue: (nId: string, portId: string): unknown => {
        const key = `${nId}:${portId}`;
        return this.dataFlow.get(key);
      },

      setPortValue: (nId: string, portId: string, value: unknown): void => {
        const key = `${nId}:${portId}`;
        this.dataFlow.set(key, value);
      },

      isNodeReady: (nId: string): boolean => {
        return this.nodeStates.get(nId) === 'completed';
      },

      callAPI: async (type, config): Promise<APIResponse> => {
        return new Promise((resolve, reject) => {
          this.emit('apiCall', {
            type,
            config,
            callback: (response: APIResponse) => {
              if (response.error) {
                reject(new Error(response.error));
              } else {
                resolve(response);
              }
            }
          });
        });
      },

      emit: (event: string, data: unknown): void => {
        this.emit(event as any, data);
      }
    };
  }

  /**
   * 获取节点状态
   * @param nodeId 节点 ID
   */
  getNodeState(nodeId: string): NodeStatus | undefined {
    return this.nodeStates.get(nodeId);
  }

  /**
   * 获取节点输出
   * @param nodeId 节点 ID
   * @param portId 端口 ID
   */
  getNodeOutput(nodeId: string, portId: string): unknown {
    return this.dataFlow.get(`${nodeId}:${portId}`);
  }

  /**
   * 预热节点（加载节点模块）
   */
  async warmup(): Promise<void> {
    if (!this.workflow) return;

    const specs = [...new Set(this.workflow.nodes.map(n => n.type))];
    for (const type of specs) {
      const spec = getNodeSpec(type);
      if (spec) {
        // 触发节点模块加载
        await Promise.resolve();
      }
    }
  }

  /**
   * 获取执行统计
   */
  getStats(): { total: number; completed: number; running: number; error: number } {
    let completed = 0, running = 0, error = 0;

    this.nodeStates.forEach(state => {
      switch (state) {
        case 'completed': completed++; break;
        case 'running': running++; break;
        case 'error': error++; break;
      }
    });

    return {
      total: this.nodeStates.size,
      completed,
      running,
      error
    };
  }

  /**
   * 重置执行状态
   */
  reset(): void {
    if (this.workflow) {
      for (const node of this.workflow.nodes) {
        this.nodeStates.set(node.id, 'idle');
      }
    }
    this.dataFlow.clear();
    if (this.abortController) {
      this.abortController = null;
    }
  }
}
