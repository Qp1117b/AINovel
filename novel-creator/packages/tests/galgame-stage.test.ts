import assert from 'node:assert/strict';
import test from 'node:test';

import { buildGalgameStagePlan, parseGalgameBeats, parseGalgameLines } from '../src/core/galgame-stage.ts';
import type { MediaAsset } from '../src/core/media.ts';
import type { StoryGraph } from '../src/core/story.ts';

const at = 1000;
const image = (id: string, role: NonNullable<MediaAsset['role']>, prompt: string): MediaAsset => ({
  id,
  kind: 'image',
  url: `https://example.test/${id}.png`,
  mime: 'image/png',
  provider: 'test',
  model: 'test',
  prompt,
  role,
  createdAt: at,
});
const audio = (id: string, role: NonNullable<MediaAsset['role']>): MediaAsset => ({
  id,
  kind: 'audio',
  url: `https://example.test/${id}.mp3`,
  mime: 'audio/mpeg',
  provider: 'test',
  model: 'test',
  role,
  createdAt: at,
});

const graph: StoryGraph = {
  version: '1.0',
  entry: 's1',
  scenes: [
    {
      id: 's1',
      title: '墓碑前',
      content: '苏婉婉：「你终于来了。」\n她提灯站在最后一排墓碑前。',
      media: [
        image('bg1', 'background', '午夜墓园'),
        image('cg1', 'cg', '苏婉婉回眸 CG'),
        image('st1', 'standing', '苏婉婉立绘'),
      ],
    },
    {
      id: 's2',
      title: '地下敲击',
      content: '林风：听见了吗？\n墓碑下传来第二声敲击。',
      media: [image('bg2', 'illustration', '石阶'), image('st2', 'standing', '林风立绘')],
    },
  ],
  edges: [{ id: 'e1', from: 's1', to: 's2', kind: 'auto' }],
};

test('galgame 台词：角色前缀解析、去外层引号、旁白保留', () => {
  const lines = parseGalgameLines('苏婉婉：「你终于来了。」\n她提灯站在墓碑前。\nhttps://example.test/a.png');
  assert.deepEqual(lines[0], { speaker: '苏婉婉', text: '你终于来了。', narrative: false });
  assert.deepEqual(lines[1], { speaker: '旁白', text: '她提灯站在墓碑前。', narrative: true });
  assert.deepEqual(lines[2], { speaker: '旁白', text: 'https://example.test/a.png', narrative: true });
});

test('galgame 演出：指令与台词保持原序，未知指令保留为旁白并告警', () => {
  const parsed = parseGalgameBeats(
    '[bg]\n苏婉婉：「你终于来了。」\n[cg]\n[立绘:1,2]\n[等待:9000]\n[闪白]\n[未知指令]',
  );
  assert.deepEqual(parsed.beats.map((beat) => beat.kind), [
    'directive',
    'line',
    'directive',
    'directive',
    'directive',
    'directive',
    'line',
  ]);
  assert.equal(parsed.beats[0]?.directive?.type, 'background');
  assert.equal(parsed.beats[2]?.directive?.type, 'cg');
  assert.deepEqual(parsed.beats[3]?.directive?.figures, [1, 2]);
  assert.equal(parsed.beats[4]?.directive?.ms, 5000);
  assert.equal(parsed.beats[5]?.directive?.type, 'flash');
  assert.equal(parsed.beats[6]?.line?.narrative, true);
  assert.equal(parsed.beats[6]?.line?.text, '[未知指令]');
  assert.deepEqual(parsed.warnings, ['未知演出指令 [未知指令]，按旁白处理']);
});

test('galgame 舞台：CG 独立于背景，场景级 CG 进入鉴赏', () => {
  const plan = buildGalgameStagePlan(graph, [audio('voice1', 'voice')]);
  const first = plan.scenes[0]!;
  assert.equal(first.background?.id, 'bg1');
  assert.equal(first.cg?.id, 'cg1');
  assert.deepEqual(first.figures.map((asset) => asset.id), ['st1']);
  assert.equal(first.voice?.id, 'voice1');
  assert.equal(first.lines[0]?.speaker, '苏婉婉');
  const second = plan.scenes[1]!;
  assert.equal(second.background?.id, 'bg2');
  assert.equal(second.cg, undefined);
  assert.deepEqual(plan.cgGallery.map((entry) => [entry.sceneId, entry.asset.id, entry.caption]), [
    ['s1', 'cg1', '苏婉婉回眸 CG'],
  ]);
  assert.deepEqual(plan.endings.map((ending) => [ending.sceneId, ending.title, ending.label]), [
    ['s2', '地下敲击', '结局 1'],
  ]);
});
