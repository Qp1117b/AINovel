// ║  节点：字符串模板                                               ║
// ║  type: util.template                                            ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/util/template
 */

import type { NodeSpec, ExecutionContext, NodeInstance } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'util.template',
  category: 'utility',
  name: '字符串模板',
  description: '使用变量填充字符串模板',
  inputs: [
    { id: 'template', name: '模板', type: 'string', direction: 'input', required: true },
    { id: 'vars', name: '变量', type: 'object', direction: 'input', required: true }
  ],
  outputs: [
    { id: 'result', name: '结果', type: 'string', direction: 'output' }
  ],
  params: [],
  defaultParams: {}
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

  const result = fillTemplate(template, vars);
  ctx.setPortValue(node.id, 'result', result);
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
