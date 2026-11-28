import assert from 'node:assert/strict';
import test from 'node:test';

import type { MediaAsset } from '../src/core/media.ts';
import type { StoryGraph } from '../src/core/story.ts';
import { buildGalgameStagePlan } from '../src/core/galgame-stage.ts';
import { buildGalgameTimeline, resolveTimelineIndex, timelineEntry } from '../src/core/galgame-timeline.ts';

function asset(id: string, kind: MediaAsset['kind'], role: string, prompt = ''): MediaAsset {
  return {
    id,
    kind,
    url: kind === 'audio' ? `https://cdn.test/${id}.mp3` : `https://cdn.test/${id}.png`,
    mime: kind === 'audio' ? 'audio/mpeg' : 'image/png',
    provider: 'test',
    model: 'test',
    role: role as Exclude<MediaAsset['role'], undefined>,
    prompt,
    createdAt: 1764000000000,
  };
}

const graph: StoryGraph = {
  version: '1.0',
  entry: 's1',
  edges: [],
  scenes: [
    {
      id: 's1',
      title: '墓碑前',
      content: [
        '[等待:300]',
        '[音效:door]',
        '苏婉婉：你终于来了。',
        '[bg]',
        '[立绘:2]',
        '风把纸钱吹得沙沙响。',
        '[cg]',
        '[等待:200]',
        '[闪白]',
        '林风：别出声。',
        '[隐藏立绘]',
        '[音效:missing]',
        '门后没有风。',
      ].join('\n'),
      media: [
        asset('bg1', 'image', 'background', '午夜墓园'),
        asset('cg1', 'image', 'cg', '墓园回眸'),
        asset('st1', 'image', 'standing', '苏婉婉'),
        asset('st2', 'image', 'standing', '林风'),
        asset('bgm1', 'audio', 'bgm'),
        asset('voice1', 'audio', 'voice'),
        asset('se-door', 'audio', 'sfx', 'door'),
      ],
    },
  ],
};

test('Galgame 时间轴：指令折叠成逐句舞台状态', () => {
  const plan = buildGalgameStagePlan(graph);
  const timeline = buildGalgameTimeline(plan.scenes[0]!);
  assert.equal(timeline.sceneId, 's1');
  assert.equal(timeline.entries.length, 4);

  const first = timeline.entries[0]!;
  assert.equal(first.speaker, '苏婉婉');
  assert.equal(first.text, '你终于来了。');
  assert.equal(first.background, true);
  assert.equal(first.cg, false);
  assert.deepEqual(first.figures, [1, 2]);
  assert.equal(first.voice, true);
  assert.equal(first.bgm, true);
  assert.equal(first.waitMs, 300);
  assert.deepEqual(first.sfx.map((item) => item.id), ['se-door']);
});

test('Galgame 时间轴：bg/cg/立绘/隐藏立绘与瞬时闪白按句生效', () => {
  const plan = buildGalgameStagePlan(graph);
  const timeline = buildGalgameTimeline(plan.scenes[0]!);
  const second = timeline.entries[1]!;
  assert.equal(second.background, true);
  assert.equal(second.cg, false);
  assert.deepEqual(second.figures, [2]);
  assert.equal(second.flash, false);
  assert.equal(second.waitMs, 0);

  const third = timeline.entries[2]!;
  assert.equal(third.background, true);
  assert.equal(third.cg, true);
  assert.deepEqual(third.figures, [2]);
  assert.equal(third.flash, true);
  assert.equal(third.waitMs, 200);
  assert.equal(third.sfx.length, 0);

  const fourth = timeline.entries[3]!;
  assert.deepEqual(fourth.figures, []);
  assert.equal(fourth.flash, false);
  assert.ok(timeline.warnings.some((warning) => warning.includes('missing')));
});

test('Galgame 时间轴：空台词场景与越界游标安全回退', () => {
  const plan = buildGalgameStagePlan(graph);
  const timeline = buildGalgameTimeline({
    ...plan.scenes[0]!,
    beats: [],
    lines: [],
  });
  assert.equal(timeline.entries.length, 0);
  assert.equal(resolveTimelineIndex(timeline, 9), 0);
  assert.equal(timelineEntry(timeline, 3), null);

  const full = buildGalgameTimeline(plan.scenes[0]!);
  assert.equal(resolveTimelineIndex(full, -4), 0);
  assert.equal(resolveTimelineIndex(full, 99), 3);
  assert.equal(timelineEntry(full, 1)?.text, '风把纸钱吹得沙沙响。');
});
