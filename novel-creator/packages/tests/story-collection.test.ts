import assert from 'node:assert/strict';
import test from 'node:test';

import {
  collectStoryEnding,
  normalizeEndingCollection,
  storyEndingCollectionKey,
} from '../src/core/story-collection.ts';

const known = ['ending_a', 'ending_b', 'ending_c'];

test('结局收集：只保留当前故事图存在的终局，并按终局顺序排列', () => {
  assert.deepEqual(normalizeEndingCollection({ endingIds: ['ending_c', 'ghost', 'ending_a', 'ending_a'] }, known), [
    'ending_a',
    'ending_c',
  ]);
  assert.deepEqual(normalizeEndingCollection(['ending_b', 7], known), ['ending_b']);
});

test('结局收集：坏数据与旧结构不会污染收集', () => {
  assert.deepEqual(normalizeEndingCollection(null, known), []);
  assert.deepEqual(normalizeEndingCollection({ endingIds: 'ending_a' }, known), []);
  assert.deepEqual(normalizeEndingCollection({ scenes: ['ending_a'] }, known), []);
});

test('结局收集：首次达成标 newly，重复达成不重复添加', () => {
  const first = collectStoryEnding({ endingIds: ['ending_a'] }, 'ending_b', known);
  assert.equal(first.newly, true);
  assert.deepEqual(first.collection.endingIds, ['ending_a', 'ending_b']);

  const again = collectStoryEnding(first.collection, 'ending_b', known);
  assert.equal(again.newly, false);
  assert.deepEqual(again.collection.endingIds, ['ending_a', 'ending_b']);
});

test('结局收集：未知终局不会写入', () => {
  const result = collectStoryEnding({ endingIds: ['ending_a'] }, 'ending_x', known);
  assert.equal(result.newly, false);
  assert.deepEqual(result.collection.endingIds, ['ending_a']);
});

test('结局收集键：按章隔离', () => {
  assert.equal(storyEndingCollectionKey(6), 'novel-studio.story-endings.v1.6');
});
