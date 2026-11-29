import { test } from 'node:test';
import assert from 'node:assert/strict';

import { defaultFormatProfile } from '../src/core/format-settings.ts';
import {
  TYPOGRAPHY_PRESETS,
  describeTypography,
  resolveTypography,
  typographyCss,
  typographyFindings,
  typographyScore,
} from '../src/core/typography.ts';

test('typography：默认网页规格来自形态参数', () => {
  const profile = defaultFormatProfile('text');
  const spec = resolveTypography(profile);
  assert.equal(spec.preset, 'web');
  assert.equal(spec.fontFamily, 'serif');
  assert.equal(spec.fontSizePx, 15);
  assert.equal(spec.measurePx, 760);
  assert.equal(spec.indentChars, 2);
  assert.equal(spec.align, 'justify');
  assert.equal(spec.charsPerLine, Math.round(760 / 15));
  assert.equal(spec.captionStyle, 'overlay');
  assert.ok(TYPOGRAPHY_PRESETS.includes(spec.preset));
});

test('typography：印刷预设改成图注在下、无段距与 18mm 页边距', () => {
  const profile = defaultFormatProfile('text');
  const spec = resolveTypography(profile, 'print');
  assert.equal(spec.preset, 'print');
  assert.equal(spec.captionStyle, 'below');
  assert.equal(spec.figureLayout, 'block');
  assert.equal(spec.paragraphGapEm, 0);
  assert.equal(spec.pageMarginMm, 18);
  assert.equal(spec.dropCap, false);

  const css = typographyCss(spec);
  assert.match(css, /--typo-indent:2em/);
  assert.match(css, /@page\{size:160mm 240mm;margin:18mm 14mm\}/);
});

test('typography：epub 预设把版心压到 38 字上限，首字下沉默认关闭', () => {
  const profile = defaultFormatProfile('text');
  profile.values['fontSize'] = 16;
  const spec = resolveTypography(profile, 'epub');
  assert.equal(spec.measurePx, 16 * 38);
  assert.equal(spec.charsPerLine, 38);
  assert.equal(spec.dropCap, false);
  assert.equal(spec.figureLayout, 'block');
  assert.match(describeTypography(spec), /上限 38 字/);
  const css = typographyCss(spec);
  assert.match(css, /--typo-size:16px/);
  assert.match(css, /--typo-measure:608px/);
  assert.match(css, /\.scene\.stacked\{display:block\}/);
  assert.doesNotMatch(css, /first-letter/);
});

test('typography：网页预设不压版心，保留用户设置的宽度', () => {
  const profile = defaultFormatProfile('text');
  profile.values['pageWidth'] = 880;
  const spec = resolveTypography(profile, 'web');
  assert.equal(spec.measurePx, 880);
  assert.equal(spec.charsPerLine, Math.round(880 / 15));
});

test('typography：首字下沉与压图图注由规格决定', () => {
  const profile = defaultFormatProfile('text');
  profile.values['dropCap'] = true;
  const css = typographyCss(resolveTypography(profile, 'web'));
  assert.match(css, /\.scene > p:first-of-type::first-letter\{/);
  assert.match(css, /\.figure figcaption\{position:absolute/);
});

test('typography：图版式跟随 figureLayout，并兼容旧的 layout=stacked', () => {
  const illustrated = defaultFormatProfile('illustrated');
  assert.equal(resolveTypography(illustrated).figureLayout, 'alternate');
  illustrated.values['figureLayout'] = 'full';
  assert.equal(resolveTypography(illustrated).figureLayout, 'full');

  const legacy = defaultFormatProfile('illustrated');
  legacy.values['layout'] = 'stacked';
  assert.equal(resolveTypography(legacy).figureLayout, 'block');
});

test('typography：行高、字号、版心、缩进各自触发对应 find 并扣分', () => {
  const profile = defaultFormatProfile('text');
  profile.values['lineHeight'] = 1.4;
  profile.values['fontSize'] = 12;
  profile.values['pageWidth'] = 900;
  profile.values['paragraphIndent'] = 0;
  const spec = resolveTypography(profile);
  const codes = typographyFindings(spec).map((item) => item.code);
  assert.ok(codes.includes('typo.tight-leading'));
  assert.ok(codes.includes('typo.small-type'));
  assert.ok(codes.includes('typo.wide-measure'));
  assert.ok(codes.includes('typo.no-indent'));
  assert.equal(typographyScore(spec), 100 - 3 * 18);

  const healthy = defaultFormatProfile('text');
  healthy.values['pageWidth'] = 620;
  healthy.values['fontSize'] = 16;
  healthy.values['lineHeight'] = 1.8;
  assert.equal(typographyScore(resolveTypography(healthy)), 100);
});

test('typography：一行描述包含预设、字体、字号与图注位置', () => {
  const spec = resolveTypography(defaultFormatProfile('illustrated'), 'epub');
  const text = describeTypography(spec);
  assert.match(text, /电子书/);
  assert.match(text, /宋体 15px/);
  assert.match(text, /图注在图下/);
  assert.match(text, /约 \d+ 字/);
});

