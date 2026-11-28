import assert from 'node:assert/strict';
import test from 'node:test';

import { buildGalgameLayout } from '../src/core/galgame-layout.ts';
import { defaultFormatProfiles } from '../src/core/format-settings.ts';

test('galgame 布局：单选项铺满整行，多选项收窄并保持弹性轨道', () => {
  const profile = defaultFormatProfiles().galgame;
  const single = buildGalgameLayout(profile, { chars: 40, lines: 2, choices: 1, figures: 1 });
  const many = buildGalgameLayout(profile, { chars: 40, lines: 2, choices: 5, figures: 2 });
  assert.equal(single.choiceMinPx, 999);
  assert.equal(many.choiceMinPx, 132);
  assert.ok(single.gapPx >= many.gapPx);
  assert.equal(single.cssVars['--gal-choice-min'], '999px');
});

test('galgame 布局：文本越密对话框越高、字号略收，画质越高字号越大', () => {
  const standard = defaultFormatProfiles();
  const short = buildGalgameLayout(standard.galgame, { chars: 60, lines: 3, choices: 2, figures: 1 });
  const long = buildGalgameLayout(standard.galgame, { chars: 620, lines: 18, choices: 2, figures: 1 });
  assert.equal(short.density, 'airy');
  assert.equal(long.density, 'dense');
  assert.ok(long.dialogueMaxHeightPct > short.dialogueMaxHeightPct);
  assert.ok(long.fontPx < short.fontPx);

  const ultra = defaultFormatProfiles();
  ultra.galgame.quality = 'ultra';
  const highLayout = buildGalgameLayout(ultra.galgame, { chars: 60, lines: 3, choices: 2, figures: 1 });
  assert.ok(highLayout.fontPx > short.fontPx);
});

test('galgame 布局：两个立绘会压一点字号，CSS 变量完整', () => {
  const profile = defaultFormatProfiles().galgame;
  const layout = buildGalgameLayout(profile, { chars: 200, lines: 6, choices: 2, figures: 2 });
  assert.ok(layout.fontPx <= 12);
  for (const key of [
    '--gal-inset',
    '--gal-pad',
    '--gal-font-size',
    '--gal-line-height',
    '--gal-dialogue-max',
    '--gal-choice-min',
    '--gal-gap',
    '--gal-figure-max',
  ]) {
    assert.ok(layout.cssVars[key], `缺少 ${key}`);
  }
});
