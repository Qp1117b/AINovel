import assert from 'node:assert/strict';
import test from 'node:test';

import type { MediaAsset } from '../src/core/media.ts';
import type { StoryGraph } from '../src/core/story.ts';
import type { DirectedShot } from '../src/core/video-directing.ts';
import { buildVideoAudioPlan, cleanNarration } from '../src/core/video-audio.ts';

function asset(id: string, kind: MediaAsset['kind'], role: string, url = `https://cdn.test/${id}`): MediaAsset {
  return {
    id,
    kind,
    url,
    mime: kind === 'audio' ? 'audio/mpeg' : 'image/png',
    provider: 'test',
    model: 'test',
    role: role as Exclude<MediaAsset['role'], undefined>,
    createdAt: 1764000000000,
  };
}

function shot(index: number, sceneId: string, text: string, duration: number): DirectedShot {
  return {
    id: `shot_${index + 1}`,
    index,
    sceneId,
    title: `场景 ${index + 1}`,
    text,
    duration,
    size: 'medium',
    move: 'static',
    transition: 'cut',
  };
}

const graph: StoryGraph = {
  version: '1.0',
  entry: 's1',
  edges: [{ id: 'e1', from: 's1', to: 's2', kind: 'auto' }],
  scenes: [
    {
      id: 's1',
      title: '墓碑前',
      content: '苏婉婉：你终于来了。\n[bg]\n[等待:900]\n风把纸钱吹得沙沙响。',
      media: [asset('bgm1', 'audio', 'bgm'), asset('v1', 'audio', 'voice'), asset('se1', 'audio', 'sfx')],
    },
    {
      id: 's2',
      title: '门后',
      content: '[cg]\n门后没有风，只有一盏灯。',
      media: [asset('v2', 'audio', 'voiceover'), asset('se2', 'audio', 'sfx'), asset('se3', 'audio', 'sfx')],
    },
  ],
};

test('视频音频：旁白剥离独占指令，时间轴与逐镜一致', () => {
  const plan = buildVideoAudioPlan(graph, [
    shot(0, 's1', graph.scenes[0]!.content, 5),
    shot(1, 's2', graph.scenes[1]!.content, 7),
  ]);
  assert.equal(plan.schema, 'novel-creator/video-audio@1');
  assert.equal(plan.duration, 12);
  assert.equal(plan.cues[0]!.start, 0);
  assert.equal(plan.cues[0]!.end, 5);
  assert.equal(plan.cues[1]!.start, 5);
  assert.equal(plan.cues[0]!.narration, '苏婉婉：你终于来了。\n风把纸钱吹得沙沙响。');
  assert.equal(plan.cues[0]!.voice?.id, 'v1');
  assert.equal(plan.cues[0]!.sfx.length, 1);
  assert.equal(plan.cues[1]!.voice?.id, 'v2');
  assert.equal(plan.cues[1]!.sfx.length, 2);
  assert.equal(plan.tracks.voice, 2);
  assert.equal(plan.tracks.sfx, 3);
});

test('视频音频：场景无 BGM 时回退章级 BGM，全空时明确告警', () => {
  const chapterBgm = asset('chapter-bgm', 'audio', 'bgm');
  const plan = buildVideoAudioPlan(
    graph,
    [shot(0, 's1', '一句旁白。', 4), shot(1, 's2', '第二句。', 6)],
    [chapterBgm],
  );
  assert.equal(plan.cues[0]!.bgm?.id, 'bgm1');
  assert.equal(plan.cues[1]!.bgm?.id, 'chapter-bgm');
  assert.equal(plan.tracks.bgm, 2);

  const empty = buildVideoAudioPlan(
    { version: '1.0', entry: 's1', edges: [], scenes: [{ id: 's1', title: '空场', content: '没有音频。' }] },
    [shot(0, 's1', '没有音频。', 3)],
  );
  assert.equal(empty.cues[0]!.bgm, null);
  assert.ok(empty.warnings.some((warning) => warning.includes('没有原声')));
  assert.ok(empty.warnings.some((warning) => warning.includes('没有 BGM')));
});

test('视频音频：空镜头与纯指令正文不产生伪旁白', () => {
  assert.equal(cleanNarration('[bg]\n[等待:600]\n\n'), '');
  assert.equal(cleanNarration('[bg] 今夜有风。'), '[bg] 今夜有风。');
  const plan = buildVideoAudioPlan(graph, [shot(0, 's1', '[bg]\n[等待:600]', 3)]);
  assert.equal(plan.cues[0]!.narration, '');
  assert.equal(plan.tracks.narrationChars, 0);
});
