/**
 * nodes/util/constant_json —— 固定对象/数组常量
 *
 * 给“补齐工作流”传当前章形态参数，不把对象塞进字符串再解析。
 */

import { EngineError } from '../../core/errors.ts';
import type { NodeImplementation } from '../../core/registry.ts';
import type { NodeSpec } from '../../core/types.ts';

const spec: NodeSpec = {
  type: 'util.constant_json',
  category: 'utility',
  name: 'JSON 常量',
  description: '输出一个固定 JSON 对象或数组，可用于传递章级规格、配置快照',
  inputs: [],
  outputs: [{ id: 'value', name: '值', type: 'object', required: true }],
  params: [{ id: 'value', name: 'JSON 内容', type: 'json', default: {} }],
  implVersion: '1',
  cache: { scope: 'global', version: '1' },
};

function parse(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    throw new EngineError('validation', 'JSON 常量不是合法 JSON');
  }
}

const implementation: NodeImplementation = {
  spec,
  async compute(_node, ctx) {
    ctx.output('value', parse(ctx.param<unknown>('value')));
  },
};

export default implementation;
