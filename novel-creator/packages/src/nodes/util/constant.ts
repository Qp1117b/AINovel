/**
 * nodes/util/constant —— 常量
 * 用途：迁移 v1 配置时承接 "auto"/文件等暂未建模的输入，保证图仍然可运行、可校验。
 */

import type { NodeImplementation } from '../../core/registry.ts';
import type { NodeSpec } from '../../core/types.ts';

const spec: NodeSpec = {
  type: 'util.constant',
  category: 'utility',
  name: '常量',
  description: '输出一个固定字符串',
  inputs: [],
  outputs: [{ id: 'text', name: '值', type: 'string', required: true }],
  params: [{ id: 'value', name: '内容', type: 'text', default: '' }],
  implVersion: '1',
  cache: { scope: 'global', version: '1' },
};

const implementation: NodeImplementation = {
  spec,
  async compute(_node, ctx) {
    ctx.output('text', ctx.paramOrDefault<string>('value', ''));
  },
};

export default implementation;
