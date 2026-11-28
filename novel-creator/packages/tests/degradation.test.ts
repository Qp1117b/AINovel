import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  Engine,
  EngineError,
  createRegistry,
  type EngineEvent,
  type NodeImplementation,
  type NodeSpec,
} from '../src/core/index.ts';
import { MockHost } from '../src/host/mock.ts';

function failNode(options: {
  kind?: 'host' | 'validation';
  failure?: NodeSpec['failure'];
  /** 成功执行并记账，用于验证预算硬停不会被 fallback 吞掉 */
  succeed?: boolean;
}): NodeImplementation {
  return {
    spec: {
      type: 'test.fail',
      category: 'utility',
      name: '故障源',
      description: '按配置抛错或成功记账',
      inputs: [],
      outputs: [
        { id: 'text', name: '文本', type: 'string', required: true },
        { id: 'count', name: '计数', type: 'number' },
      ],
      params: [],
      ...(options.failure ? { failure: options.failure } : {}),
    },
    async compute(_node, ctx) {
      if (options.succeed) {
        ctx.addUsage({ inputTokens: 10, outputTokens: 0, provider: 'mock', model: 'priced' });
        ctx.output('text', '（正常文本）');
        return;
      }
      throw new EngineError(options.kind ?? 'host', `故意失败：${options.kind ?? 'host'}`, ctx.nodeId);
    },
  };
}

const sinkNode: NodeImplementation = {
  spec: {
    type: 'test.sink',
    category: 'io',
    name: '收集',
    description: '把上游文本写出来',
    inputs: [{ id: 'text', name: '文本', type: 'string', required: true }],
    outputs: [{ id: 'echo', name: '回显', type: 'string', required: true }],
    params: [],
  },
  async compute(_node, ctx) {
    ctx.output('echo', ctx.input<string>('text'));
  },
};

interface WorkflowShape {
  id: string;
  name: string;
  version: '2.0';
  nodes: Array<{ id: string; type: string; params: Record<string, unknown> }>;
  connections: Array<{ from: string; to: string }>;
}

function chain(id: string): WorkflowShape {
  return {
    id,
    name: id,
    version: '2.0',
    nodes: [
      { id: 'src', type: 'test.fail', params: {} },
      { id: 'sink', type: 'test.sink', params: {} },
    ],
    connections: [{ from: 'src:text', to: 'sink:text' }],
  };
}

test('降级：宿主失败写入 fallback 输出，下游继续，运行标记 partial', async () => {
  const events: EngineEvent[] = [];
  const engine = new Engine({
    registry: createRegistry([
      failNode({ failure: { mode: 'fallback', outputs: { text: '（降级文本）' } } }),
      sinkNode,
    ]),
    host: new MockHost({ latencyMs: 0 }),
    onEvent: (e) => events.push(e),
  });

  const summary = await engine.run(chain('degrade-host'), { runId: 'degrade-host', retry: { attempts: 1 } });

  assert.equal(summary.status, 'partial');
  assert.deepEqual(summary.degradedNodes, ['src']);
  assert.equal(summary.outputs.sink?.['echo'], '（降级文本）');
  assert.equal(summary.records.find((r) => r.nodeId === 'src')?.status, 'degraded');
  assert.equal(summary.records.find((r) => r.nodeId === 'sink')?.status, 'completed');
  assert.ok(events.some((e) => e.type === 'node.degraded' && e.nodeId === 'src'));
  assert.ok(events.some((e) => e.type === 'run.finish' && e.status === 'partial'));
  assert.ok(!events.some((e) => e.type === 'node.error'));
});

test('降级：validation 不在默认白名单，仍按失败处理', async () => {
  const engine = new Engine({
    registry: createRegistry([
      failNode({ kind: 'validation', failure: { mode: 'fallback', outputs: { text: '（不该出现）' } } }),
      sinkNode,
    ]),
    host: new MockHost({ latencyMs: 0 }),
  });

  const summary = await engine.run(chain('degrade-validation'), {
    runId: 'degrade-validation',
    retry: { attempts: 1 },
  });

  assert.equal(summary.status, 'failed');
  assert.equal(summary.error?.kind, 'validation');
  assert.equal(summary.degradedNodes.length, 0);
  assert.equal(summary.records.find((r) => r.nodeId === 'src')?.status, 'failed');
  assert.ok(!summary.outputs.sink);
});

test('降级：显式白名单也不能放开校验错误', async () => {
  const engine = new Engine({
    registry: createRegistry([
      failNode({
        kind: 'validation',
        failure: { mode: 'fallback', on: ['validation'], outputs: { text: '（不该出现）' } },
      }),
      sinkNode,
    ]),
    host: new MockHost({ latencyMs: 0 }),
  });

  const summary = await engine.run(chain('degrade-explicit'), {
    runId: 'degrade-explicit',
    retry: { attempts: 1 },
  });

  assert.equal(summary.status, 'failed');
  assert.equal(summary.error?.kind, 'validation');
});

test('降级：预算超限不能被 fallback 吞掉', async () => {
  const engine = new Engine({
    registry: createRegistry([
      failNode({
        succeed: true,
        failure: { mode: 'fallback', on: ['budget'], outputs: { text: '（不该出现）' } },
      }),
    ]),
    host: new MockHost({ latencyMs: 0 }),
    prices: [{ provider: 'mock', model: 'priced', inputPerMTok: 1_000_000, outputPerMTok: 0 }],
    budget: { limit: 0.1, warnRatio: 0.8 },
  });

  const summary = await engine.run(
    {
      id: 'degrade-budget',
      name: '预算硬停',
      version: '2.0',
      nodes: [{ id: 'src', type: 'test.fail', params: {} }],
      connections: [],
    },
    { runId: 'degrade-budget', retry: { attempts: 1 } },
  );

  assert.equal(summary.status, 'failed');
  assert.equal(summary.error?.kind, 'budget');
  assert.equal(summary.degradedNodes.length, 0);
});

test('降级：静态校验拒绝不存在的 fallback 输出端口和空输出', () => {
  const badPort = new Engine({
    registry: createRegistry([failNode({ failure: { mode: 'fallback', outputs: { ghost: 'x' } } })]),
    host: new MockHost(),
  });
  const issues = badPort.validate({
    id: 'static',
    name: '静态',
    version: '2.0',
    nodes: [{ id: 'src', type: 'test.fail', params: {} }],
    connections: [],
  });
  assert.ok(issues.some((i) => i.code === 'NODE_FALLBACK_INVALID' && i.portId === 'ghost'));

  const empty = new Engine({
    registry: createRegistry([failNode({ failure: { mode: 'fallback' } })]),
    host: new MockHost(),
  });
  const emptyIssues = empty.validate({
    id: 'static-empty',
    name: '静态空',
    version: '2.0',
    nodes: [{ id: 'src', type: 'test.fail', params: {} }],
    connections: [],
  });
  assert.ok(emptyIssues.some((i) => i.code === 'NODE_FALLBACK_INVALID' && i.portId === undefined));
});
