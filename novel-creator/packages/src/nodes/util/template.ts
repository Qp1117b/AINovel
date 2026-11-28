/**
 * nodes/util/template —— 提示词模板
 * 只声明一个输入端口 topic；模板正文里用 {{topic}} 占位。
 */

import type { NodeImplementation } from '../../core/registry.ts';
import type { NodeSpec } from '../../core/types.ts';

const spec: NodeSpec = {
  type: 'util.template',
  category: 'utility',
  name: '模板拼接',
  description: '把输入填进模板字符串，输出最终提示词',
  inputs: [{ id: 'topic', name: '主题', type: 'string', required: true }],
  outputs: [{ id: 'text', name: '拼接结果', type: 'string', required: true }],
  params: [
    {
      id: 'template',
      name: '模板正文',
      type: 'text',
      default: '请围绕「{{topic}}」写一段小说正文。',
    },
  ],
};

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

const implementation: NodeImplementation = {
  spec,
  async compute(_node, ctx) {
    const template = ctx.paramOrDefault<string>('template', '');
    const topic = ctx.input<string>('topic');

    const text = template.replace(PLACEHOLDER, (_match, name: string) => {
      if (name === 'topic') return String(topic);
      const value = ctx.inputOptional<unknown>(name);
      return value === undefined || value === null ? '' : String(value);
    });

    ctx.output('text', text);
  },
};

export default implementation;
