/**
 * accept:worldbook —— 世界书双向桥验收
 *
 * 用一份仿酒馆 World Info 的真实形状（含 uid/key/secondary/position/group/extensions），
 * 走「导入 → 统计 → 导出 → 再导入」全链路，并写产物供人工核对。
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  buildCharacterBook,
  characterBookFromCard,
  describeWorldbookImport,
  exportWorldbook,
  parseWorldbook,
  worldbookJson,
} from '../src/core/worldbook-port.ts';
import { readCharacterCardFromPng, writeCharacterCardToPng } from '../src/core/character-card-png.ts';

const OUT = join(import.meta.dirname, '..', 'accept-out');
mkdirSync(OUT, { recursive: true });

const ST_WORLDBOOK = {
  entries: {
    '0': {
      uid: 0,
      key: ['墓碑谷', '雾谷'],
      keysecondary: ['铃'],
      comment: '墓碑谷',
      content: '墓碑谷常年大雾，铃铛是唯一的路标；夜里不要回应喊你名字的声音。',
      constant: false,
      selective: true,
      selectiveLogic: 0,
      order: 100,
      position: 0,
      disable: false,
      excludeRecursion: false,
      preventRecursion: false,
      delayUntilRecursion: false,
      probability: 100,
      useProbability: true,
      depth: 4,
      group: '地点',
      groupWeight: 100,
      scanDepth: null,
      caseSensitive: null,
      matchWholeWords: null,
      useGroupScoring: null,
      role: null,
      sticky: 0,
      cooldown: 0,
      delay: 0,
      extensions: { source: 'handwritten' },
    },
    '1': {
      uid: 1,
      key: ['苏婉婉'],
      keysecondary: [],
      comment: '苏婉婉',
      content: '苏婉婉，152cm，引路人，怕黑但从不承认。',
      constant: true,
      selective: true,
      order: 90,
      position: 1,
      disable: false,
      probability: 100,
      group: '',
      groupWeight: 100,
      extensions: {},
    },
    '2': {
      uid: 2,
      key: ['钟声'],
      comment: '钟声规则',
      content: '钟声响过三次后，岛上的时间会倒退一刻。',
      constant: false,
      selective: true,
      selectiveLogic: 3,
      keysecondary: ['夜', '雾'],
      order: 120,
      position: 4,
      depth: 2,
      role: 0,
      probability: 60,
      useProbability: true,
      sticky: 2,
      cooldown: 3,
      delay: 1,
      triggers: ['continue'],
      extensions: { scriptNote: 'STscript 备注，内核不执行但要保留' },
    },
    '3': {
      uid: 3,
      key: [''],
      comment: '空条目',
      content: '   ',
      disable: true,
      extensions: {},
    },
    '4': {
      uid: 4,
      key: ['林风', '死人'],
      comment: '林风状态',
      content: '林风在第一夜就已经死了，但他自己不知道。',
      constant: false,
      selective: true,
      order: 130,
      position: 2,
      group: '人物',
      groupWeight: 40,
      useGroupScoring: true,
      caseSensitive: true,
      matchWholeWords: true,
      characterFilter: { isExclude: false, names: ['林风'], tags: [] },
      extensions: { keep: true },
    },
    '5': {
      uid: 5,
      key: ['钟声'],
      comment: '钟声另一种解释',
      content: '钟声其实是墓碑谷在数人头。',
      constant: false,
      order: 110,
      position: 2,
      group: '钟声解释',
      groupWeight: 60,
      extensions: {},
    },
  },
};

const imported = parseWorldbook(ST_WORLDBOOK);
console.log(`导入：${describeWorldbookImport(imported)}`);
console.log(`格式：${imported.format} · 总 ${imported.total} · 采用 ${imported.entries.length} · 丢弃 ${imported.dropped}`);

const byName = new Map(imported.entries.map((entry) => [entry.name, entry]));
const checks: Array<[string, boolean, string]> = [];
const bell = byName.get('钟声规则');
checks.push(['次级逻辑 and_all（selectiveLogic=3）', bell?.logic === 'and_all', `logic=${bell?.logic}`]);
checks.push(['深度插槽 @depth 2', bell?.position?.type === 'at_depth' && bell.position.depth === 2, JSON.stringify(bell?.position)]);
checks.push(['概率 60% → 0.6', bell?.probability === 0.6, String(bell?.probability)]);
checks.push(['粘性/冷却/延迟', bell?.effect?.sticky === 2 && bell.effect.cooldown === 3 && bell.effect.delay === 1, JSON.stringify(bell?.effect)]);
checks.push(['系统角色 role=0', bell?.position?.role === 'system', String(bell?.position?.role)]);
checks.push(['触发时机保留', bell?.triggers?.[0] === 'continue', JSON.stringify(bell?.triggers)]);
checks.push(['未知扩展保留', bell?.extensions?.['scriptNote'] !== undefined, JSON.stringify(bell?.extensions)]);
const lin = byName.get('林风状态');
checks.push(['大小写/整词开关', lin?.caseSensitive === true && lin.wholeWords === true, `${lin?.caseSensitive}/${lin?.wholeWords}`]);
checks.push(['角色过滤 names', lin?.characterFilter?.names?.[0] === '林风', JSON.stringify(lin?.characterFilter)]);
checks.push(['同组评分 score', lin?.groupScoring === 'score', String(lin?.groupScoring)]);
checks.push(['常量条目', byName.get('苏婉婉')?.strategy === 'constant', String(byName.get('苏婉婉')?.strategy)]);
checks.push(['空正文被跳过', imported.dropped === 1, `dropped=${imported.dropped}`]);

const exported = exportWorldbook(imported.entries);
const json = worldbookJson(imported.entries);
const roundTrip = parseWorldbook(json);
checks.push(['往返条数一致', roundTrip.entries.length === imported.entries.length, `${roundTrip.entries.length}/${imported.entries.length}`]);
const bellAgain = roundTrip.entries.find((entry) => entry.name === '钟声规则');
checks.push(
  ['往返关键字段一致',
    bellAgain?.logic === bell?.logic &&
      bellAgain?.probability === bell?.probability &&
      bellAgain?.effect?.sticky === bell?.effect?.sticky &&
      bellAgain?.extensions?.['scriptNote'] === bell?.extensions?.['scriptNote'],
    `${bellAgain?.logic}/${bellAgain?.probability}/${bellAgain?.effect?.sticky}`,
  ],
);
checks.push(['导出 uid 为数字', typeof Object.values(exported.entries)[0]?.['uid'] === 'number', typeof Object.values(exported.entries)[0]?.['uid']]);

writeFileSync(join(OUT, 'worldbook-export.json'), json, 'utf8');

// 卡内世界书：把同一批条目塞进 PNG 卡，再读回来核对
const book = buildCharacterBook(imported.entries, { name: '无限死亡系统', scanDepth: 6, tokenBudget: 900 });
const cardPayload = {
  spec: 'chara_card_v3',
  spec_version: '3.0',
  data: {
    name: '苏婉婉',
    description: '引路人。',
    character_book: book,
  },
};
try {
  const pngPath = join(import.meta.dirname, '..', '..', 'docs', 'studio-character-library.png');
  const png = new Uint8Array(readFileSync(pngPath));
  const out = writeCharacterCardToPng(png, cardPayload);
  const read = readCharacterCardFromPng(out);
  const fromCard = characterBookFromCard(read.card);
  checks.push(['PNG 卡写入 character_book', (fromCard?.entries.length ?? 0) === imported.entries.length, `${fromCard?.entries.length}/${imported.entries.length}`]);
  checks.push(['卡内条目保留分组/权重', fromCard?.entries.find((e) => e.group === '地点')?.groupWeight === 100, String(fromCard?.entries.find((e) => e.group === '地点')?.groupWeight)]);
  checks.push(['卡内条目保留概率/粘性', fromCard?.entries.find((e) => e.name === '钟声规则')?.probability === 0.6, String(fromCard?.entries.find((e) => e.name === '钟声规则')?.probability)]);
  checks.push(['卡内卡 spec 未变性', read.spec === 'chara_card_v3', read.spec]);
  writeFileSync(join(OUT, 'worldbook-card.png'), new Uint8Array(out));
  console.log(`卡内皮试：${png.length} B → ${out.length} B · 条目 ${fromCard?.entries.length ?? 0} 条`);
} catch (error) {
  checks.push(['PNG 卡写入 character_book', false, error instanceof Error ? error.message : String(error)]);
}
writeFileSync(
  join(OUT, 'worldbook-report.json'),
  JSON.stringify({ import: imported, checks, exportBytes: Buffer.byteLength(json, 'utf8') }, null, 2),
  'utf8',
);

let failed = 0;
for (const [label, ok, detail] of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}（${detail}）`);
  if (!ok) failed += 1;
}
console.log(`\n导出 ${Object.keys(exported.entries).length} 条 / ${Buffer.byteLength(json, 'utf8')} B → accept-out/worldbook-export.json`);
if (failed > 0) {
  console.error(`\n${failed} 项失败`);
  process.exit(1);
}
console.log('accept:worldbook PASS');
