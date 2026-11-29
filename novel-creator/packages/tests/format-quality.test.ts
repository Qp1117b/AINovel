import assert from 'node:assert/strict';
import test from 'node:test';

import { auditChapterFormats } from '../src/core/format-audit.ts';
import { analyzeFormatQuality, qualitySummary } from '../src/core/format-quality.ts';
import type { MediaAsset } from '../src/core/media.ts';
import type { StoryGraph } from '../src/core/story.ts';

const at = 1_700_000_000_000;

const image = (id: string, role: NonNullable<MediaAsset['role']>, prompt = '镜头描述'): MediaAsset => ({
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

const paragraph = '子时将近，墓园里的风忽然停了。苏婉婉把半枚铜镜攥在掌心，镜面映出墓道尽头的一点冷光。';

const richStory: StoryGraph = {
  version: '1.0',
  entry: 's1',
  scenes: [
    {
      id: 's1',
      title: '墓碑前',
      content: `${paragraph}${paragraph}`,
      layout: 'image-full',
      media: [image('bg1', 'background'), image('st1', 'standing')],
    },
    {
      id: 's2',
      title: '地下敲击',
      content: `“你听见了吗？”林风按住左臂的旧伤。${paragraph}`,
      layout: 'split',
      media: [image('bg2', 'background'), image('cg1', 'cg'), audio('v1', 'voice')],
    },
    {
      id: 's3',
      title: '门后',
      content: `“门后没有路。”苏婉婉轻声说。${paragraph}`,
      media: [image('bg3', 'background'), image('st3', 'standing'), audio('bgm1', 'bgm')],
    },
  ],
  edges: [
    { id: 'e1', from: 's1', to: 's2', kind: 'choice', label: '跟下去', condition: 'fear < 3' },
    { id: 'e2', from: 's2', to: 's3', kind: 'auto', effects: [{ variable: 'fear', op: 'add', value: 1 }] },
  ],
  variables: [{ id: 'fear', name: '恐惧', type: 'number', initial: 0 }],
};

test('内容质量：六形态都给出维度分与等级，分数落在 0–100', () => {
  const reports = analyzeFormatQuality(richStory, [audio('bgm0', 'bgm')]);
  assert.deepEqual(Object.keys(reports).sort(), ['galgame', 'game', 'illustrated', 'interactive', 'text', 'video']);
  for (const report of Object.values(reports)) {
    assert.ok(report.dimensions.length >= 4, `${report.format} 维度太少`);
    assert.ok(report.score >= 0 && report.score <= 100, `${report.format} 分数越界：${report.score}`);
    assert.ok(['A', 'B', 'C', 'D'].includes(report.grade));
    for (const dimension of report.dimensions) {
      assert.ok(dimension.score >= 0 && dimension.score <= 100, `${report.format}/${dimension.id} 越界`);
      assert.ok(dimension.detail.length > 0);
    }
  }
  assert.match(qualitySummary(reports.text), /^\d+ 分 · [ABCD]/);
});

test('内容质量：有图形态看插图覆盖与版式提示', () => {
  const reports = analyzeFormatQuality(richStory);
  const figures = reports.illustrated.dimensions.find((item) => item.id === 'figures');
  const layout = reports.illustrated.dimensions.find((item) => item.id === 'layout');
  assert.ok((figures?.score ?? 0) > 0);
  assert.equal(layout?.detail, '2/3 场景指定版式');

  const bare = analyzeFormatQuality({
    ...richStory,
    scenes: richStory.scenes.map((scene) => ({ id: scene.id, title: scene.title, content: scene.content })),
  });
  assert.ok(bare.illustrated.findings.some((item) => item.code === 'illustrated.no-figure' && item.severity === 'error'));
  assert.ok(bare.illustrated.findings.some((item) => item.code === 'illustrated.no-layout'));
});

test('内容质量：互动形态检出选择过载与不可达场景', () => {
  const overload: StoryGraph = {
    ...richStory,
    edges: [
      {...richStory.edges[0]!},
      { id: 'x1', from: 's1', to: 's2', kind: 'choice', label: 'A' },
      { id: 'x2', from: 's1', to: 's3', kind: 'choice', label: 'B' },
      { id: 'x3', from: 's1', to: 's3', kind: 'choice', label: 'C' },
      { id: 'x4', from: 's1', to: 's2', kind: 'choice', label: 'D' },
      { id: 'x5', from: 's1', to: 's3', kind: 'choice', label: 'E' },
      { id: 'x6', from: 's1', to: 's2', kind: 'choice', label: 'F' },
    ],
  };
  const reports = analyzeFormatQuality(overload);
  const finding = reports.interactive.findings.find((item) => item.code === 'interactive.overload');
  assert.ok(finding);
  assert.match(finding.message, /最多 7 个选项/);

  const orphan: StoryGraph = {
    ...richStory,
    scenes: [...richStory.scenes, { id: 's9', title: '孤岛', content: '没有人走得到这里。' }],
  };
  const lonely = analyzeFormatQuality(orphan);
  assert.ok(lonely.interactive.findings.some((item) => item.code === 'interactive.unreachable'));
  assert.ok((lonely.interactive.dimensions.find((item) => item.id === 'reachability')?.score ?? 100) < 100);
});

test('内容质量：声明未使用的变量会被点名', () => {
  const graph: StoryGraph = {
    ...richStory,
    variables: [
      { id: 'fear', name: '恐惧', type: 'number', initial: 0 },
      { id: 'trust', name: '信任', type: 'number', initial: 0 },
    ],
    edges: richStory.edges,
  };
  const reports = analyzeFormatQuality(graph);
  const variables = reports.interactive.dimensions.find((item) => item.id === 'variables');
  assert.equal(variables?.detail, '1/2 个变量被使用');
  assert.ok(reports.interactive.findings.some((item) => item.code === 'interactive.unused-vars' && item.hint === 'trust'));
  assert.ok(reports.game.findings.some((item) => item.code === 'game.unused-vars'));
});

test('内容质量：视频形态按语速与镜头负载报警', () => {
  const dense: StoryGraph = {
    version: '1.0',
    entry: 's1',
    scenes: [{ id: 's1', title: '长镜', content: '雾'.repeat(220) }],
    edges: [],
  };
  const reports = analyzeFormatQuality(dense);
  assert.ok(reports.video.findings.some((item) => item.code === 'video.fast' && item.severity === 'error'));
  assert.equal(reports.video.dimensions.find((item) => item.id === 'pace')?.score, 0);
  assert.ok(reports.video.findings.some((item) => item.code === 'video.overload'));
});

test('内容质量：空故事给出未成型等级与明确报错', () => {
  const empty: StoryGraph = { version: '1.0', entry: 's1', scenes: [], edges: [] };
  const reports = analyzeFormatQuality(empty);
  assert.ok(reports.text.findings.some((item) => item.code === 'text.empty' && item.severity === 'error'));
  assert.ok(reports.interactive.findings.some((item) => item.code === 'interactive.no-choice' && item.severity === 'error'));
  assert.ok(reports.text.score < 60);
  assert.ok(['C', 'D'].includes(reports.text.grade));
});

test('内容质量：审美审校把质量分当作一条检查项', () => {
  const audited = auditChapterFormats(richStory, []);
  for (const format of ['text', 'illustrated', 'interactive', 'galgame', 'video', 'game'] as const) {
    const check = audited[format].checks.find((item) => item.id === 'quality');
    assert.ok(check, `${format} 缺 quality 检查`);
    assert.match(check.detail, /\d+ 分 [ABCD]/);
    assert.ok(['pass', 'warn', 'fail'].includes(check.status));
  }
});
