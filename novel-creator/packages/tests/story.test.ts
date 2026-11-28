import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  defaultStory,
  ensureStory,
  evaluateCondition,
  linearizeStory,
  mainlineSceneIds,
  normalizeFormats,
  validateStory,
  StoryPlayer,
} from '../src/core/index.ts';
import type { StoryGraph } from '../src/core/story.ts';

const branching: StoryGraph = {
  version: '1.0',
  entry: 's1',
  variables: [
    { id: 'affinity', name: '好感', type: 'number', initial: 0 },
    { id: 'hasKey', name: '钥匙', type: 'boolean', initial: false },
  ],
  scenes: [
    { id: 's1', title: '墓碑前', content: '雨夜，墓碑在移动。' },
    { id: 's2', title: '帮助', content: '她伸手拉住了他。' },
    { id: 's3', title: '离开', content: '他独自走进雨里。' },
    { id: 's4', title: '地下', content: '门开了。' },
  ],
  edges: [
    { id: 'e1', from: 's1', to: 's2', kind: 'choice', label: '帮她', effects: [{ variable: 'affinity', op: 'add', value: 1 }] },
    { id: 'e2', from: 's1', to: 's3', kind: 'choice', label: '离开' },
    {
      id: 'e3',
      from: 's2',
      to: 's4',
      kind: 'choice',
      label: '一起下去',
      condition: 'affinity >= 1 && !hasKey',
    },
  ],
};

test('defaultStory：旧章节包成单场景，可线性导出', () => {
  const graph = defaultStory('正文', '第一章');
  assert.equal(graph.entry, 'scene_1');
  assert.equal(graph.scenes.length, 1);
  assert.equal(graph.scenes[0]?.content, '正文');
  assert.equal(linearizeStory(graph), '## 第一章\n\n正文');
  assert.equal(ensureStory(graph, '正文').scenes[0]?.title, '第一章');
});

test('validateStory：入口、断边、重复 id、不可达场景', () => {
  const valid = validateStory(branching).filter((issue) => issue.severity === 'error');
  assert.equal(valid.length, 0);
  assert.deepEqual(
    validateStory(branching).filter((issue) => issue.severity === 'warn').map((issue) => issue.sceneId),
    [],
  );

  const broken: StoryGraph = {
    version: '1.0',
    entry: 's1',
    scenes: [
      { id: 's1', title: '一', content: '' },
      { id: 's2', title: '二', content: '' },
      { id: 's2', title: '重复', content: '' },
      { id: 's3', title: '孤岛', content: '' },
    ],
    edges: [
      { id: 'e1', from: 's1', to: 'nope', kind: 'choice', label: '去' },
      { id: 'e1', from: 's1', to: 's2', kind: 'choice', label: '' },
    ],
  };
  const issues = validateStory(broken);
  assert.ok(issues.some((issue) => issue.message.includes('场景 id 重复')));
  assert.ok(issues.some((issue) => issue.message.includes('终点不存在')));
  assert.ok(issues.some((issue) => issue.message.includes('缺少文案')));
  assert.ok(issues.some((issue) => issue.message.includes('不可达') && issue.sceneId === 's3'));

  const missingEntry = validateStory({ ...broken, entry: 'missing' });
  assert.ok(missingEntry.some((issue) => issue.message.includes('入口场景不存在')));
});

test('StoryPlayer：条件解锁、效果执行、回退与存档恢复', () => {
  const player = new StoryPlayer(branching);
  const start = player.choices();
  assert.equal(start.length, 2);
  assert.equal(start.every((choice) => choice.enabled), true);

  const helped = player.choose('e1');
  assert.equal(helped.sceneId, 's2');
  assert.equal(helped.variables['affinity'], 1);
  assert.equal(player.choices()[0]?.enabled, true);

  const back = player.back();
  assert.equal(back?.sceneId, 's1');
  assert.equal(player.getState().variables['affinity'], 1);

  player.choose('e1');
  const deeper = player.choose('e3');
  assert.equal(deeper.sceneId, 's4');
  assert.equal(deeper.history.length, 2);

  const snapshot = player.getState();
  const restored = new StoryPlayer(branching);
  restored.restore(snapshot);
  assert.deepEqual(restored.getState(), snapshot);
});

test('条件表达式：比较、布尔、取反与或运算', () => {
  assert.equal(evaluateCondition('', {}), true);
  assert.equal(evaluateCondition('affinity >= 2', { affinity: 3 }), true);
  assert.equal(evaluateCondition('affinity >= 2', { affinity: '3' }), false);
  assert.equal(evaluateCondition('hasKey', { hasKey: false }), false);
  assert.equal(evaluateCondition('!hasKey', { hasKey: false }), true);
  assert.equal(evaluateCondition('affinity > 0 && !hasKey', { affinity: 1, hasKey: false }), true);
  assert.equal(evaluateCondition('affinity > 0 && !hasKey', { affinity: 1, hasKey: true }), false);
  assert.equal(evaluateCondition('hasKey || affinity > 3', { affinity: 1, hasKey: true }), true);
  assert.equal(evaluateCondition('hasKey || affinity > 3', { affinity: 4, hasKey: false }), true);
  assert.equal(evaluateCondition('hasKey || affinity > 3', { affinity: 1, hasKey: false }), false);
});

test('主线线性化：只沿一条路线走，不把分支拼在一起', () => {
  assert.deepEqual(mainlineSceneIds(branching), ['s1', 's2', 's4']);
  const text = linearizeStory(branching);
  assert.ok(text.includes('墓碑前'));
  assert.ok(text.includes('她伸手拉住了他'));
  assert.ok(text.includes('门开了'));
  assert.ok(!text.includes('他独自走进雨里'));
});

test('normalizeFormats：六种形态多选，空值回退文本', () => {
  assert.deepEqual(normalizeFormats(['galgame', 'video', 'galgame']), ['galgame', 'video']);
  assert.deepEqual(normalizeFormats([]), ['text']);
  assert.deepEqual(normalizeFormats('unknown'), ['text']);
});
