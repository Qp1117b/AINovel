// ║  节点：跨章记忆                                                 ║
// ║  type: io.memory                                                ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/io/memory
 */

import type { NodeSpec, ExecutionContext, NodeInstance } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'io.memory',
  category: 'io',
  name: '跨章记忆',
  description: '跨章节记忆管理',
  inputs: [
    { id: 'key', name: '键', type: 'string', direction: 'input', required: true },
    { id: 'value', name: '值', type: 'any', direction: 'input', required: false }
  ],
  outputs: [
    { id: 'result', name: '结果', type: 'any', direction: 'output' }
  ],
  params: [
    { id: 'memoryType', name: '记忆类型', type: 'select', options: ['last', 'all', 'summary'], default: 'last' }
  ],
  defaultParams: {
    memoryType: 'last'
  }
};

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const key = ctx.getPortValue(node.id, 'key') as string | undefined;
  const value = ctx.getPortValue(node.id, 'value');
  const { memoryType } = node.params;

  if (!key) {
    throw new Error('Key is required for memory operation');
  }

  const result = await new Promise((resolve) => {
    ctx.emit('memory', {
      nodeId: node.id,
      key,
      value,
      memoryType: memoryType as string,
      callback: resolve
    });
  });

  ctx.setPortValue(node.id, 'result', result);
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
