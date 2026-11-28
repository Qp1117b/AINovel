/**
 * nodes/io/user-input —— 用户输入节点
 * 输出端口固定为 result；模板/画布都必须引用这个名字（v2 的 "value" 拼写错误在这里会直接失败）。
 */

import { EngineError } from '../../core/errors.ts';
import type { NodeImplementation } from '../../core/registry.ts';
import type { NodeSpec } from '../../core/types.ts';

const spec: NodeSpec = {
  type: 'io.user_input',
  category: 'io',
  name: '用户输入',
  description: '向用户提问并取得输入，作为下游节点的数据来源',
  inputs: [],
  outputs: [{ id: 'result', name: '输入结果', type: 'string', required: true }],
  params: [
    { id: 'prompt', name: '提示文本', type: 'text', default: '这一章想写什么？' },
    { id: 'mode', name: '输入模式', type: 'select', options: ['text', 'select', 'confirm'], default: 'text' },
    { id: 'options', name: '选项列表', type: 'json', default: '[]' },
  ],
};

function parseOptions(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === 'string' && raw.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
}

const implementation: NodeImplementation = {
  spec,
  async compute(node, ctx) {
    const prompt = ctx.paramOrDefault<string>('prompt', '这一节想写什么？');
    const mode = ctx.paramOrDefault<'text' | 'select' | 'confirm'>('mode', 'text');
    const options = parseOptions(ctx.param<unknown>('options'));

    if (!ctx.host.requestInput) {
      throw new EngineError('host', '当前宿主不支持用户输入', node.id);
    }

    const value = await ctx.host.requestInput({
      prompt,
      mode,
      options,
      signal: ctx.signal,
    });

    ctx.output('result', value);
  },
};

export default implementation;
