/**
 * nodes/util/collect —— 并行分支的显式汇合点
 *
 * 同名多来源端口 `values` 按连线顺序收齐后输出数组；配合默认 join=all，
 * 下游必须等所有并行分支成功。任何分支失败仍按各自 failurePolicy 处理。
 */

import type { NodeImplementation } from '../../core/registry.ts';
import type { NodeSpec } from '../../core/types.ts';

const spec: NodeSpec = {
  type: 'util.collect',
  category: 'utility',
  name: '并行汇合',
  description: '把同一端口的多条并行来源按连线顺序收成数组',
  inputs: [{ id: 'values', name: '并行结果', type: 'any', required: true, multiple: true }],
  outputs: [
    { id: 'values', name: '结果数组', type: 'array', required: true },
    { id: 'count', name: '分支数', type: 'number', required: true },
  ],
  params: [],
  cache: { scope: 'none', version: '1' },
};

const implementation: NodeImplementation = {
  spec,
  async compute(_node, ctx) {
    const values = ctx.inputs<unknown>('values');
    ctx.output('values', values);
    ctx.output('count', values.length);
    ctx.log('info', `并行汇合完成：${values.length} 条来源`);
  },
};

export default implementation;
