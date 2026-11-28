// ║  节点：循环                                                     ║
// ║  type: control.loop                                             ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/control/loop
 */

import type { NodeSpec, ExecutionContext, NodeInstance } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'control.loop',
  category: 'control',
  name: '循环',
  description: '遍历数组或执行多次',
  inputs: [
    { id: 'items', name: '数组', type: 'array', direction: 'input', required: false },
    { id: 'body', name: '循环体', type: 'any', direction: 'input', required: false }
  ],
  outputs: [
    { id: 'results', name: '结果数组', type: 'array', direction: 'output' }
  ],
  params: [
    { id: 'maxIterations', name: '最大迭代次数', type: 'number', default: 10 }
  ],
  defaultParams: {
    maxIterations: 10
  }
};

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const items = ctx.getPortValue(node.id, 'items') as unknown[] | undefined;
  const body = ctx.getPortValue(node.id, 'body');
  const { maxIterations } = node.params;

  const results: unknown[] = [];

  if (Array.isArray(items)) {
    const limit = Math.min(items.length, maxIterations as number);
    for (let i = 0; i < limit; i++) {
      results.push(body !== undefined ? body : items[i]);
    }
  } else {
    const count = Math.min(maxIterations as number, 10);
    for (let i = 0; i < count; i++) {
      results.push(body !== undefined ? body : i);
    }
  }

  ctx.setPortValue(node.id, 'results', results);
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
