import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Engine, createRegistry, type EngineEvent, type NodeImplementation } from '../src/core/index.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import type { Connection, NodeInstance, Workflow } from '../src/core/index.ts';

function fanOut(branches: number): Workflow {
  const nodes: NodeInstance[] = [
    { id: 'u', type: 'io.user_input', params: { prompt: '写什么？' } },
    { id: 'tpl', type: 'util.template', params: { template: '围绕「{{topic}}」写一段。' } },
  ];
  const connections: Connection[] = [{ from: 'u:result', to: 'tpl:topic' }];

  for (let i = 0; i < branches; i++) {
    nodes.push({ id: `d${i}`, type: 'llm.generate', params: { model: 'mock-1' } });
    nodes.push({ id: `c${i}`, type: 'io.chapter', params: { index: i + 1, title: `第${i + 1}章` } });
    connections.push({ from: 'tpl:text', to: `d${i}:prompt` });
    connections.push({ from: `d${i}:text`, to: `c${i}:content` });
  }

  return { id: 'fanout', name: '并发扇出', version: '2.0', nodes, connections };
}

test('并发：4 个分支在 2 个槽位下真正并行，且不超过并发上限', async () => {
  const host = new MockHost({ latencyMs: 80 });
  const engine = new Engine({ registry: createDefaultRegistry(), host });

  const started = Date.now();
  const summary = await engine.run(fanOut(4), { runId: 'fanout', maxConcurrency: 2 });
  const elapsed = Date.now() - started;

  assert.equal(summary.status, 'completed');
  assert.equal(host.chapters.length, 4);
  assert.equal(host.peakInflight, 2, '并发槽位应被用满且不超限');
  assert.ok(elapsed >= 150, `两波 80ms 应至少 150ms，实际 ${elapsed}ms`);
  assert.ok(elapsed < 450, `不应退化成串行（4×80=320ms 以上），实际 ${elapsed}ms`);
});

test('流式：token 增量经事件总线下发，拼接等于终稿', async () => {
  const events: EngineEvent[] = [];
  const host = new MockHost({ streaming: true, chunkSize: 4 });
  const engine = new Engine({ registry: createDefaultRegistry(), host, onEvent: (e) => events.push(e) });

  const summary = await engine.run(fanOut(1), { runId: 'stream' });
  assert.equal(summary.status, 'completed');

  const tokens = events.filter((e) => e.type === 'token');
  assert.ok(tokens.length > 1, '应有多段增量');

  const joined = tokens.map((e) => (e.type === 'token' ? e.delta : '')).join('');
  assert.equal(joined, String(summary.outputs.d0?.['text']));

  const starts = events.filter((e) => e.type === 'node.start');
  assert.equal(starts.length, 4, 'u / tpl / d0 / c0 各一次');
});

interface JoinHarness {
  sinkStartedAt: number;
  sinkInputCount: number;
}

function joinHarness(join: { mode: 'any' | 'quorum'; count?: number }, delays: number[]): {
  workflow: Workflow;
  harness: JoinHarness;
  registry: ReturnType<typeof createRegistry>;
} {
  const harness: JoinHarness = { sinkStartedAt: 0, sinkInputCount: 0 };
  const slow: NodeImplementation = {
    spec: {
      type: 'test.delay',
      category: 'utility',
      name: '延迟分支',
      description: '按参数延迟后产出',
      inputs: [],
      outputs: [{ id: 'text', name: '值', type: 'string', required: true }],
      params: [{ id: 'ms', name: '毫秒', type: 'number', default: 0 }],
    },
    async compute(node, ctx) {
      await new Promise((resolve) => setTimeout(resolve, ctx.paramOrDefault<number>('ms', 0)));
      ctx.output('text', node.id);
    },
  };
  const sink: NodeImplementation = {
    spec: {
      type: 'test.join_sink',
      category: 'utility',
      name: '汇合节点',
      description: '只读已到达的多来源输入',
      inputs: [{ id: 'items', name: '分支结果', type: 'string', multiple: true }],
      outputs: [{ id: 'text', name: '计数', type: 'string', required: true }],
      params: [],
      join,
    },
    async compute(_node, ctx) {
      harness.sinkStartedAt = Date.now();
      const items = ctx.inputs<string>('items');
      harness.sinkInputCount = items.length;
      ctx.output('text', `${items.length}`);
    },
  };

  const nodes: NodeInstance[] = [];
  const connections: Connection[] = [];
  delays.forEach((ms, index) => {
    nodes.push({ id: `b${index}`, type: 'test.delay', params: { ms } });
    connections.push({ from: `b${index}:text`, to: 'sink:items' });
  });
  nodes.push({ id: 'sink', type: 'test.join_sink', params: {} });
  return {
    workflow: { id: 'join', name: '汇合', version: '2.0', nodes, connections },
    harness,
    registry: createRegistry([slow, sink]),
  };
}

test('汇合 any：第一个分支到达即释放下游，只读已到达来源', async () => {
  const { workflow, harness, registry } = joinHarness({ mode: 'any' }, [220, 25, 140]);
  const engine = new Engine({ registry, host: new MockHost() });
  const started = Date.now();
  const summary = await engine.run(workflow, { runId: 'join-any', maxConcurrency: 3 });

  assert.equal(summary.status, 'completed');
  assert.equal(harness.sinkInputCount, 1, 'any 汇合不应等全部来源');
  assert.ok(harness.sinkStartedAt - started < 180, `应在最慢分支前启动，实际 ${harness.sinkStartedAt - started}ms`);
  assert.equal(String(summary.outputs.sink?.['text']), '1');
});

test('汇合 quorum：够 N 个分支才释放，保留已到达来源', async () => {
  const { workflow, harness, registry } = joinHarness({ mode: 'quorum', count: 2 }, [70, 25, 130]);
  const engine = new Engine({ registry, host: new MockHost() });
  const started = Date.now();
  const summary = await engine.run(workflow, { runId: 'join-quorum', maxConcurrency: 3 });

  assert.equal(summary.status, 'completed');
  assert.equal(harness.sinkInputCount, 2);
  assert.ok(harness.sinkStartedAt - started < 125, `应在第三个分支前启动，实际 ${harness.sinkStartedAt - started}ms`);
  assert.equal(String(summary.outputs.sink?.['text']), '2');
});
