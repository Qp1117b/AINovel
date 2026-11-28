import { test } from 'node:test';
import assert from 'node:assert/strict';

import { analyzeProse, containsPlaceholder } from '../src/core/prose-quality.ts';

test('prose：句长、段落与引号对白都能被稳定统计', () => {
  const text = [
    '雾从石阶下漫上来，像一层没有重量的灰。她站在最后一排墓碑前，提灯照见半枚铜镜。',
    '“你终于来了。”她说。',
  ].join('\n');
  const metrics = analyzeProse(text);

  assert.equal(metrics.paragraphs, 2);
  assert.ok(metrics.sentences >= 3);
  assert.ok(metrics.chars > 40);
  assert.ok(metrics.dialogueRatio > 0.1, `对白占比应可识别，实际 ${metrics.dialogueRatio}`);
  assert.equal(metrics.placeholder, false);
  assert.equal(metrics.duplicateSentenceRatio, 0);
});

test('prose：完全重复的句子被计入重复率，而不是只看字数', () => {
  const metrics = analyzeProse('墓园里的风停了。'.repeat(4));
  assert.equal(metrics.sentences, 4);
  assert.ok(metrics.duplicateSentenceRatio > 0.7, `重复率应高于 70%，实际 ${metrics.duplicateSentenceRatio}`);
});

test('prose：占位文本单独识别，空正文不会误报', () => {
  assert.equal(containsPlaceholder('TODO: 补完这一段'), true);
  assert.equal(containsPlaceholder('这里待补一段雨夜追逐'), true);
  assert.equal(containsPlaceholder('她提着灯走进墓园。'), false);

  const empty = analyzeProse('');
  assert.equal(empty.chars, 0);
  assert.equal(empty.sentences, 0);
  assert.equal(empty.placeholder, false);
});
