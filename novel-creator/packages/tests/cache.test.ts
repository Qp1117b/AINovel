import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Engine, MemoryContentCache, type EngineEvent } from '../src/core/index.ts';
import type { NodeImplementation } from '../src/core/registry.ts';
import { createRegistry } from '../src/core/registry.ts';
import { MockHost } from '../src/host/mock.ts';
import type { Workflow } from '../src/core/index.ts';

let calls = 0;

const echo: NodeImplementation = {
  spec: {
    type: 'test.echo',
    category: 'utility',
    name: '缓存测试节点',
    description: '统计真实计算次数',
    inputs: [],
    outputs: [{ id: 'text', name: '值', type: 'string', required: true }],
    params: [{ id: 'value', name: '内容', type: 'text', default: '墓碑' }],
    implVersion: '1',
    cache: { scope: 'global', version: '1' },
  },
  async compute(_node, ctx) {
    calls += 1;
    ctx.output('text', `计算-${calls}-${ctx.paramOrDefault<string>('value', '')}`);
  },
};

const workflow: Workflow = {
  id: 'cache-test',
  name: '缓存',
  version: '2.0',
  nodes: [{ id: 'e', type: 'test.echo', params: { value: '墓碑' } }],
  connections: [],
};

test('内容缓存：跨运行命中同一输入时不重复计算，bypass 时强制重算', async () => {
  calls = 0;
  const cache = new MemoryContentCache();
  const events: EngineEvent[] = [];
  const engine = new Engine({
    registry: createRegistry([echo]),
    host: new MockHost(),
    cache,
    onEvent: (event) => events.push(event),
  });

  const first = await engine.run(workflow, { runId: 'run-a', cacheNamespace: 'novel-a' });
  const second = await engine.run(workflow, { runId: 'run-b', cacheNamespace: 'novel-a' });
  const bypass = await engine.run(workflow, { runId: 'run-c', cacheNamespace: 'novel-a', bypassCache: true });

  assert.equal(calls, 2, '第二次应命中缓存，第三次 bypass 才重算');
  assert.equal(first.cacheHits, 0);
  assert.equal(second.cacheHits, 1);
  assert.equal(second.records[0]?.reuse, 'cache');
  assert.equal(bypass.cacheHits, 0);
  assert.ok(
    events.some((e) => e.type === 'node.reuse' && e.source === 'cache' && e.nodeId === 'e'),
    '应发出缓存复用事件',
  );
  assert.equal(cache.stats().hits, 1);
});

test('内容缓存：project 作用域按命名空间隔离，global 作用域跨项目共享', async () => {
  calls = 0;
  const cache = new MemoryContentCache();
  const engine = new Engine({
    registry: createRegistry([
      {
        ...echo,
        spec: { ...echo.spec, cache: { scope: 'project', version: '1' } },
      },
    ]),
    host: new MockHost(),
    cache,
  });

  await engine.run(workflow, { runId: 'p-a', cacheNamespace: 'project-a' });
  const sameProject = await engine.run(workflow, { runId: 'p-b', cacheNamespace: 'project-a' });
  const otherProject = await engine.run(workflow, { runId: 'p-c', cacheNamespace: 'project-b' });

  assert.equal(calls, 2, '同项目复用，换项目必须重算');
  assert.equal(sameProject.cacheHits, 1);
  assert.equal(otherProject.cacheHits, 0);
});
