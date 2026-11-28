import assert from 'node:assert/strict';
import test from 'node:test';

import { Engine } from '../src/core/engine.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import type { Workflow } from '../src/core/types.ts';

test('util.collect：按连线顺序收齐多来源，count 与数组一致', async () => {
  const workflow: Workflow = {
    id: 'collect',
    name: 'collect',
    version: '2.0',
    nodes: [
      { id: 'a', type: 'util.constant', params: { value: '甲' } },
      { id: 'b', type: 'util.constant', params: { value: '乙' } },
      { id: 'c', type: 'util.constant', params: { value: '丙' } },
      { id: 'all', type: 'util.collect', params: {} },
    ],
    connections: [
      { from: 'a:text', to: 'all:values' },
      { from: 'b:text', to: 'all:values' },
      { from: 'c:text', to: 'all:values' },
    ],
  };
  const engine = new Engine({ registry: createDefaultRegistry(), host: new MockHost() });
  const summary = await engine.run(workflow);
  assert.equal(summary.status, 'completed');
  const output = summary.outputs['all'] as { values: unknown[]; count: number };
  assert.deepEqual(output.values, ['甲', '乙', '丙']);
  assert.equal(output.count, 3);
});
