import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  isPublishedChapter,
  normalizeChapterState,
  transitionChapter,
} from '../src/core/index.ts';

test('章节状态机：draft → pending_review → approved', () => {
  const pending = transitionChapter('draft', 'submit');
  const approved = transitionChapter(pending, 'approve');
  assert.equal(pending, 'pending_review');
  assert.equal(approved, 'approved');
});

test('章节状态机：pending_review 可以拒绝，approved 可修订为 revised', () => {
  assert.equal(transitionChapter('pending_review', 'reject'), 'rejected');
  assert.equal(transitionChapter('approved', 'revise'), 'revised');
  assert.equal(transitionChapter('revised', 'revise'), 'revised');
  assert.throws(() => transitionChapter('approved', 'reject'), /非法章节状态迁移/);
  assert.throws(() => transitionChapter('rejected', 'approve'), /非法章节状态迁移/);
  assert.throws(() => transitionChapter('draft', 'revise'), /非法章节状态迁移/);
});

test('章节状态机：旧数据缺 status 按已发布处理', () => {
  assert.equal(normalizeChapterState(undefined), 'approved');
  assert.equal(isPublishedChapter(undefined), true);
  assert.equal(isPublishedChapter('revised'), true);
  assert.equal(isPublishedChapter('pending_review'), false);
});
