/**
 * nodes/util/template —— 提示词模板（端口随占位符派生）
 * 模板里写 {{topic}} / {{in0}}，端口就自动出现，端口名不再靠人记。
 */

import type { NodeImplementation } from '../../core/registry.ts';
import type { NodeSpec, Port } from '../../core/types.ts';

const placeholderNames = (template: string): string[] => {
  const names = new Set<string>();
  for (const match of template.matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)) {
    const name = match[1];
    if (name) names.add(name);
  }
  return [...names];
};

const spec: NodeSpec = {
  type: 'util.template',
  category: 'utility',
  name: '模板拼接',
  description: '把输入填进模板字符串，输出最终提示词（输入端口由 {{占位符}} 自动派生）',
  inputs: [],
  outputs: [{ id: 'text', name: '拼接结果', type: 'string', required: true }],
  params: [
    {
      id: 'template',
      name: '模板正文',
      type: 'text',
      default: '请围绕「{{topic}}」写一段小说正文。',
    },
  ],
  implVersion: '1',
  cache: { scope: 'global', version: '1' },
  deriveInputs(node: { params: Record<string, unknown> }): Port[] {
    const template = typeof node.params['template'] === 'string' ? node.params['template'] : '';
    return placeholderNames(template).map((name) => ({ id: name, name, type: 'string', required: false }));
  },
};

const implementation: NodeImplementation = {
  spec,
  async compute(_node, ctx) {
    const template = ctx.paramOrDefault<string>('template', '');

    const text = template.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_match, name: string) => {
      const value = ctx.inputOptional<unknown>(name);
      return value === undefined || value === null ? '' : String(value);
    });

    ctx.output('text', text);
  },
};

export default implementation;
