import assert from 'node:assert/strict';
import test from 'node:test';

import {
  STORY_SAVE_SLOT_COUNT,
  buildStorySaveRecord,
  normalizeStorySaveSlots,
  saveSnippet,
  storySaveSlotsKey,
} from '../src/core/story-save.ts';
import type { StoryPlayerState } from '../src/core/story-player.ts';

const state: StoryPlayerState = {
  sceneId: 's2',
  variables: { trust: 2 },
  visited: ['s1', 's2'],
  history: [{ sceneId: 's1', edgeId: 'e1' }],
};

test('存档摘要：去掉演出指令与引号，压空白并截到 64 字', () => {
  assert.equal(saveSnippet('[bg]\n「你终于来了。」\n[cg] 她提灯站在墓碑前。'), '你终于来了。 她提灯站在墓碑前。');
  const long = '字'.repeat(80);
  assert.equal(saveSnippet(long).length, 64);
});

test('存档记录：固定槽位、场景元信息与状态深拷贝', () => {
  const record = buildStorySaveRecord({
    slot: 2,
    savedAt: '2026-11-29T10:00:00.000Z',
    form: 'galgame',
    sceneId: 's2',
    sceneTitle: '石阶尽头',
    content: '林风：这条石阶，通向哪里？',
    line: 3,
    thumb: 'https://example.com/cg.png',
    state,
  });
  assert.equal(record.slot, 2);
  assert.equal(record.form, 'galgame');
  assert.equal(record.line, 3);
  assert.equal(record.sceneTitle, '石阶尽头');
  assert.equal(record.snippet, '林风：这条石阶，通向哪里？');
  assert.notEqual(record.state.variables, state.variables);
  assert.notEqual(record.state.history, state.history);
  assert.equal(record.state.variables.trust, 2);
});

test('存档归一：按 slot 放回、空位补 null、丢弃越界与坏记录', () => {
  const good = buildStorySaveRecord({
    slot: 3,
    savedAt: '2026-11-29T10:00:00.000Z',
    form: 'interactive',
    sceneId: 's2',
    sceneTitle: '石阶尽头',
    content: '正文',
    state,
  });
  const slots = normalizeStorySaveSlots([
    good,
    { ...good, slot: 9 },
    { ...good, slot: 1, state: { ...state, visited: 'bad' } },
    { ...good, slot: 4, line: -2 },
    null,
  ]);
  assert.equal(slots.length, STORY_SAVE_SLOT_COUNT);
  assert.equal(slots[0], null);
  assert.equal(slots[1], null);
  assert.equal(slots[2]?.sceneTitle, '石阶尽头');
  assert.equal(slots[3], null);
});

test('存档归一：非数组与旧版单存档不会污染槽位', () => {
  assert.deepEqual(normalizeStorySaveSlots(state), [null, null, null, null]);
  assert.deepEqual(normalizeStorySaveSlots(null, 2), [null, null]);
});

test('存档键：按章隔离', () => {
  assert.equal(storySaveSlotsKey(6), 'novel-studio.story-slots.v1.6');
});
