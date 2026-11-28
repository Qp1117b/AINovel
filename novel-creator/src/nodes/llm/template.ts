// ║  节点：LLM 模板                                                  ║
// ║  type: llm.template                                             ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/llm/template
 */

import type { NodeSpec, ExecutionContext, NodeInstance, APIResponse } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'llm.template',
  category: 'llm',
  name: 'LLM 模板',
  description: '填充模板后调用 LLM',
  inputs: [
    { id: 'template', name: '模板', type: 'string', direction: 'input', required: true },
    { id: 'vars', name: '变量', type: 'object', direction: 'input', required: true }
  ],
  outputs: [
    { id: 'result', name: '结果', type: 'string', direction: 'output' }
  ],
  params: [
    { id: 'model', name: '模型', type: 'select', options: ['gpt-4', 'gpt-3.5-turbo', 'claude-3'], default: 'gpt-4' },
    { id: 'temperature', name: '温度', type: 'number', min: 0, max: 2, default: 0.7 }
  ],
  defaultParams: {
    model: 'gpt-4',
    temperature: 0.7
  }
};

function fillTemplate(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    return vars[key] !== undefined ? String(vars[key]) : `{{${key}}}`;
  });
}

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const template = ctx.getPortValue(node.id, 'template') as string | undefined;
  const vars = ctx.getPortValue(node.id, 'vars') as Record<string, unknown> | undefined;

  if (!template) {
    throw new Error('Template is required');
  }

  if (!vars) {
    throw new Error('Variables object is required');
  }

  const filled = fillTemplate(template, vars);
  const { model, temperature } = node.params;

  const apiResponse = await ctx.callAPI('text', {
    model,
    prompt: filled,
    temperature
  });

  const response = apiResponse as APIResponse;
  ctx.setPortValue(node.id, 'result', response.text || '');
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
