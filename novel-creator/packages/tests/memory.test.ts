import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MEMORY_SCHEMA,
  buildMemoryBlock,
  foldStateEvents,
  localDigest,
  memorySections,
  renderDigests,
  renderSnapshot,
} from '../src/core/memory.ts';
import type { StateEvent } from '../src/core/memory.ts';

function event(patch: Partial<StateEvent> & { chapter: number; kind: StateEvent['kind']; key: string; value: string }): StateEvent {
  return { ...patch };
}

test('记忆：同键后写覆盖前写，保留最后变动的章号', () => {
  const snapshot = foldStateEvents([
    event({ chapter: 1, kind: 'fact', key: '林风', value: '守墓人' }),
    event({ chapter: 3, kind: 'fact', key: '林风', value: '守墓人，左手有旧伤' }),
    event({ chapter: 2, kind: 'relation', key: '林风↔苏婉婉', value: '互相试探' }),
  ]);

  assert.equal(snapshot.schema, MEMORY_SCHEMA);
  assert.equal(snapshot.chapter, 3);
  assert.equal(snapshot.events, 3);
  const lin = snapshot.entries.find((entry) => entry.key === '林风');
  assert.equal(lin?.value, '守墓人，左手有旧伤');
  assert.equal(lin?.chapter, 3);
});

test('记忆：折叠到指定章可复现当时状态', () => {
  const events: StateEvent[] = [
    event({ chapter: 1, kind: 'flag', key: '玉佩', value: '在林风手里' }),
    event({ chapter: 5, kind: 'flag', key: '玉佩', value: '碎裂' }),
  ];
  assert.equal(foldStateEvents(events, { uptoChapter: 2 }).entries[0]?.value, '在林风手里');
  assert.equal(foldStateEvents(events).entries[0]?.value, '碎裂');
});

test('记忆：previous 与现存值不一致时记冲突，仍接受新值', () => {
  const snapshot = foldStateEvents([
    event({ chapter: 1, kind: 'fact', key: '林风', value: '守墓人' }),
    event({ chapter: 2, kind: 'fact', key: '林风', value: '守墓人，左手有旧伤', previous: '守墓人' }),
    event({ chapter: 3, kind: 'fact', key: '林风', value: '守墓人', previous: '路人' }),
  ]);
  assert.equal(snapshot.conflicts.length, 1);
  const conflict = snapshot.conflicts[0];
  assert.ok(conflict);
  assert.equal(conflict.chapter, 3);
  assert.equal(conflict.expected, '路人');
  assert.equal(conflict.actual, '守墓人，左手有旧伤');
  assert.equal(snapshot.entries[0]?.value, '守墓人');
});

test('记忆：伏笔单独成列，closed 回收后消失', () => {
  const open = foldStateEvents([
    event({ chapter: 2, kind: 'thread', key: '玉佩', value: '来历不明' }),
    event({ chapter: 4, kind: 'thread', key: '钟声', value: '每晚三次' }),
  ]);
  assert.deepEqual(open.threads.map((thread) => thread.key).sort(), ['玉佩', '钟声']);
  assert.equal(open.entries.length, 0);

  const closed = foldStateEvents([
    event({ chapter: 2, kind: 'thread', key: '玉佩', value: '来历不明' }),
    event({ chapter: 6, kind: 'thread', key: '玉佩', value: '已回收', closed: true }),
  ]);
  assert.deepEqual(closed.threads, []);
  assert.equal(closed.closedThreads, 1);
});

test('记忆：渲染带类型标签与章号，空快照返回空串', () => {
  const snapshot = foldStateEvents([
    event({ chapter: 7, kind: 'relation', key: '林风↔苏婉婉', value: '敌对' }),
    event({ chapter: 8, kind: 'thread', key: '渡口', value: '有人在等' }),
  ]);
  const text = renderSnapshot(snapshot);
  assert.match(text, /【当前状态】/);
  assert.match(text, /关系·林风↔苏婉婉：敌对（第 7 章）/);
  assert.match(text, /【未闭合伏笔】/);
  assert.match(text, /渡口：有人在等（第 8 章埋下）/);
  assert.equal(renderSnapshot(foldStateEvents([])), '');
});

test('记忆：超量条目有省略提示', () => {
  const events: StateEvent[] = [];
  for (let index = 0; index < 5; index += 1) {
    events.push(event({ chapter: 1, kind: 'fact', key: `人物${index}`, value: '事实' }));
  }
  const text = renderSnapshot(foldStateEvents(events), { maxEntries: 2 });
  assert.match(text, /另有 3 条未列入/);
});

test('前情：按章号升序、只取最近 N 章', () => {
  const text = renderDigests(
    [
      { index: 5, title: '墓碑试炼', summary: '林风拿到玉佩。' },
      { index: 3, summary: '苏婉婉失踪。' },
      { index: 4, title: '渡口', summary: '夜航船靠岸。' },
    ],
    { recent: 2 },
  );
  assert.match(text, /【前情】/);
  assert.ok(text.indexOf('第 4 章') < text.indexOf('第 5 章'));
  assert.doesNotMatch(text, /第 3 章/);
});

test('摘要兜底：断在句末，不硬切半句', () => {
  const content = '林风推开墓碑，雾从门缝里涌出来。他听见钟声，第三次。';
  const digest = localDigest(content, 20);
  assert.ok(digest.endsWith('。'));
  assert.ok(digest.length <= 21);
  assert.equal(localDigest('   ', 20), '');
});

test('记忆块：正史 / 状态 / 前情三段按优先级拼装', () => {
  const snapshot = foldStateEvents([event({ chapter: 2, kind: 'flag', key: '雾', value: '渐浓' })]);
  const sections = memorySections(
    { canon: '岛只有一座。', snapshot, digests: [{ index: 2, summary: '雾起。' }] },
    { maxEntries: 10 },
  );
  assert.deepEqual(sections.map((section) => section.id), ['canon', 'state', 'digest']);
  assert.deepEqual(sections.map((section) => section.priority), [16, 20, 24]);

  const block = buildMemoryBlock({ canon: '岛只有一座。', snapshot });
  assert.ok(block.indexOf('岛只有一座。') < block.indexOf('【当前状态】'));
});
