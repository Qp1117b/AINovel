// ║  节点：LLM 角色扮演                                               ║
// ║  type: llm.roles                                                ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/llm/roles
 */

import type { NodeSpec, ExecutionContext, NodeInstance, APIResponse } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'llm.roles',
  category: 'llm',
  name: 'LLM 角色扮演',
  description: '使用角色设定调用 LLM',
  inputs: [
    { id: 'prompt', name: '用户输入', type: 'string', direction: 'input', required: true },
    { id: 'roleCard', name: '角色卡', type: 'string', direction: 'input', required: false }
  ],
  outputs: [
    { id: 'result', name: '结果', type: 'string', direction: 'output' }
  ],
  params: [
    { id: 'role', name: '角色名', type: 'string', default: '助手' },
    { id: 'model', name: '模型', type: 'select', options: ['gpt-4', 'gpt-3.5-turbo', 'claude-3'], default: 'gpt-4' }
  ],
  defaultParams: {
    role: '助手',
    model: 'gpt-4'
  }
};

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const prompt = ctx.getPortValue(node.id, 'prompt') as string | undefined;
  const roleCard = (ctx.getPortValue(node.id, 'roleCard') as string | undefined) || '';
  const { role, model } = node.params;

  if (!prompt) {
    throw new Error('Prompt is required');
  }

  const systemPrompt = roleCard || `你是一个名为${role}的角色。`;

  const apiResponse = await ctx.callAPI('text', {
    model,
    prompt,
    system: systemPrompt
  });

  const response = apiResponse as APIResponse;
  ctx.setPortValue(node.id, 'result', response.text || '');
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
