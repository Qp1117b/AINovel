import assert from 'node:assert/strict';
import test from 'node:test';

import {
  WORLDBOOK_PORT_SCHEMA,
  describeWorldbookImport,
  exportWorldbook,
  parseWorldbook,
  worldbookJson,
} from '../src/core/worldbook-port.ts';
import type { LoreEntry } from '../src/core/lorebook.ts';

const SAMPLE: LoreEntry[] = [
  {
    id: '1',
    name: '墓碑谷',
    content: '墓碑谷常年大雾，铃铛是唯一的路标。',
    keys: ['墓碑谷', '雾谷'],
    secondaryKeys: ['铃'],
    logic: 'and_any',
    strategy: 'selective',
    order: 120,
    position: { type: 'before_author_note', role: 'system', depth: 2 },
    recursion: { preventOutgoing: true, delayUntil: 1 },
    effect: { sticky: 2, cooldown: 3, delay: 1 },
    probability: 0.4,
    group: '地点',
    groupWeight: 60,
    caseSensitive: true,
    wholeWords: true,
    budget: 90,
    ignoreBudget: true,
    extensions: { customFlag: 'keep-me' },
  },
  { id: '2', name: '苏婉婉', content: '苏婉婉是引路人。', keys: ['苏婉婉'], strategy: 'constant' },
];

test('世界书桥：酒馆对象形态可导入，字段逐项落到内核', () => {
  const raw = {
    entries: {
      '0': {
        uid: 0,
        key: ['墓碑谷'],
        keysecondary: ['铃'],
        comment: '墓碑谷',
        content: '墓碑谷常年大雾。',
        constant: false,
        selective: true,
        selectiveLogic: 3,
        order: 90,
        position: 4,
        depth: 3,
        role: 0,
        probability: 35,
        useProbability: true,
        scanDepth: 6,
        caseSensitive: true,
        matchWholeWords: true,
        group: '地点',
        groupWeight: 40,
        useGroupScoring: true,
        sticky: 1,
        cooldown: 2,
        delay: 3,
        delayUntilRecursion: 2,
        excludeRecursion: true,
        characterFilter: { isExclude: true, names: ['苏婉婉'], tags: ['NPC'] },
        extensions: { foo: 1 },
      },
    },
  };

  const result = parseWorldbook(raw);
  assert.equal(result.schema, WORLDBOOK_PORT_SCHEMA);
  assert.equal(result.format, 'entries-map');
  assert.equal(result.entries.length, 1);
  const entry = result.entries[0]!;
  assert.deepEqual(entry.keys, ['墓碑谷']);
  assert.deepEqual(entry.secondaryKeys, ['铃']);
  assert.equal(entry.logic, 'and_all');
  assert.equal(entry.order, 90);
  assert.deepEqual(entry.position, { type: 'at_depth', role: 'system', depth: 3 });
  assert.equal(entry.probability, 0.35);
  assert.equal(entry.scanDepth, 6);
  assert.equal(entry.caseSensitive, true);
  assert.equal(entry.wholeWords, true);
  assert.equal(entry.group, '地点');
  assert.equal(entry.groupWeight, 40);
  assert.equal(entry.groupScoring, 'score');
  assert.equal(entry.recursion?.preventIncoming, true);
  assert.equal(entry.recursion?.delayUntil, 2);
  assert.deepEqual(entry.effect, { sticky: 1, cooldown: 2, delay: 3 });
  assert.deepEqual(entry.characterFilter, { names: ['苏婉婉'], tags: ['NPC'], exclude: true });
  assert.deepEqual(entry.extensions, { foo: 1 });
});

test('世界书桥：数组 / 裸数组 / 角色卡 character_book / 单条目都能识别', () => {
  const arrayForm = parseWorldbook({ entries: [{ uid: 1, content: 'A', comment: 'a' }] });
  assert.equal(arrayForm.format, 'entries-array');
  assert.equal(arrayForm.entries.length, 1);

  const bare = parseWorldbook([{ uid: 2, content: 'B' }]);
  assert.equal(bare.format, 'bare-array');
  assert.equal(bare.entries[0]?.id, '2');

  const card = parseWorldbook({
    spec: 'chara_card_v2',
    data: { name: '卡', character_book: { name: '书', entries: [{ id: 3, content: 'C', keys: ['c'] }] } },
  });
  assert.equal(card.format, 'character-book');
  assert.equal(card.entries[0]?.id, '3');
  assert.match(describeWorldbookImport(card), /角色卡内世界书/);

  const single = parseWorldbook({ content: 'D', keys: ['d'] });
  assert.equal(single.format, 'single-entry');
  assert.equal(single.entries.length, 1);
});

test('世界书桥：空正文条目被跳过并计数，坏 JSON 抛错', () => {
  const result = parseWorldbook({ entries: [{ uid: 0, content: 'ok' }, { uid: 1, content: '   ' }] });
  assert.equal(result.entries.length, 1);
  assert.equal(result.dropped, 1);
  assert.match(result.warnings[0] ?? '', /空/);

  assert.throws(() => parseWorldbook('{not json'), /解析失败/);
});

test('世界书桥：导出→再导入，关键字段往返一致', () => {
  const json = worldbookJson(SAMPLE);
  const again = parseWorldbook(json);
  assert.equal(again.entries.length, 2);

  const first = again.entries[0]!;
  const source = SAMPLE[0]!;
  assert.deepEqual(first.keys, source.keys);
  assert.deepEqual(first.secondaryKeys, source.secondaryKeys);
  assert.equal(first.logic, source.logic);
  assert.equal(first.order, source.order);
  assert.equal(first.position?.type, source.position?.type);
  assert.equal(first.position?.role, source.position?.role);
  assert.equal(first.position?.depth, source.position?.depth);
  assert.equal(first.recursion?.preventOutgoing, true);
  assert.equal(first.recursion?.delayUntil, 1);
  assert.equal(first.effect?.sticky, 2);
  assert.equal(first.effect?.cooldown, 3);
  assert.equal(first.effect?.delay, 1);
  assert.equal(first.probability, 0.4);
  assert.equal(first.group, '地点');
  assert.equal(first.groupWeight, 60);
  assert.equal(first.caseSensitive, true);
  assert.equal(first.wholeWords, true);
  assert.equal(first.budget, 90);
  assert.equal(first.ignoreBudget, true);
  assert.equal(first.extensions?.['customFlag'], 'keep-me');
  assert.equal(again.entries[1]?.strategy, 'constant');
});

test('世界书桥：导出结构是酒馆认得的形状（数字 uid、数值枚举）', () => {
  const book = exportWorldbook(SAMPLE);
  const row = book.entries['1']!;
  assert.equal(row['uid'], 1);
  assert.equal(row['selectiveLogic'], 0);
  assert.equal(row['position'], 2);
  assert.equal(row['role'], 0);
  assert.equal(row['probability'], 40);
  assert.equal(row['depth'], 2);
  assert.equal(row['groupWeight'], 60);
  assert.equal(row['groupOverride'], false);
  assert.equal(row['useGroupScoring'], false);
  assert.equal(row['disable'], false);
  assert.equal(row['excludeRecursion'], false);
  assert.equal(row['preventRecursion'], true);
  assert.equal(row['delayUntilRecursion'], 1);
});

test('角色卡内嵌世界书：buildCharacterBook → 卡 → 读回，关键字段不丢', async () => {
  const { buildCharacterBook, characterBookFromCard } = await import('../src/core/worldbook-port.ts');
  const book = buildCharacterBook(SAMPLE, { name: '无限死亡系统', scanDepth: 6, tokenBudget: 900 });
  assert.equal(book.name, '无限死亡系统');
  assert.equal(book.scan_depth, 6);
  assert.equal(book.token_budget, 900);
  assert.equal(book.entries.length, 2);

  const first = book.entries[0]!;
  assert.deepEqual(first['keys'], SAMPLE[0]!.keys);
  assert.deepEqual(first['secondary_keys'], SAMPLE[0]!.secondaryKeys);
  assert.equal(first['insertion_order'], 120);
  assert.equal(first['case_sensitive'], true);
  assert.equal(first['position'], 'after_char');
  assert.equal(first['enabled'], true);

  const card = { spec: 'chara_card_v3', spec_version: '3.0', data: { name: '苏婉婉', character_book: book } };
  const read = characterBookFromCard(card);
  assert.ok(read);
  assert.equal(read.name, '无限死亡系统');
  assert.equal(read.entries.length, 2);
  const back = read.entries[0]!;
  assert.deepEqual(back.keys, SAMPLE[0]!.keys);
  assert.deepEqual(back.secondaryKeys, SAMPLE[0]!.secondaryKeys);
  assert.equal(back.order, 120);
  assert.equal(back.caseSensitive, true);
  assert.equal(back.group, '地点');
  assert.equal(back.groupWeight, 60);
  assert.equal(back.probability, 0.4);
  assert.equal(back.effect?.sticky, 2);
  assert.equal(back.budget, 90);

  assert.equal(characterBookFromCard({ data: { name: '空卡' } }), null);
  assert.equal(characterBookFromCard({ data: { character_book: { entries: [] } } }), null);
});
