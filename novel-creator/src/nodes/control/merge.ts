// ║  节点：合并                                                     ║
// ║  type: control.merge                                            ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/control/merge
 */

import type { NodeSpec, ExecutionContext, NodeInstance } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'control.merge',
  category: 'control',
  name: '合并',
  description: '合并多个输入',
  inputs: [
    { id: 'input1', name: '输入1', type: 'any', direction: 'input', required: false },
    { id: 'input2', name: '输入2', type: 'any', direction: 'input', required: false },
    { id: 'input3', name: '输入3', type: 'any', direction: 'input', required: false }
  ],
  outputs: [
    { id: 'output', name: '合并输出', type: 'any', direction: 'output' }
  ],
  params: [
    { id: 'mergeType', name: '合并方式', type: 'select', options: ['concat', 'first', 'last', 'merge'], default: 'first' }
  ],
  defaultParams: {
    mergeType: 'first'
  }
};

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const input1 = ctx.getPortValue(node.id, 'input1');
  const input2 = ctx.getPortValue(node.id, 'input2');
  const input3 = ctx.getPortValue(node.id, 'input3');
  const { mergeType } = node.params;

  const inputs = [input1, input2, input3].filter(x => x !== undefined);

  if (inputs.length === 0) {
    ctx.setPortValue(node.id, 'output', undefined);
    return;
  }

  let result: unknown;

  switch (mergeType) {
    case 'concat':
      result = inputs.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join('\n');
      break;
    case 'first':
      result = inputs[0];
      break;
    case 'last':
      result = inputs[inputs.length - 1];
      break;
    case 'merge':
      result = Object.assign({}, ...inputs.filter(x => typeof x === 'object' && x !== null));
      break;
    default:
      result = inputs[0];
  }

  ctx.setPortValue(node.id, 'output', result);
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
