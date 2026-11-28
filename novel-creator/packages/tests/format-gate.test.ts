import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Engine, createRegistry, evaluateFormatGate, formatRepairPlan } from '../src/core/index.ts';
import { auditChapterFormats } from '../src/core/format-audit.ts';
import { defaultStory, type StoryGraph } from '../src/core/story.ts';
import type { MediaAsset } from '../src/core/media.ts';
import type { NodeImplementation } from '../src/core/registry.ts';
import type { Workflow } from '../src/core/types.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import formatGateNode from '../src/nodes/quality/format-gate.ts';

const at = 1_700_000_000_000;
const image = (id: string, role: NonNullable<MediaAsset['role']>, prompt: string): MediaAsset => ({
  id,
  kind: 'image',
  url: `https://example.test/${id}.png`,
  mime: 'image/png',
  provider: 'seedream',
  model: 'seedream-5',
  prompt,
  role,
  createdAt: at,
});
const audio = (id: string, role: NonNullable<MediaAsset['role']>): MediaAsset => ({
  id,
  kind: 'audio',
  url: `https://example.test/${id}.mp3`,
  mime: 'audio/mpeg',
  provider: 'minimax',
  model: 'speech-2.5',
  role,
  createdAt: at,
});

const strongStory: StoryGraph = {
  version: '1.0',
  entry: 's1',
  scenes: [
    {
      id: 's1',
      title: '墓碑前',
      content:
        '子时将近，墓园里的风忽然停了。苏婉婉把半枚铜镜攥在掌心，低声说：“别回头，石阶下面还有第二个人。”林风握紧提灯，听见雨滴落在伞骨上。',
      media: [
        image('bg1', 'background', '午夜墓园，冷雾'),
        image('st1', 'standing', '苏婉婉，白裙，提灯'),
        image('il1', 'illustration', '墓碑前的半枚铜镜，冷月光'),
      ],
    },
    {
      id: 's2',
      title: '地下敲击',
      content:
        '墓碑下传来第二声敲击。林风按住左臂旧伤，问：“你听见了吗？”苏婉婉没有答，只把提灯往前递了递。泥土深处有东西缓慢翻身。',
      media: [
        image('bg2', 'background', '墓碑下的石阶'),
        image('st2', 'standing', '林风，风衣，绷带'),
        image('il2', 'illustration', '墓碑下的第二声敲击'),
      ],
    },
    {
      id: 's3',
      title: '门后',
      content:
        '铜镜照向门缝，门后没有路，只有一片正在呼吸的黑暗。她说：“现在，你可以选择回头，或者走进去。”林风看见自己的影子先一步跨过了门槛。',
      media: [
        image('bg3', 'background', '门后的深渊'),
        image('st3', 'standing', '苏婉婉，回头'),
        image('il3', 'illustration', '门缝后正在呼吸的黑暗'),
      ],
    },
  ],
  edges: [
    { id: 'e1', from: 's1', to: 's2', kind: 'choice', label: '跟下去', condition: 'fear < 3' },
    { id: 'e2', from: 's2', to: 's3', kind: 'auto', effects: [{ variable: 'fear', op: 'add', value: 1 }] },
  ],
  variables: [{ id: 'fear', name: '恐惧', type: 'number', initial: 0 }],
};

test('质量门禁：六形态都达标的章节完整通过', () => {
  const report = evaluateFormatGate(auditChapterFormats(strongStory, [audio('bgm', 'bgm'), audio('v1', 'voice')]));
  assert.equal(report.passed, true, `未通过：${report.blocked.join(',')}`);
  assert.equal(report.blocked.length, 0);
  assert.ok(report.repairs.every((item) => item.status === 'warn'), '通过时只应留下可优化警告');
  assert.deepEqual(report.items.map((item) => item.format), ['text', 'illustrated', 'interactive', 'galgame', 'video', 'game']);
});

test('质量门禁：空章节被阻断，补齐计划按失败项优先排序', () => {
  const audits = auditChapterFormats(defaultStory('', '空章'));
  const report = evaluateFormatGate(audits, { formats: ['text', 'interactive', 'galgame'] });
  assert.equal(report.passed, false);
  assert.deepEqual(report.blocked, ['text', 'interactive', 'galgame']);
  assert.ok(report.repairs.length > 0);
  assert.equal(report.repairs[0]?.priority, 1);
  assert.ok(report.repairs.some((item) => item.repair.includes('补正文') || item.repair.includes('占位')));
});

test('质量门禁：提高最低分会把已就绪内容重新标成未通过', () => {
  const audits = auditChapterFormats(strongStory, [audio('bgm', 'bgm'), audio('v1', 'voice')]);
  const report = evaluateFormatGate(audits, { minScore: 100 });
  assert.equal(report.passed, false);
  assert.ok(report.blocked.length > 0);
  assert.ok(report.items.some((item) => item.reasons.some((reason) => reason.checkId === 'score')));
  assert.ok(report.repairs.every((item) => item.checkId !== 'score' && item.checkId !== 'status'));
});

test('质量门禁：逐形态 policy 覆盖全局阈值', () => {
  const audits = auditChapterFormats(strongStory, [audio('bgm', 'bgm'), audio('v1', 'voice')]);
  const report = evaluateFormatGate(audits, {
    formats: ['text', 'video'],
    minScore: 60,
    policies: {
      text: { minScore: 100, allowedStatuses: ['partial'] },
      video: { minScore: 70, allowedStatuses: ['ready'] },
    },
  });

  const text = report.items.find((item) => item.format === 'text');
  const video = report.items.find((item) => item.format === 'video');
  assert.equal(text?.minScore, 100);
  assert.equal(text?.passed, false);
  assert.equal(video?.minScore, 70);
  assert.equal(video?.passed, true);
  assert.deepEqual(report.blocked, ['text']);
});

test('质量门禁：补齐计划与门禁报告使用同一份排序', () => {
  const audits = auditChapterFormats(defaultStory('空章', '空章'));
  const report = evaluateFormatGate(audits, { formats: ['text', 'video'] });
  assert.deepEqual(formatRepairPlan(audits, { formats: ['text', 'video'] }), report.repairs);
});

const storySource: NodeImplementation = {
  spec: {
    type: 'test.story_source',
    category: 'utility',
    name: '故事源',
    description: '把测试故事图作为对象输出',
    inputs: [],
    outputs: [{ id: 'story', name: '故事图', type: 'object', required: true }],
    params: [{ id: 'story', name: '故事图', type: 'json', default: {} }],
  },
  async compute(node, ctx) {
    ctx.output('story', ctx.paramOrDefault<unknown>('story', {}));
  },
};

function gateWorkflow(mode: 'report' | 'enforce', extra: Record<string, unknown> = {}): Workflow {
  return {
    id: `gate-${mode}`,
    name: '质量门禁',
    version: '2.0',
    nodes: [
      { id: 'src', type: 'test.story_source', params: { story: defaultStory('', '空章') } },
      { id: 'gate', type: 'quality.format_gate', params: { formats: 'text', mode, ...extra } },
    ],
    connections: [{ from: 'src:story', to: 'gate:story' }],
  };
}

test('质量门禁节点：report 模式输出报告与补齐计划，不阻断运行', async () => {
  const engine = new Engine({
    registry: createRegistry([storySource, formatGateNode]),
    host: new MockHost(),
  });
  const summary = await engine.run(gateWorkflow('report'), { runId: 'gate-report' });

  assert.equal(summary.status, 'completed');
  assert.equal(summary.outputs['gate']?.['passed'], false);
  assert.ok(Array.isArray(summary.outputs['gate']?.['blocked']));
  assert.ok(Array.isArray(summary.outputs['gate']?.['repairs']));
});

test('质量门禁节点：params 策略源可以覆盖章级 profiles', async () => {
  const engine = new Engine({
    registry: createRegistry([storySource, formatGateNode]),
    host: new MockHost(),
  });
  const summary = await engine.run(
    gateWorkflow('report', { policySource: 'params', minScore: 0, allowedStatuses: 'ready,empty' }),
    { runId: 'gate-params' },
  );

  assert.equal(summary.status, 'completed');
  assert.equal(summary.outputs['gate']?.['passed'], true, '空章在 0 分门槛下应放行');
});

test('质量门禁节点：enforce 模式在未达标时抛 validation，阻断发布', async () => {
  const engine = new Engine({
    registry: createRegistry([storySource, formatGateNode]),
    host: new MockHost(),
  });
  const summary = await engine.run(gateWorkflow('enforce'), { runId: 'gate-enforce' });

  assert.equal(summary.status, 'failed');
  assert.equal(summary.error?.kind, 'validation');
  assert.ok(summary.error?.message.includes('质量门禁未通过'));
});

test('默认节点库包含六形态质量门禁', () => {
  const registry = createDefaultRegistry();
  assert.equal(registry.spec('quality.format_gate')?.name, '六形态质量门禁');
  assert.deepEqual(registry.spec('quality.format_gate')?.outputs.map((item) => item.id), [
    'passed',
    'report',
    'blocked',
    'repairs',
  ]);
});
