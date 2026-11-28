import { test } from 'node:test';
import assert from 'node:assert/strict';

import { auditChapterFormats } from '../src/core/format-audit.ts';
import { defaultFormatProfiles } from '../src/core/format-settings.ts';
import { defaultStory, type StoryGraph } from '../src/core/story.ts';
import type { MediaAsset } from '../src/core/media.ts';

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
const story: StoryGraph = {
  version: '1.0',
  entry: 's1',
  scenes: [
    {
      id: 's1',
      title: '墓碑前',
      content: '子时将近，墓园里的风忽然停了。苏婉婉把半枚铜镜攥在掌心，镜面映出墓道尽头的一点冷光。'.repeat(3),
      media: [image('bg1', 'background', '午夜墓园，暴雨前的冷雾'), image('st1', 'standing', '苏婉婉，黑裙，提灯')],
    },
    {
      id: 's2',
      title: '地下敲击',
      content: '墓碑下传来第二声敲击，林风按住左臂的旧伤，听见泥土深处有东西在缓慢翻身。'.repeat(3),
      media: [image('bg2', 'background', '墓碑下的石阶'), image('st2', 'standing', '林风，风衣，左臂绷带')],
    },
    {
      id: 's3',
      title: '门后',
      content: '铜镜照向门缝，门后没有路，只有一片正在呼吸的黑暗。'.repeat(3),
      media: [image('bg3', 'background', '门后的深渊'), image('st3', 'standing', '苏婉婉，回头')],
    },
  ],
  edges: [
    { id: 'e1', from: 's1', to: 's2', kind: 'choice', label: '跟下去', condition: 'fear < 3' },
    { id: 'e2', from: 's2', to: 's3', kind: 'auto' },
  ],
  variables: [{ id: 'fear', name: '恐惧', type: 'number', initial: 0 }],
};

test('形态审校：完整故事图在文本/互动/Galgame 上有可发布分', () => {
  const audited = auditChapterFormats(story, [audio('bgm', 'bgm'), audio('v1', 'voice')]);
  assert.equal(audited.text.status, 'ready');
  assert.equal(audited.interactive.status, 'ready');
  assert.equal(audited.galgame.status, 'ready');
  assert.ok(audited.interactive.score >= 80);
  assert.ok(audited.text.checks.some((item) => item.id === 'body' && item.status === 'pass'));
});

test('形态审校：同一份内容在更高画质档位下要求更严', () => {
  const short: StoryGraph = {
    version: '1.0',
    entry: 's1',
    scenes: [{ id: 's1', title: '短章', content: '墓'.repeat(200) }],
    edges: [],
  };
  const draft = defaultFormatProfiles();
  draft.text.quality = 'draft';
  const ultra = defaultFormatProfiles();
  ultra.text.quality = 'ultra';

  const draftAudit = auditChapterFormats(short, [], draft);
  const ultraAudit = auditChapterFormats(short, [], ultra);

  assert.equal(draftAudit.text.target.bodyChars, 117);
  assert.equal(ultraAudit.text.target.bodyChars, 360);
  assert.equal(
    draftAudit.text.checks.find((item) => item.id === 'body')?.status,
    'pass',
  );
  assert.equal(
    ultraAudit.text.checks.find((item) => item.id === 'body')?.status,
    'warn',
  );
  assert.ok(ultraAudit.text.score < draftAudit.text.score);
});

test('形态审校：空章节明确报未成型，而不是给假高分', () => {
  const audited = auditChapterFormats(defaultStory('', '空章'));
  assert.equal(audited.text.status, 'empty');
  assert.equal(audited.interactive.status, 'empty');
  assert.ok(audited.text.checks.some((item) => item.id === 'body' && item.status === 'fail'));
  assert.ok(audited.interactive.checks.some((item) => item.id === 'choices' && item.status === 'fail'));
});

test('Galgame 审校：事件 CG 不再冒充背景覆盖', () => {
  const graph: StoryGraph = {
    version: '1.0',
    entry: 's1',
    scenes: [
      {
        id: 's1',
        title: 'CG 场景',
        content: '苏婉婉：「你终于来了。」'.repeat(8),
        media: [image('cg1', 'cg', '墓园回眸 CG')],
      },
    ],
    edges: [],
  };
  const audited = auditChapterFormats(graph, []);
  const background = audited.galgame.checks.find((item) => item.id === 'backgrounds');
  assert.equal(background?.status, 'fail');
  assert.match(background?.detail ?? '', /0\/1/);
});
