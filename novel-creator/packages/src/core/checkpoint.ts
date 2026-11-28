/**
 * core/checkpoint —— 断点续跑
 * 一个节点完成即落盘；续跑时输入指纹一致则直接复用输出。
 */

export interface NodeCheckpoint {
  nodeId: string;
  inputHash: string;
  outputs: Record<string, unknown>;
  usage: {
    inputTokens: number;
    outputTokens: number;
    provider: string;
    model: string;
  } | null;
  at: number;
}

export interface CheckpointStore {
  get(runId: string, nodeId: string): Promise<NodeCheckpoint | undefined>;
  set(runId: string, checkpoint: NodeCheckpoint): Promise<void>;
  clear(runId: string): Promise<void>;
}

export class MemoryCheckpointStore implements CheckpointStore {
  private readonly runs = new Map<string, Map<string, NodeCheckpoint>>();

  async get(runId: string, nodeId: string): Promise<NodeCheckpoint | undefined> {
    return this.runs.get(runId)?.get(nodeId);
  }

  async set(runId: string, checkpoint: NodeCheckpoint): Promise<void> {
    let bucket = this.runs.get(runId);
    if (!bucket) {
      bucket = new Map();
      this.runs.set(runId, bucket);
    }
    bucket.set(checkpoint.nodeId, checkpoint);
  }

  async clear(runId: string): Promise<void> {
    this.runs.delete(runId);
  }

  size(runId: string): number {
    return this.runs.get(runId)?.size ?? 0;
  }
}
