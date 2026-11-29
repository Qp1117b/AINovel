import assert from 'node:assert/strict';
import test from 'node:test';

import { LORE_EXPLAIN_SCHEMA, describeLorebook, evaluateLorebook, explainLorebook, lorebookSkips } from '../src/core/lorebook.ts';
import type { LoreEntry } from '../src/core/lorebook.ts';

function entry(patch: Partial<LoreEntry> & { id: string; content: string }): LoreEntry {
  return { name: patch.id, keys: [], ...patch };
}

test('匹配粒度：大小写敏感与整词匹配按条目生效', () => {
  const entries: LoreEntry[] = [
    entry({ id: 'case', content: '大小写敏感条目', keys: ['AN'], caseSensitive: true }),
    entry({ id: 'word', content: '整词条目', keys: ['AI'], wholeWords: true }),
    entry({ id: 'loose', content: '普通条目', keys: ['AI'] }),
  ];

  const lower = evaluateLorebook(entries, { messages: ['a run and an apple'], turn: 1 });
  assert.deepEqual(lower.hits.map((hit) => hit.id), []);

  const upper = evaluateLorebook(entries, { messages: ['AN note about the AI model'], turn: 1 });
  assert.deepEqual(upper.hits.map((hit) => hit.id).sort(), ['case', 'loose', 'word'].sort());
});

test('同组择一：weight 权重 0 的条目不会被抽中，off 则全保留', () => {
  const entries: LoreEntry[] = [
    entry({ id: 'a', content: 'A', keys: ['墓碑谷'], group: 'g', groupWeight: 100 }),
    entry({ id: 'b', content: 'B', keys: ['墓碑谷'], group: 'g', groupWeight: 0 }),
  ];
  for (let turn = 1; turn <= 6; turn += 1) {
    const result = evaluateLorebook(entries, { messages: ['墓碑谷'], turn });
    assert.deepEqual(result.hits.map((hit) => hit.id), ['a'], `turn ${turn}`);
    assert.ok(result.report.skipped.some((skip) => skip.reason === 'group'));
  }

  const off = evaluateLorebook(
    entries.map((item) => ({ ...item, groupScoring: 'off' as const })),
    { messages: ['墓碑谷'], turn: 1 },
  );
  assert.deepEqual(off.hits.map((hit) => hit.id).sort(), ['a', 'b']);
});

test('同组择一：score 模式优先命中关键词更多的条目，groupOverride 直接压过', () => {
  const entries: LoreEntry[] = [
    entry({ id: 'one', content: '只中一个词', keys: ['墓碑谷'], group: 'g', groupScoring: 'score' }),
    entry({ id: 'two', content: '中两个词', keys: ['墓碑谷', '铃'], group: 'g', groupScoring: 'score' }),
  ];
  const scored = evaluateLorebook(entries, { messages: ['墓碑谷的铃响了'], turn: 1 });
  assert.deepEqual(scored.hits.map((hit) => hit.id), ['two']);

  const overridden = evaluateLorebook(
    [{ ...entries[0]!, groupOverride: true }, entries[1]!],
    { messages: ['墓碑谷的铃响了'], turn: 1 },
  );
  assert.deepEqual(overridden.hits.map((hit) => hit.id), ['one']);
});

test('角色过滤：names 命中才生效，exclude 反向排除', () => {
  const entries: LoreEntry[] = [
    entry({ id: 'lin', content: '只给林风看', keys: ['墓碑谷'], characterFilter: { names: ['林风'] } }),
    entry({ id: 'not-su', content: '苏婉婉不要看', keys: ['墓碑谷'], characterFilter: { names: ['苏婉婉'], exclude: true } }),
  ];

  const asLin = evaluateLorebook(entries, { messages: ['墓碑谷'], turn: 1 }, { character: { name: '林风', tags: [] } });
  assert.deepEqual(asLin.hits.map((hit) => hit.id).sort(), ['lin', 'not-su']);

  const asSu = evaluateLorebook(entries, { messages: ['墓碑谷'], turn: 1 }, { character: { name: '苏婉婉', tags: [] } });
  assert.deepEqual(asSu.hits.map((hit) => hit.id), []);
  assert.ok(asSu.report.skipped.some((skip) => skip.reason === 'character'));
  assert.ok(lorebookSkips(asSu).some((line) => /角色过滤/.test(line)));
});

test('角色过滤：标签命中同样生效，未给当前角色时按“不可判定”跳过', () => {
  const entries: LoreEntry[] = [
    entry({ id: 'npc', content: 'NPC 设定', keys: ['墓碑谷'], characterFilter: { tags: ['NPC'] } }),
  ];
  const byTag = evaluateLorebook(entries, { messages: ['墓碑谷'], turn: 1 }, { character: { name: '某甲', tags: ['NPC'] } });
  assert.deepEqual(byTag.hits.map((hit) => hit.id), ['npc']);

  const unknown = evaluateLorebook(entries, { messages: ['墓碑谷'], turn: 1 });
  assert.deepEqual(unknown.hits.map((hit) => hit.id), []);
});

test('触发时机：triggers 只在不匹配时拦下，normal 表示不限', () => {
  const entries: LoreEntry[] = [
    entry({ id: 'cont', content: '续写时才注入', keys: ['墓碑谷'], triggers: ['continue'] }),
    entry({ id: 'any', content: '任何时机都注入', keys: ['墓碑谷'], triggers: ['normal'] }),
    entry({ id: 'none', content: '没写触发时机，等同不限', keys: ['墓碑谷'] }),
  ];

  const normal = evaluateLorebook(entries, { messages: ['墓碑谷'], turn: 1 });
  assert.deepEqual(normal.hits.map((hit) => hit.id).sort(), ['any', 'none']);
  assert.ok(normal.report.skipped.some((skip) => skip.id === 'cont' && skip.reason === 'trigger'));

  const cont = evaluateLorebook(entries, { messages: ['墓碑谷'], turn: 1 }, { mode: 'continue' });
  assert.deepEqual(cont.hits.map((hit) => hit.id).sort(), ['any', 'cont', 'none']);

  const rewrite = evaluateLorebook(
    [entry({ id: 'regen', content: '重写时注入', keys: ['墓碑谷'], triggers: ['regenerate'] })],
    { messages: ['墓碑谷'], turn: 1 },
    { mode: 'rewrite' },
  );
  assert.deepEqual(rewrite.hits.map((hit) => hit.id), ['regen']);
  assert.ok(lorebookSkips(normal).some((line) => /触发时机/.test(line)));
});

test('向量条目：BM25 兜底按词面相关度激活，关掉兜底则跳过', () => {
  const entries: LoreEntry[] = [
    entry({ id: 'valley', content: '墓碑谷常年大雾，铃铛是路标。', strategy: 'vectorized' }),
    entry({ id: 'city', content: '霓虹灯下的城市夜店，音乐震耳。', strategy: 'vectorized' }),
  ];

  const hit = evaluateLorebook(entries, { messages: ['他走进墓碑谷，雾很重。'], turn: 1 });
  assert.deepEqual(hit.hits.map((h) => h.id), ['valley']);
  assert.equal(hit.hits[0]?.reason, 'vector');
  assert.match(hit.hits[0]?.matched[0] ?? '', /^bm25:/);
  assert.match(describeLorebook(hit), /向量兜底 1/);

  const unrelated = evaluateLorebook(entries, { messages: ['今天吃什么？'], turn: 1 });
  assert.deepEqual(unrelated.hits, []);
  assert.equal(unrelated.report.skipped.filter((s) => s.reason === 'vectorized').length, 2);

  const off = evaluateLorebook(
    entries,
    { messages: ['他走进墓碑谷，雾很重。'], turn: 1 },
    { vectorFallback: false },
  );
  assert.deepEqual(off.hits, []);
});

test('关键词兜底：没写关键词的条目默认不命中，开开关后按词面相关度激活', () => {
  const entries: LoreEntry[] = [
    entry({ id: 'prose', content: '墓碑谷的钟声每夜响三次，铃铛挂在老槐树上。' }),
    entry({ id: 'city', content: '霓虹灯下的城市夜店，音乐震耳。' }),
  ];

  const off = evaluateLorebook(entries, { messages: ['他走进墓碑谷，听见钟声。'], turn: 1 });
  assert.deepEqual(off.hits, []);

  const on = evaluateLorebook(
    entries,
    { messages: ['他走进墓碑谷，听见钟声。'], turn: 1 },
    { keywordFallback: true },
  );
  assert.deepEqual(on.hits.map((h) => h.id), ['prose']);
  assert.equal(on.hits[0]?.reason, 'fallback');
  assert.match(on.hits[0]?.matched[0] ?? '', /^bm25:/);
  assert.match(describeLorebook(on), /关键词兜底 1/);

  const explain = explainLorebook(
    entries,
    { messages: ['他走进墓碑谷，听见钟声。'], turn: 1 },
    { keywordFallback: true },
  );
  const row = explain.rows.find((item) => item.id === 'prose');
  assert.equal(row?.status, 'hit');
  assert.equal(row?.reason, 'fallback');
  assert.equal(explain.rows.find((item) => item.id === 'city')?.status, 'no-match');
});

test('命中预览：全量条目都有状态，未命中记 no-match，命中带分值', () => {
  const entries: LoreEntry[] = [
    entry({ id: 'canon', content: '世界只有一座岛。', strategy: 'constant' }),
    entry({ id: 'hit', content: '墓碑谷常年大雾。', keys: ['墓碑谷'] }),
    entry({ id: 'miss', content: '天狼星不在这里。', keys: ['天狼星'] }),
    entry({ id: 'off', content: '停用条目。', keys: ['墓碑谷'], enabled: false }),
    entry({ id: 'vec', content: '墓碑谷的旧档案室在地下二层。', strategy: 'vectorized' }),
  ];
  const explain = explainLorebook(entries, { messages: ['他走进墓碑谷，雾很重。'], turn: 1 });
  assert.equal(explain.schema, LORE_EXPLAIN_SCHEMA);
  assert.equal(explain.rows.length, 5);
  const byId = new Map(explain.rows.map((row) => [row.id, row]));
  assert.equal(byId.get('canon')?.status, 'hit');
  assert.equal(byId.get('canon')?.reason, 'constant');
  assert.equal(byId.get('hit')?.reason, 'key');
  assert.deepEqual(byId.get('hit')?.matched, ['墓碑谷']);
  assert.equal(byId.get('miss')?.status, 'no-match');
  assert.equal(byId.get('off')?.status, 'no-match');
  assert.equal(byId.get('vec')?.status, 'hit');
  assert.equal(byId.get('vec')?.reason, 'vector');
  assert.match(byId.get('vec')?.matched[0] ?? '', /^bm25:/);
  assert.equal(explain.report.activated, 3);
});
