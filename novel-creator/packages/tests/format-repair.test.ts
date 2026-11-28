import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Engine, createRegistry, evaluateFormatGate } from '../src/core/index.ts';
import { auditChapterFormats } from '../src/core/format-audit.ts';
import { buildFormatRepairPlan } from '../src/core/format-repair.ts';
import { defaultStory } from '../src/core/story.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import repairPlanNode from '../src/nodes/quality/repair-plan.ts';
import type { NodeImplementation } from '../src/core/registry.ts';
import type { Workflow } from '../src/core/types.ts';

test('补齐计划：结构先串行，内容并行，最后复检', () => {
  const story = defaultStory('', '空章');
  const audits = auditChapterFormats(story, [], undefined);
  const gate = evaluateFormatGate(audits, { formats: ['text'] });
  const plan = buildFormatRepairPlan(audits.text, gate.items[0]!);

  assert.equal(plan.passed, false);
  assert.equal(plan.stages[0]?.id, 'structure');
  assert.equal(plan.stages.at(-1)?.id, 'review');
  assert.equal(plan.stages.find((stage) => stage.id === 'structure')?.mode, 'serial');
  assert.equal(plan.stages.find((stage) => stage.id === 'content')?.mode, 'parallel');
  assert.ok(plan.stages.every((stage) => stage.tasks.length > 0));
  assert.ok(plan.criticalPath.includes('text:review'));
  assert.ok(plan.tasks.filter((task) => task.stage === 'content').every((task) => task.parallel));
  assert.ok(plan.tasks.filter((task) => task.stage === 'review').every((task) => !task.parallel));
  assert.match(plan.summary, /先修结构/);
  assert.match(plan.summary, /复跑门禁/);
});

test('补齐计划节点：按目标形态输出任务数与路径摘要', async () => {
  const storySource: NodeImplementation = {
    spec: {
      type: 'test.repair_story',
      category: 'io',
      name: '测试故事源',
      description: '输出固定故事图',
      inputs: [],
      outputs: [{ id: 'story', name: '故事图', type: 'object', required: true }],
      params: [{ id: 'story', name: '故事图', type: 'json', default: {} }],
    },
    async compute(node, ctx) {
      ctx.output('story', ctx.paramOrDefault<unknown>('story', {}));
    },
  };
  const workflow: Workflow = {
    id: 'repair-plan',
    name: '补齐计划',
    version: '2.0',
    nodes: [
      { id: 'src', type: 'test.repair_story', params: { story: defaultStory('', '空章') } },
      { id: 'plan', type: 'quality.repair_plan', params: { format: 'game' } },
    ],
    connections: [{ from: 'src:story', to: 'plan:story' }],
  };
  const engine = new Engine({ registry: createRegistry([storySource, repairPlanNode]), host: new MockHost() });
  const summary = await engine.run(workflow, { runId: 'repair-plan' });

  assert.equal(summary.status, 'completed');
  assert.equal(summary.outputs['plan']?.['passed'], false);
  assert.ok((summary.outputs['plan']?.['taskCount'] as number) > 0);
  assert.match(String(summary.outputs['plan']?.['summary']), /先修结构/);
});

test('默认节点库包含六形态补齐计划', () => {
  const registry = createDefaultRegistry();
  assert.equal(registry.spec('quality.repair_plan')?.name, '六形态补齐计划');
  assert.deepEqual(registry.spec('quality.repair_plan')?.outputs.map((item) => item.id), [
    'plan',
    'passed',
    'summary',
    'taskCount',
  ]);
});
