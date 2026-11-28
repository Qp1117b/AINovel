// ║  节点：状态书                                                   ║
// ║  type: io.state_book                                            ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/io/state-book
 */

import type { NodeSpec, ExecutionContext, NodeInstance } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'io.state_book',
  category: 'io',
  name: '状态书',
  description: '读写状态书中的数据',
  inputs: [
    { id: 'key', name: '键', type: 'string', direction: 'input', required: true },
    { id: 'value', name: '值', type: 'any', direction: 'input', required: false }
  ],
  outputs: [
    { id: 'result', name: '结果', type: 'any', direction: 'output' }
  ],
  params: [
    { id: 'bookId', name: '状态书ID', type: 'string', default: '状态书-1' },
    { id: 'mode', name: '模式', type: 'select', options: ['read', 'write', 'update', 'delete'], default: 'read' }
  ],
  defaultParams: {
    bookId: '状态书-1',
    mode: 'read'
  }
};

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const key = ctx.getPortValue(node.id, 'key') as string | undefined;
  const value = ctx.getPortValue(node.id, 'value');
  const { bookId, mode } = node.params;

  if (!key) {
    throw new Error('Key is required for state book operation');
  }

  // 状态书操作通过事件委托给外部处理
  const result = await new Promise((resolve) => {
    ctx.emit('stateBook', {
      nodeId: node.id,
      bookId: bookId as string,
      mode: mode as string,
      key,
      value,
      callback: resolve
    });
  });

  ctx.setPortValue(node.id, 'result', result);
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
