// ║  可视化工作流执行器                                               ║
// ║  将节点图转换为可执行工作流并驱动执行                               ║
// ╚══════════════════════════════════════════════════════════════════╝

import type { Workflow, NodeInstance, Connection, NodeStatus } from '../core/types';
import { Executor } from '../core/executor';
import { getNodeSpec } from '../core/node-registry';
import { registerAllNodes } from '../nodes';

export interface VisualExecutionOptions {
  maxConcurrency?: number;
  onNodeStart?: (nodeId: string, nodeType: string) => void;
  onNodeComplete?: (nodeId: string, nodeType: string, outputs: Record<string, unknown>) => void;
  onNodeError?: (nodeId: string, nodeType: string, error: Error) => void;
  onProgress?: (completed: number, total: number, currentNode: string) => void;
  onComplete?: (results: VisualExecutionResult) => void;
}

export interface VisualExecutionResult {
  success: boolean;
  outputs: Map<string, Record<string, unknown>>;
  errors: Array<{ nodeId: string; nodeType: string; error: string }>;
  duration: number;
  completedNodes: number;
  totalNodes: number;
}

export class VisualWorkflowExecutor {
  private executor: Executor;
  private workflow: Workflow | null = null;
  private nodeOutputs: Map<string, Record<string, unknown>> = new Map();
  private nodeErrors: Array<{ nodeId: string; nodeType: string; error: string }> = [];
  private isRunning = false;
  private shouldAbort = false;

  constructor() {
    this.executor = new Executor();
    registerAllNodes();
  }

  loadWorkflow(workflow: Workflow): void {
    this.workflow = workflow;
    this.nodeOutputs.clear();
    this.nodeErrors = [];
    this.executor.loadWorkflow(workflow);
  }

  async execute(options: VisualExecutionOptions = {}): Promise<VisualExecutionResult> {
    if (!this.workflow) {
      throw new Error('No workflow loaded');
    }

    if (this.isRunning) {
      throw new Error('Execution already in progress');
    }

    this.isRunning = true;
    this.shouldAbort = false;

    if (options.maxConcurrency) {
      this.executor.setMaxConcurrency(options.maxConcurrency);
    }

    const startTime = Date.now();
    const totalNodes = this.workflow.nodes.length;
    let completedNodes = 0;

    const bindNodeCallback = <T>(
      method: 'onNodeStart' | 'onNodeComplete' | 'onNodeError',
      nodeId: string,
      nodeType: string,
      data?: T
    ) => {
      if (this.shouldAbort) return;
      const callback = options[method] as ((...args: any[]) => void) | undefined;
      if (callback) {
        if (method === 'onNodeComplete' && data) {
          callback(nodeId, nodeType, data);
        } else if (method === 'onNodeError' && data) {
          callback(nodeId, nodeType, data);
        } else {
          callback(nodeId, nodeType);
        }
      }
    };

    this.executor.on('nodeStart', ({ nodeId }) => {
      const node = this.workflow?.nodes.find(n => n.id === nodeId);
      if (node) {
        bindNodeCallback('onNodeStart', nodeId, node.type);
      }
    });

    this.executor.on('nodeComplete', ({ nodeId }) => {
      const node = this.workflow?.nodes.find(n => n.id === nodeId);
      if (node) {
        const outputs: Record<string, unknown> = {};
        for (const [key, value] of this.nodeOutputs.entries()) {
          if (key.startsWith(nodeId + ':')) {
            outputs[key.split(':')[1]] = value;
          }
        }
        bindNodeCallback('onNodeComplete', nodeId, node.type, outputs);
        completedNodes++;
        options.onProgress?.(completedNodes, totalNodes, nodeId);
      }
    });

    this.executor.on('nodeError', ({ nodeId, error }) => {
      const node = this.workflow?.nodes.find(n => n.id === nodeId);
      if (node) {
        this.nodeErrors.push({ nodeId, nodeType: node.type, error: error.message });
        bindNodeCallback('onNodeError', nodeId, node.type, error);
      }
    });

    this.executor.on('progress', ({ completed, total, currentBatch }) => {
      if (currentBatch.length > 0) {
        options.onProgress?.(completed, total, currentBatch[0]);
      }
    });

    try {
      const signal = options as any;
      await this.executor.execute(signal?.signal);

      const duration = Date.now() - startTime;
      const success = this.nodeErrors.length === 0 && !this.shouldAbort;

      const result: VisualExecutionResult = {
        success,
        outputs: this.nodeOutputs,
        errors: [...this.nodeErrors],
        duration,
        completedNodes,
        totalNodes
      };

      options.onComplete?.(result);
      return result;

    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      this.nodeErrors.push({
        nodeId: 'execution',
        nodeType: 'system',
        error: err.message
      });

      return {
        success: false,
        outputs: this.nodeOutputs,
        errors: [...this.nodeErrors],
        duration: Date.now() - startTime,
        completedNodes,
        totalNodes
      };

    } finally {
      this.isRunning = false;
    }
  }

  abort(): void {
    if (this.isRunning) {
      this.shouldAbort = true;
      this.executor.abort();
    }
  }

  getNodeOutput(nodeId: string, portId: string): unknown {
    return this.nodeOutputs.get(`${nodeId}:${portId}`);
  }

  getNodeOutputs(nodeId: string): Record<string, unknown> | null {
    const outputs: Record<string, unknown> = {};
    let found = false;

    for (const [key, value] of this.nodeOutputs.entries()) {
      if (key.startsWith(nodeId + ':')) {
        outputs[key.split(':')[1]] = value;
        found = true;
      }
    }

    return found ? outputs : null;
  }

  isExecuting(): boolean {
    return this.isRunning;
  }

  getExecutionStats(): { total: number; completed: number; running: number; error: number } {
    return this.executor.getStats();
  }

  reset(): void {
    this.executor.reset();
    this.nodeOutputs.clear();
    this.nodeErrors = [];
  }
}

export const visualWorkflowExecutor = new VisualWorkflowExecutor();
