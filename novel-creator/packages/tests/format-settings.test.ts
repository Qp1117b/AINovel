import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  QUALITY_LABELS,
  applyQualityPreset,
  buildGameManifest,
  buildStoryboard,
  defaultFormatProfile,
  defaultFormatProfiles,
  describeProfile,
  formatQualityTarget,
  normalizeFormatProfiles,
  profileBool,
  profileNumber,
  profileText,
} from '../src/core/index.ts';
import type { StoryGraph } from '../src/core/story.ts';

const graph: StoryGraph = {
  version: '1.0',
  entry: 's1',
  scenes: [
    { id: 's1', title: '一', content: '短' },
    { id: 's2', title: '二', content: '长'.repeat(100) },
  ],
  edges: [{ id: 'e1', from: 's1', to: 's2', kind: 'choice', label: '继续' }],
};

test('format profiles：六种形态都有独立默认规格', () => {
  const profiles = defaultFormatProfiles();
  assert.equal(profiles.text.width, 1600);
  assert.equal(profiles.galgame.width, 1920);
  assert.equal(profiles.game.height, 1440);
  assert.equal(profiles.video.quality, 'standard');
  assert.equal(profileNumber(profiles.text, 'fontSize', 0), 15);
  assert.equal(profileText(profiles.text, 'fontFamily', ''), 'serif');
  assert.equal(profileBool(profiles.galgame, 'showStanding', false), true);
  assert.ok(describeProfile(profiles.game).includes('×'));
  assert.equal(profiles.game.gate.minScore, 80);
  assert.deepEqual(profiles.game.gate.allowedStatuses, ['ready']);
  assert.equal(QUALITY_LABELS.ultra, '极致');
});

test('format profiles：默认对象互不共享，不会串改', () => {
  const a = defaultFormatProfiles();
  const b = defaultFormatProfiles();
  a.text.values['fontSize'] = 20;
  a.text.detail = 10;
  a.text.gate.allowedStatuses.push('partial');
  assert.equal(b.text.values['fontSize'], 15);
  assert.equal(b.text.detail, 60);
  assert.deepEqual(b.text.gate.allowedStatuses, ['ready']);
});

test('format profiles：非法值被夹取、未知选项回退默认', () => {  const normalized = normalizeFormatProfiles({
    text: {
      quality: 'ultra',
      detail: 200,
      width: 99999,
      height: 1,
      gate: { minScore: 101, allowedStatuses: ['partial', 'bogus'] },
      values: { fontSize: 99, lineHeight: 1, fontFamily: 'comic', align: 'center' },
    },
    video: { gate: { minScore: 40, allowedStatuses: [] }, values: { fps: '60', secondsPerShot: 100, burnSubtitles: false } },
  });
  assert.equal(normalized.text.quality, 'ultra');
  assert.equal(normalized.text.detail, 100);
  assert.equal(normalized.text.width, 7680);
  assert.equal(normalized.text.height, 240);
  assert.equal(normalized.text.gate.minScore, 100);
  assert.deepEqual(normalized.text.gate.allowedStatuses, ['partial']);
  assert.equal(normalized.text.values['fontSize'], 24);
  assert.equal(normalized.text.values['lineHeight'], 1.4);
  assert.equal(normalized.text.values['fontFamily'], 'serif');
  assert.equal(normalized.text.values['align'], 'justify');
  assert.equal(normalized.video.values['fps'], '60');
  assert.equal(normalized.video.values['secondsPerShot'], 20);
  assert.equal(normalized.video.values['burnSubtitles'], false);
  assert.equal(normalized.video.gate.minScore, 40);
  assert.deepEqual(normalized.video.gate.allowedStatuses, ['ready']);

  const fallback = normalizeFormatProfiles(null);
  assert.equal(fallback.text.width, 1600);
  assert.equal(fallback.galgame.values['textSpeed'], 28);
});

test('format profiles：画质档位给出一套可解释的初始属性', () => {
  const video = applyQualityPreset('video', defaultFormatProfile('video'), 'ultra');
  assert.equal(video.quality, 'ultra');
  assert.equal(video.width, 3840);
  assert.equal(video.height, 2160);
  assert.equal(video.detail, 100);
  assert.equal(video.values['fps'], '60');
  assert.equal(video.values['secondsPerShot'], 5);
  assert.equal(video.values['subtitleSize'], 22);
  assert.equal(video.values['subtitleMaxChars'], 36);
  assert.equal(video.values['burnSubtitles'], true);
  assert.equal(video.values['codec'], 'auto');
  assert.equal(video.values['hdr10'], true);
  assert.equal(defaultFormatProfile('video').values['hdr10'], false);
  assert.equal(video.gate.minScore, 92);

  const text = applyQualityPreset('text', defaultFormatProfile('text'), 'draft');
  assert.equal(text.width, 1200);
  assert.equal(text.values['fontSize'], 13);
  assert.equal(text.values['lineHeight'], 1.8);
  assert.equal(text.gate.minScore, 60);
});

test('format profiles：质量目标随档位变严，而不是只换一个标签', () => {
  const draft = formatQualityTarget('video', 'draft');
  const ultra = formatQualityTarget('video', 'ultra');
  assert.ok(draft.bodyChars < ultra.bodyChars);
  assert.ok(draft.mediaCoverage < ultra.mediaCoverage);
  assert.ok(draft.shots < ultra.shots);
  assert.ok(draft.detail < ultra.detail);
  assert.equal(ultra.width, 3840);
});

test('视频分镜与游戏 manifest 使用形态规格', () => {
  const shots = buildStoryboard(graph, { secondsPerShot: 12 });
  assert.deepEqual(shots.map((shot) => shot.duration), [12, 12]);
  const clamped = buildStoryboard(graph, { secondsPerShot: 100 });
  assert.equal(clamped[0]?.duration, 60);

  const manifest = buildGameManifest(graph, '规格章', {
    quality: 'ultra',
    detail: 95,
    width: 3840,
    height: 2160,
    target: 'pc',
    interaction: 'explore',
    artStyle: 'cinematic',
    verticalSliceMinutes: 30,
  });
  assert.equal(manifest.settings.quality, 'ultra');
  assert.equal(manifest.settings.detail, 95);
  assert.equal(manifest.settings.width, 3840);
  assert.equal(manifest.settings.height, 2160);
  assert.equal(manifest.settings.verticalSliceMinutes, 30);
  assert.equal(manifest.settings.artStyle, 'cinematic');
  assert.equal(manifest.stats.scenes, 2);
});
