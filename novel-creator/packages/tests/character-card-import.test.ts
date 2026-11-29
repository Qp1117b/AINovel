import assert from 'node:assert/strict';
import { test } from 'node:test';

import { compileCharacterNote } from '../src/core/character-note.ts';
import { noteFromCharacterCard, unwrapCardData } from '../src/core/character-card-import.ts';

test('V3 包装卡：姓名/标签/概述/性格/开场/作者备注都进纪要', () => {
  const imported = noteFromCharacterCard({
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      name: '苏婉婉',
      description: '墓碑谷的引路人。',
      personality: '克制\n对名字有执念',
      scenario: '墓碑试炼开始前',
      first_mes: '你终于来了。',
      alternate_greetings: ['钟声响了。', '别回头。'],
      mes_example: '{{char}}: 你叫什么名字？',
      creator_notes: '来自旧档',
      tags: ['墓碑谷', '引路人'],
    },
  });
  assert.equal(imported.name, '苏婉婉');
  assert.deepEqual(imported.tags, ['墓碑谷', '引路人']);
  assert.match(imported.note, /^---\nname: 苏婉婉/m);
  assert.match(imported.note, /概述：墓碑谷的引路人。/);
  assert.match(imported.note, /- 克制/);
  assert.match(imported.note, /- 对名字有执念/);
  assert.match(imported.note, /开场白：你终于来了。/);
  assert.match(imported.note, /备选开场：/);
  assert.match(imported.note, /## 作者备注\n来自旧档/);
  assert.ok(imported.mapped.includes('description'));
  assert.ok(imported.mapped.includes('first_mes'));
  assert.deepEqual(imported.unmapped, []);
});

test('裸字段 V1 卡：多行 personality 折成条目，tags 字符串按逗号切', () => {
  const imported = noteFromCharacterCard({
    name: '林风',
    description: '执念岛上的少年',
    personality: '- 嘴硬\n- 心软',
    tags: '主角，少年，执念岛',
  });
  assert.deepEqual(imported.tags, ['主角', '少年', '执念岛']);
  assert.match(imported.note, /- 嘴硬/);
  assert.match(imported.note, /- 心软/);
  assert.doesNotMatch(imported.note, /- - /);
});

test('未映射字段不丢：进「扩展」JSON 块并落进 profile.extensions', () => {
  const imported = noteFromCharacterCard({
    name: '白纸',
    data: {
      name: '白纸',
      assets: [{ type: 'image', uri: 'embeded://a.png' }],
      group_only_greetings: ['群聊开场'],
    },
  });
  assert.deepEqual(imported.unmapped.sort(), ['assets', 'group_only_greetings']);
  assert.match(imported.note, /## 扩展/);
  assert.match(imported.note, /embeded:\/\/a\.png/);
  assert.ok(imported.mapped.includes('extensions'));
  const compiled = compileCharacterNote(imported.note, { now: 1_700_000_000_000 });
  assert.ok('assets' in compiled.profile.extensions);
  assert.deepEqual(compiled.profile.extensions['group_only_greetings'], ['群聊开场']);
});

test('空卡不崩：姓名兜底为「导入角色」，产物能过纪要编译器', () => {
  const imported = noteFromCharacterCard({});
  assert.equal(imported.name, '导入角色');
  assert.match(imported.note, /姓名：导入角色/);
  const compiled = compileCharacterNote(imported.note, { now: 1_700_000_000_000 });
  assert.equal(compiled.profile.identity.name, '导入角色');
  assert.equal(compiled.profile.tags.length, 0);
});

test('unwrapCardData 认包装也认裸字段，坏输入给空对象', () => {
  assert.deepEqual(unwrapCardData({ data: { name: 'x' } }), { name: 'x' });
  assert.deepEqual(unwrapCardData({ name: 'y' }), { name: 'y' });
  assert.deepEqual(unwrapCardData(null), {});
  assert.deepEqual(unwrapCardData([1, 2]), {});
});
