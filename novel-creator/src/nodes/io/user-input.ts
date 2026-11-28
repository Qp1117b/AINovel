// ║  节点：用户输入                                                 ║
// ║  type: io.user_input                                            ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/io/user-input
 */

import type { NodeSpec, ExecutionContext, NodeInstance } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'io.user_input',
  category: 'io',
  name: '用户输入',
  description: '获取用户输入',
  inputs: [],
  outputs: [
    { id: 'result', name: '输入结果', type: 'string', direction: 'output' }
  ],
  params: [
    { id: 'prompt', name: '提示文本', type: 'string', default: '请输入' },
    { id: 'inputMode', name: '输入模式', type: 'select', options: ['text', 'select', 'confirm'], default: 'text' },
    { id: 'options', name: '选项列表', type: 'json', default: '[]' }
  ],
  defaultParams: {
    prompt: '请输入',
    inputMode: 'text',
    options: []
  }
};

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const { prompt, inputMode, options } = node.params;
  const optionsList = typeof options === 'string' ? JSON.parse(options) : (options || []);

  return new Promise((resolve) => {
    ctx.emit('userInput', {
      nodeId: node.id,
      prompt: prompt as string,
      inputMode: inputMode as string,
      options: optionsList as string[],
      callback: (value: unknown) => {
        ctx.setPortValue(node.id, 'result', value);
        resolve();
      }
    });
  });
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
