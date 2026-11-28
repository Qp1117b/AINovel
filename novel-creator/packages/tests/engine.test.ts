import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  Engine,
  MemoryCheckpointStore,
  createRegistry,
  type NodeImplementation,
  type PriceRule,
} from '../src/core/index.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry, implementations } from '../src/nodes/index.ts';
import { simpleStory } from '../src/templates/simple-story.ts';

const PRICES: PriceRule[] = [{ provider: 'mock', model: '*', inputPerMTok: 1, outputPerMTok: 2 }];
const ANSWER = '主角在雨夜捡到一封没有署名的信';

function makeEngine(host: MockHost, checkpoint?: MemoryCheckpointStore): Engine {
  return new Engine({
    registry: createDefaultRegistry(),
    host,
    prices: PRICES,
    ...(checkpoint ? { checkpoint } : {}),
  });
}

test('端到端：内置模板在 Mock 宿主上跑通，产物落盘且成本可见', async () => {
  const host = new MockHost({ inputAnswers: { '这一章想写什么？': ANSWER } });
  const summary = await makeEngine(host).run(simpleStory, { runId: 'e2e' });

  assert.equal(summary.status, 'completed');
  assert.deepEqual(summary.records.map((r) => r.nodeId), ['topic', 'prompt', 'draft', 'chapter']);
  assert.deepEqual(summary.records.map((r) => r.status), ['completed', 'completed', 'completed', 'completed']);

  // 连线真的把值传下去了（v2 在这里会抛 Prompt is required）
  assert.match(String(summary.outputs.prompt?.['text']), /雨夜/);
  assert.match(String(summary.outputs.draft?.['text']), /模拟正文/);

  assert.equal(host.chapters.length, 1);
  assert.equal(host.chapters[0]?.title, '第一章');
  assert.ok((host.chapters[0]?.content ?? '').includes(ANSWER.slice(0, 6)), '章节正文应包含用户输入的主题');

  assert.ok(summary.usage.inputTokens > 0);
  assert.ok(summary.usage.outputTokens > 0);
  assert.equal(summary.usage.unknownModels.length, 0);
  assert.ok((summary.usage.cost ?? 0) > 0, '配置了价格就必须算得出成本');
});

test('确定性：同一输入两次运行产出相同正文', async () => {
  const run = async (): Promise<string> => {
    const host = new MockHost({ inputAnswers: { '这一章想写什么？': ANSWER } });
    await makeEngine(host).run(simpleStory, { runId: 'same' });
    return host.chapters[0]?.content ?? '';
  };

  assert.equal(await run(), await run());
});

test('断点续跑：失败后复用已完成节点，不重复花 token', async () => {
  const store = new MemoryCheckpointStore();
  const runId = 'resume-1';
  const failingHost = new MockHost({ fail: { times: 999, message: '模拟模型故障' } });

  const first = await makeEngine(failingHost, store).run(simpleStory, { runId });
  assert.equal(first.status, 'failed');
  assert.equal(first.records.find((r) => r.nodeId === 'draft')?.status, 'failed');

  const host2 = new MockHost({ inputAnswers: { '这一章想写什么？': ANSWER } });
  const second = await makeEngine(host2, store).run(simpleStory, { runId, resume: true });

  assert.equal(second.status, 'completed');
  assert.equal(second.records.find((r) => r.nodeId === 'topic')?.status, 'reused');
  assert.equal(second.records.find((r) => r.nodeId === 'prompt')?.status, 'reused');
  assert.equal(second.records.find((r) => r.nodeId === 'draft')?.status, 'completed');
  assert.equal(host2.calls, 1, '只应调用一次文本模型');
  assert.equal(host2.chapters.length, 1);
});

test('重试：宿主首次失败后自动重试并成功', async () => {
  const host = new MockHost({ fail: { times: 1, message: '瞬时故障' } });
  const summary = await makeEngine(host).run(simpleStory, { runId: 'retry' });

  assert.equal(summary.status, 'completed');
  assert.equal(summary.records.find((r) => r.nodeId === 'draft')?.attempts, 2);
  assert.equal(host.calls, 2);
});

test('超时：节点超过时限按 timeout 失败，并记录尝试次数', async () => {
  const host = new MockHost({ latencyMs: 300 });
  const summary = await makeEngine(host).run(simpleStory, {
    runId: 'timeout',
    nodeTimeoutMs: 60,
    retry: { attempts: 2, baseDelayMs: 20, maxDelayMs: 20 },
  });

  assert.equal(summary.status, 'failed');
  assert.equal(summary.error?.kind, 'timeout');
  assert.equal(summary.records.find((r) => r.nodeId === 'draft')?.attempts, 2);
});

test('取消：运行中 abort 后状态为 cancelled', async () => {
  const host = new MockHost({ latencyMs: 250 });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 40);

  const summary = await makeEngine(host).run(simpleStory, { runId: 'cancel', signal: controller.signal });
  assert.equal(summary.status, 'cancelled');
  assert.equal(summary.error?.kind, 'cancelled');
});

test('预算：超出上限即暂停并报 budget，而不是静默烧钱', async () => {
  const host = new MockHost();
  const engine = new Engine({
    registry: createDefaultRegistry(),
    host,
    prices: [{ provider: 'mock', model: '*', inputPerMTok: 1000, outputPerMTok: 2000 }],
    budget: { limit: 0.001, warnRatio: 0.8 },
  });

  const summary = await engine.run(simpleStory, { runId: 'budget' });
  assert.equal(summary.status, 'failed');
  assert.equal(summary.error?.kind, 'budget');
  assert.equal(host.chapters.length, 0, '超预算后不应继续落盘');
});

test('输出端口写错立刻失败（端口只能来自 NodeSpec）', async () => {
  const bad: NodeImplementation = {
    spec: {
      type: 'test.bad_out',
      category: 'utility',
      name: '错误端口节点',
      description: '故意写错输出端口',
      inputs: [],
      outputs: [{ id: 'text', name: '文本', type: 'string' }],
      params: [],
    },
    async compute(_node, ctx) {
      ctx.output('value', 'x');
    },
  };

  const engine = new Engine({ registry: createRegistry([...implementations, bad]), host: new MockHost() });
  const summary = await engine.run(
    {
      id: 'bad-out',
      name: '错误端口',
      version: '2.0',
      nodes: [{ id: 'bad', type: 'test.bad_out', params: {} }],
      connections: [],
    },
    { runId: 'bad-out' },
  );

  assert.equal(summary.status, 'failed');
  assert.equal(summary.error?.kind, 'validation');
  assert.match(summary.error?.message ?? '', /没有输出端口/);
});

test('同一毫秒连跑两次也生成不同 runId（辅助运行不覆盖运行记录）', async () => {
  const host = new MockHost({ inputAnswers: { '这一章想写什么？': ANSWER } });
  const engine = new Engine({
    registry: createDefaultRegistry(),
    host,
    prices: PRICES,
    now: () => 1000,
  });

  const first = await engine.run(simpleStory);
  const second = await engine.run(simpleStory);

  assert.notEqual(first.runId, second.runId);
  assert.match(first.runId, /^run-rs-/);
  assert.match(second.runId, /^run-rs-/);
});

test('指纹：只对 varDeps 声明过的变量敏感，噪声变量变化仍可续跑', async () => {
  let calls = 0;
  const node: NodeImplementation = {
    spec: {
      type: 'test.var_echo',
      category: 'utility',
      name: '变量节点',
      description: '读取 used 变量',
      inputs: [],
      outputs: [{ id: 'text', name: '值', type: 'string', required: true }],
      params: [],
      varDeps: ['used'],
      implVersion: '1',
    },
    async compute(_node, ctx) {
      calls += 1;
      ctx.output('text', `${ctx.var<string>('used') ?? ''}-${calls}`);
    },
  };
  const store = new MemoryCheckpointStore();
  const engine = new Engine({
    registry: createRegistry([node]),
    host: new MockHost(),
    checkpoint: store,
  });
  const workflow = {
    id: 'var-fingerprint',
    name: '变量指纹',
    version: '2.0' as const,
    nodes: [{ id: 'v', type: 'test.var_echo', params: {} }],
    connections: [],
  };

  const first = await engine.run(workflow, { runId: 'vf', vars: { used: 'A', noise: 'x' } });
  const noiseChanged = await engine.run(workflow, {
    runId: 'vf',
    resume: true,
    vars: { used: 'A', noise: 'y' },
  });
  const usedChanged = await engine.run(workflow, {
    runId: 'vf',
    resume: true,
    vars: { used: 'B', noise: 'y' },
  });

  assert.equal(first.status, 'completed');
  assert.equal(noiseChanged.records[0]?.reuse, 'checkpoint', '噪声变量不应让节点失效');
  assert.equal(noiseChanged.checkpointHits, 1);
  assert.equal(usedChanged.records[0]?.status, 'completed');
  assert.equal(calls, 2);
  assert.equal(String(usedChanged.outputs.v?.['text']), 'B-2');
});
