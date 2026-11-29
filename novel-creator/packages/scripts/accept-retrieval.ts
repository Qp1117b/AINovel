/**
 * accept:retrieval —— 向量条目兜底 + 触发时机验收
 *
 * 不接外部 embedding：用 BM25 词面检索证明「向量条目不是一条跳过记录」，
 * 并用同一批条目演示 triggers 在 normal / continue / rewrite 下的取舍。
 */

import { describeLorebook, evaluateLorebook, lorebookSkips, type LoreEntry } from '../src/core/lorebook.ts';

const ENTRIES: LoreEntry[] = [
  { id: 'valley', name: '墓碑谷', content: '墓碑谷常年大雾，铃铛是唯一的路标，夜里会移动。', strategy: 'vectorized' },
  { id: 'archive', name: '旧档案室', content: '旧档案室在地下二层，纸页受潮，写满死者的名字。', strategy: 'vectorized' },
  { id: 'club', name: '城市夜店', content: '霓虹灯下的人群，低音炮震得酒杯发颤。', strategy: 'vectorized' },
  { id: 'cont', name: '续写钩子', content: '每次续写都要回扣上一章的钟声。', keys: ['钟声'], triggers: ['continue'] },
  { id: 'regen', name: '重写约束', content: '重写时不得改变已死角色的结局。', keys: ['林风'], triggers: ['regenerate'] },
];

const QUERIES: Array<{ text: string; mode: 'normal' | 'continue' | 'rewrite'; expect: string[] }> = [
  { text: '他推开旧档案室的门，纸页的味道涌出来。', mode: 'normal', expect: ['archive'] },
  { text: '雾里传来铃铛，墓碑谷又移动了。', mode: 'normal', expect: ['valley'] },
  { text: '钟声响起，他继续往下写。', mode: 'continue', expect: ['cont'] },
  { text: '林风已经死了，这一章要重写。', mode: 'rewrite', expect: ['regen'] },
  { text: '今天晚饭吃什么？', mode: 'normal', expect: [] },
];

let failed = 0;
for (const query of QUERIES) {
  const result = evaluateLorebook(ENTRIES, { messages: [query.text], turn: 1 }, { mode: query.mode });
  const ids = result.hits.map((hit) => hit.id).sort();
  const expected = [...query.expect].sort();
  const ok = JSON.stringify(ids) === JSON.stringify(expected);
  if (!ok) failed += 1;
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  [${query.mode}] ${query.text}\n      命中 ${ids.join(',') || '（空）'} · ${describeLorebook(result)}${result.report.skipped.length > 0 ? ` · 跳过 ${lorebookSkips(result).slice(0, 3).join(' / ')}` : ''}`,
  );
}

const scores = evaluateLorebook(ENTRIES, { messages: [QUERIES[0]!.text], turn: 1 }).hits[0]?.matched[0] ?? '';
console.log(`\nBM25 分值样例：${scores}`);
console.log(failed === 0 ? 'accept:retrieval PASS' : `accept:retrieval FAIL（${failed} 项）`);
if (failed > 0) process.exit(1);
