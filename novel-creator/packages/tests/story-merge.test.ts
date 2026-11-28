import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Engine, createRegistry } from '../src/core/index.ts';
import { mergeStoryDraft } from '../src/core/story-merge.ts';
import { storyFromText } from '../src/core/story-from-text.ts';
import type { StoryGraph } from '../src/core/story.ts';
import type { Workflow } from '../src/core/types.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';

function baseStory(): StoryGraph {
  return {
    version: '1.0',
    entry: 'scene_1',
    scenes: [
      { id: 'scene_1', title: '石阶', content: '她站在最后一排墓碑前。' },
      { id: 'scene_2', title: '墓园', content: '雾从石阶下漫上来。' },
    ],
    edges: [{ id: 'e1', from: 'scene_1', to: 'scene_2', kind: 'auto' }],
  };
}

test('样片合并 append：只追加场景与边，原章节结构不动', () => {
  const draft = storyFromText('## 墓碑\n墓碑上刻着陌生的名字。\n\n## 回声\n地下传来敲击声。', {
    title: '补齐稿',
  });
  const result = mergeStoryDraft(baseStory(), draft, { mode: 'append' });

  assert.equal(result.report.addedScenes, 2);
  assert.equal(result.report.updatedScenes, 0);
  assert.equal(result.story.scenes.length, 4);
  assert.equal(result.story.entry, 'scene_1');
  assert.deepEqual(result.story.scenes[0], baseStory().scenes[0]);
  assert.equal(result.story.edges.length, 3);
  assert.ok(result.story.edges.some((edge) => edge.from === 'scene_2' && edge.to === 'merge_s1'));
  assert.ok(result.story.edges.some((edge) => edge.from === 'merge_s1' && edge.to === 'merge_s2'));
  assert.equal(result.report.valid, true);
  assert.match(result.report.summary, /2 → 4 场景/);
});

test('样片合并 upsert：同名替换正文与素材，未匹配追加', () => {
  const draft: StoryGraph = {
    version: '1.0',
    entry: 's1',
    scenes: [
      {
        id: 's1',
        title: '石阶',
        content: '她站在最后一排墓碑前，裙摆被雾打湿。',
        media: [
          {
            id: 'img_1',
            kind: 'image',
            url: 'https://example.com/a.png',
            mime: 'image/png',
            provider: 'test',
            model: 'test',
            role: 'illustration',
            createdAt: 1,
          },
        ],
      },
      { id: 's2', title: '钟声', content: '子时的钟声从岛心传来。' },
    ],
    edges: [
      { id: 'e1', from: 's1', to: 's2', kind: 'auto' },
      { id: 'e2', from: 's2', to: 's1', kind: 'auto' },
    ],
  };
  const result = mergeStoryDraft(baseStory(), draft, { mode: 'upsert' });

  assert.equal(result.report.matchedScenes, 1);
  assert.equal(result.report.updatedScenes, 1);
  assert.equal(result.report.addedScenes, 1);
  assert.equal(result.report.skippedDraftEdges, 1);
  assert.equal(result.report.addedEdges, 1);
  assert.match(result.story.scenes[0]!.content, /裙摆被雾打湿/);
  assert.equal(result.story.scenes[0]!.media?.[0]?.id, 'img_1');
  assert.ok(result.story.scenes.some((scene) => scene.title === '钟声'));
  assert.equal(result.story.entry, 'scene_1');
});

test('样片合并：id 冲突自动避让，非法样片拒绝', () => {
  const draft = storyFromText('## 石阶\n重复标题也会追加。', { title: '样片', idPrefix: 'scene_' });
  const result = mergeStoryDraft(baseStory(), draft, { mode: 'append' });
  const ids = result.story.scenes.map((scene) => scene.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes('merge_scene_1'));

  const broken: StoryGraph = {
    version: '1.0',
    entry: 'ghost',
    scenes: [{ id: 's1', title: '空', content: '空' }],
    edges: [],
  };
  assert.throws(() => mergeStoryDraft(baseStory(), broken, { mode: 'append' }), /原章节没有场景|样片/);
});

test('story.merge 节点：输出合并图、报告与摘要', async () => {
  const base = baseStory();
  const draft = storyFromText('## 墓碑\n墓碑上刻着陌生的名字。', { title: '补齐稿' });
  const workflow: Workflow = {
    id: 'merge-node',
    name: '合并样片',
    version: '2.0',
    nodes: [
      { id: 'base', type: 'util.constant_json', params: { value: base } },
      { id: 'draft', type: 'util.constant_json', params: { value: draft } },
      { id: 'merge', type: 'story.merge', params: { mode: 'append', prefix: 'm' } },
    ],
    connections: [
      { from: 'base:value', to: 'merge:base' },
      { from: 'draft:value', to: 'merge:draft' },
    ],
  };
  const engine = new Engine({ registry: createDefaultRegistry(), host: new MockHost() });
  const summary = await engine.run(workflow, { runId: 'merge-node' });

  assert.equal(summary.status, 'completed');
  const story = summary.outputs['merge']?.['story'] as StoryGraph;
  assert.equal(story.scenes.length, 3);
  assert.match(String(summary.outputs['merge']?.['summary']), /新增 1 场景/);
});
