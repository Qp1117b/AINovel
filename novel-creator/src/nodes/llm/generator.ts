// ║  节点：LLM 执行器                                                ║
// ║  type: llm.generate                                             ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/llm/generator
 */

import type { NodeSpec, ExecutionContext, NodeInstance, APIResponse } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'llm.generate',
  category: 'llm',
  name: 'LLM 执行器',
  description: '调用 LLM API 生成文本',
  inputs: [
    { id: 'prompt', name: '提示词', type: 'string', direction: 'input', required: true },
    { id: 'system', name: '系统提示', type: 'string', direction: 'input', required: false }
  ],
  outputs: [
    { id: 'result', name: '结果', type: 'string', direction: 'output' },
    { id: 'tokens', name: 'Token统计', type: 'object', direction: 'output' }
  ],
  params: [
    { id: 'model', name: '模型', type: 'select', options: ['gpt-4', 'gpt-3.5-turbo', 'claude-3'], default: 'gpt-4' },
    { id: 'temperature', name: '温度', type: 'number', min: 0, max: 2, default: 0.7 },
    { id: 'maxTokens', name: '最大Token', type: 'number', min: 1, max: 32000, default: 4000 }
  ],
  defaultParams: {
    model: 'gpt-4',
    temperature: 0.7,
    maxTokens: 4000
  }
};

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const prompt = ctx.getPortValue(node.id, 'prompt') as string | undefined;
  const system = ctx.getPortValue(node.id, 'system') as string | undefined;

  if (!prompt) {
    throw new Error('Prompt is required for LLM generation');
  }

  const { model, temperature, maxTokens } = node.params;

  const apiResponse = await ctx.callAPI('text', {
    model,
    prompt,
    system,
    temperature,
    max_tokens: maxTokens
  });

  const response = apiResponse as APIResponse;
  ctx.setPortValue(node.id, 'result', response.text || '');
  ctx.setPortValue(node.id, 'tokens', response.tokens || { input: 0, output: 0 });
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
