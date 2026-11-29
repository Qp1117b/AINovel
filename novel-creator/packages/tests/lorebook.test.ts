import assert from 'node:assert/strict';
import test from 'node:test';

import {
  LOREBOOK_SCHEMA,
  describeLorebook,
  emptyLoreState,
  evaluateLorebook,
  normalizeLoreEntries,
} from '../src/core/lorebook.ts';
import type { LoreEntry, LoreState } from '../src/core/lorebook.ts';

function entry(patch: Partial<LoreEntry> & { id: string; content: string }): LoreEntry {
  return { name: patch.id, keys: [], ...patch };
}

test('世界书：常量每轮必进，关键词命中才进，无关条目不进', () => {
  const entries: LoreEntry[] = [
    entry({ id: 'canon', content: '世界只有一座岛。', strategy: 'constant' }),
    entry({ id: 'grave', content: '墓碑谷常年大雾。', keys: ['墓碑谷'] }),
    entry({ id: 'other', content: '这里不该出现。', keys: ['天狼星'] }),
  ];
  const result = evaluateLorebook(entries, { messages: ['苏婉婉站在墓碑谷前。'], turn: 1 });

  assert.equal(result.schema, LOREBOOK_SCHEMA);
  assert.deepEqual(result.hits.map((hit) => hit.id), ['canon', 'grave']);
  assert.equal(result.hits[0]?.reason, 'constant');
  assert.equal(result.hits[1]?.reason, 'key');
  assert.deepEqual(result.hits[1]?.matched, ['墓碑谷']);
  assert.match(result.text, /【grave】/);
  assert.match(describeLorebook(result), /2\/3 命中/);
});

test('世界书：次级关键词按 and_all / not_any 判定', () => {
  const entries: LoreEntry[] = [
    entry({ id: 'strict', content: '两条同时出现才生效。', keys: ['墓碑谷'], secondaryKeys: ['雾', '铃'], logic: 'and_all' }),
    entry({ id: 'negated', content: '没有那件事才生效。', keys: ['墓碑谷'], secondaryKeys: ['铃'], logic: 'not_any' }),
  ];
  const partial = evaluateLorebook(entries, { messages: ['墓碑谷起雾了。'], turn: 1 });
  assert.deepEqual(partial.hits.map((hit) => hit.id), ['negated']);

  const full = evaluateLorebook(entries, { messages: ['墓碑谷起雾了，远处传来铃声。'], turn: 1 });
  assert.deepEqual(full.hits.map((hit) => hit.id), ['strict']);
});

test('世界书：被激活条目的正文可以递归触发，preventIncoming 的不吃递归', () => {
  const entries: LoreEntry[] = [
    entry({ id: 'a', content: '墓碑谷的雾里藏着铃铛。', keys: ['墓碑'] }),
    entry({ id: 'b', content: '铃铛是苏婉婉的。', keys: ['铃铛'] }),
    entry({ id: 'c', content: '递归不该触发我。', keys: ['铃铛'], recursion: { preventIncoming: true } }),
  ];
  const result = evaluateLorebook(entries, { messages: ['墓碑前的脚印。'], turn: 1 });

  assert.deepEqual(result.hits.map((hit) => hit.id), ['a', 'b']);
  assert.equal(result.hits[1]?.reason, 'recursion');
  assert.equal(result.hits[1]?.level, 1);
});

test('世界书：delayUntil 的条目只在足够递归层数激活', () => {
  const entries: LoreEntry[] = [
    entry({ id: 'a', content: '雾里有一扇门。', keys: ['墓碑'] }),
    entry({ id: 'deep', content: '门后是旧档案室。', keys: ['门'], recursion: { delayUntil: 1 } }),
  ];
  const result = evaluateLorebook(entries, { messages: ['墓碑'], turn: 1 });
  assert.deepEqual(result.hits.map((hit) => hit.id), ['a', 'deep']);
  assert.equal(result.hits[1]?.reason, 'recursion');
});

test('世界书：粘性跨回合保留，冷却期内不再被关键词触发', () => {
  const entries: LoreEntry[] = [entry({ id: 'sticky', content: '钟声响过三次。', keys: ['钟声'], effect: { sticky: 2 } })];
  const first = evaluateLorebook(entries, { messages: ['钟声'], turn: 1 });
  assert.deepEqual(first.hits.map((hit) => hit.id), ['sticky']);

  const second = evaluateLorebook(entries, { messages: ['风停了'], turn: 2, state: first.state });
  assert.equal(second.hits[0]?.reason, 'sticky');

  const third = evaluateLorebook(entries, { messages: ['风停了'], turn: 3, state: second.state });
  assert.equal(third.hits[0]?.reason, 'sticky');

  const fourth = evaluateLorebook(entries, { messages: ['风停了'], turn: 4, state: third.state });
  assert.deepEqual(fourth.hits, []);

  const cooldownEntry: LoreEntry[] = [
    entry({ id: 'cd', content: '一次性提示。', keys: ['钟声'], effect: { sticky: 0, cooldown: 2 } }),
  ];
  const round1 = evaluateLorebook(cooldownEntry, { messages: ['钟声'], turn: 1 });
  const round2 = evaluateLorebook(cooldownEntry, { messages: ['钟声'], turn: 2, state: round1.state });
  assert.deepEqual(round2.hits, []);
  assert.ok(round2.report.skipped.some((skip) => skip.id === 'cd' && skip.reason === 'cooldown'));
  const round3 = evaluateLorebook(cooldownEntry, { messages: ['钟声'], turn: 3, state: round2.state });
  assert.equal(round3.hits[0]?.reason, 'key');
});

test('世界书：延迟条目首次命中只登记，满回合才插入', () => {
  const entries: LoreEntry[] = [entry({ id: 'late', content: '迟到的伏笔。', keys: ['血'], effect: { delay: 2 } })];

  const round1 = evaluateLorebook(entries, { messages: ['一滴血'], turn: 1 });
  assert.deepEqual(round1.hits, []);
  assert.equal(round1.state.delayFrom['late'], 1);
  assert.ok(round1.report.skipped.some((skip) => skip.reason === 'pending'));

  const round2 = evaluateLorebook(entries, { messages: ['一滴血'], turn: 2, state: round1.state });
  assert.deepEqual(round2.hits, []);

  const round3 = evaluateLorebook(entries, { messages: ['一滴血'], turn: 3, state: round2.state });
  assert.deepEqual(round3.hits.map((hit) => hit.id), ['late']);
});

test('世界书：概率抽样按回合确定，probability 0 永不命中', () => {
  const entries: LoreEntry[] = [
    entry({ id: 'rare', content: '稀有事件。', keys: ['雾'], probability: 0 }),
    entry({ id: 'always', content: '必然事件。', keys: ['雾'], probability: 1 }),
  ];
  const first = evaluateLorebook(entries, { messages: ['雾'], turn: 5 });
  const again = evaluateLorebook(entries, { messages: ['雾'], turn: 5 });
  assert.deepEqual(first.hits.map((hit) => hit.id), ['always']);
  assert.deepEqual(again.hits.map((hit) => hit.id), ['always']);
  assert.ok(first.report.skipped.some((skip) => skip.id === 'rare' && skip.reason === 'probability'));
});

test('世界书：超预算按顺序丢弃，ignoreBudget 的照进', () => {
  const long = '迷雾漫过石阶。'.repeat(40);
  const entries: LoreEntry[] = [
    entry({ id: 'first', content: long, keys: ['雾'], order: 1, ignoreBudget: true }),
    entry({ id: 'second', content: long, keys: ['雾'], order: 2 }),
  ];
  const result = evaluateLorebook(entries, { messages: ['雾'], turn: 1 }, { budgetTokens: 10 });
  assert.deepEqual(result.hits.map((hit) => hit.id), ['first']);
  assert.deepEqual(result.report.dropped, ['second']);
  assert.ok(result.report.skipped.some((skip) => skip.id === 'second' && skip.reason === 'budget'));
});

test('世界书：scanDepth 控制扫描窗口', () => {
  const entries: LoreEntry[] = [entry({ id: 'old', content: '旧线索。', keys: ['墓碑'], scanDepth: 2 })];
  const near = evaluateLorebook(entries, { messages: ['墓碑', '风停了'], turn: 1 });
  assert.equal(near.hits.length, 1);

  const narrow: LoreEntry[] = [entry({ id: 'old', content: '旧线索。', keys: ['墓碑'], scanDepth: 1 })];
  const far = evaluateLorebook(narrow, { messages: ['墓碑', '风停了'], turn: 1 });
  assert.deepEqual(far.hits, []);
});

test('世界书：单条 budget 截断而不是整条丢弃', () => {
  const entries: LoreEntry[] = [entry({ id: 'big', content: '设定'.repeat(200), keys: ['设定'], budget: 10 })];
  const result = evaluateLorebook(entries, { messages: ['设定'], turn: 1 }, { budgetTokens: 5000 });
  assert.equal(result.hits.length, 1);
  assert.ok((result.hits[0]?.tokens ?? 0) <= 10);
});

test('世界书：酒馆嵌套条目归一化（strategy / position / recursion / effect）', () => {
  const entries = normalizeLoreEntries({
    entries: {
      0: {
        uid: 12,
        name: '墓碑谷',
        content: '墓碑谷常年大雾。',
        strategy: {
          type: 'selective',
          keys: ['墓碑谷'],
          keys_secondary: { logic: 'and_all', keys: ['雾'] },
          scan_depth: 6,
        },
        position: { type: 'at_depth', role: 'system', depth: 3, order: 5 },
        recursion: { prevent_incoming: true, prevent_outgoing: false, delay_until: 1 },
        effect: { sticky: 2, cooldown: 4, delay: 1 },
        probability: 60,
      },
      1: {
        uid: 13,
        name: '旧格式',
        content: '平铺字段也要认。',
        key: '墓碑,铃铛',
        position: 2,
        scanDepth: 8,
        excludeRecursion: true,
        constant: true,
      },
    },
  });

  assert.equal(entries.length, 2);
  const first = entries[0];
  assert.ok(first);
  assert.equal(first.id, '12');
  assert.deepEqual(first.keys, ['墓碑谷']);
  assert.deepEqual(first.secondaryKeys, ['雾']);
  assert.equal(first.logic, 'and_all');
  assert.equal(first.scanDepth, 6);
  assert.equal(first.position?.type, 'at_depth');
  assert.equal(first.position?.role, 'system');
  assert.equal(first.position?.depth, 3);
  assert.equal(first.order, 5);
  assert.equal(first.recursion?.preventIncoming, true);
  assert.equal(first.recursion?.preventOutgoing, false);
  assert.equal(first.recursion?.delayUntil, 1);
  assert.equal(first.effect?.sticky, 2);
  assert.equal(first.effect?.cooldown, 4);
  assert.equal(first.effect?.delay, 1);
  assert.equal(first.probability, 0.6);

  const second = entries[1];
  assert.ok(second);
  assert.deepEqual(second.keys, ['墓碑', '铃铛']);
  assert.equal(second.position?.type, 'before_example_messages');
  assert.equal(second.scanDepth, 8);
  assert.equal(second.recursion?.preventIncoming, true);
  assert.equal(second.strategy, 'constant');
});

test('世界书：空状态可复用，跨回合状态不回写调用方对象', () => {
  const state: LoreState = emptyLoreState();
  const entries: LoreEntry[] = [entry({ id: 'a', content: '钟声。', keys: ['钟声'], effect: { sticky: 1 } })];
  const result = evaluateLorebook(entries, { messages: ['钟声'], turn: 1, state });
  assert.deepEqual(state.stickyUntil, {});
  assert.equal(result.state.stickyUntil['a'], 2);
});
