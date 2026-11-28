// ║  节点：延时                                                    ║
// ║  type: control.delay                                            ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/control/delay
 */

import type { NodeSpec, ExecutionContext, NodeInstance } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'control.delay',
  category: 'control',
  name: '延时',
  description: '延迟执行指定时间后传递输入',
  inputs: [
    { id: 'input', name: '输入', type: 'any', direction: 'input', required: false }
  ],
  outputs: [
    { id: 'output', name: '输出', type: 'any', direction: 'output' }
  ],
  params: [
    { id: 'delayMs', name: '延迟毫秒', type: 'number', default: 1000 }
  ],
  defaultParams: {
    delayMs: 1000
  }
};

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const input = ctx.getPortValue(node.id, 'input');
  const { delayMs } = node.params;

  await new Promise(resolve => setTimeout(resolve, delayMs as number));

  ctx.setPortValue(node.id, 'output', input);
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
