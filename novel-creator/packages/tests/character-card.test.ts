import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CHARACTER_CARD_SCHEMA,
  createCharacterCard,
  parseCharacterCard,
  serializeCharacterCard,
} from '../src/core/character-card.ts';

const NOTE = `# 苏婉婉

## 身份
姓名：苏婉婉
年龄：19

## 功能
\`\`\`json
[{"id":"guide","name":"引路","inputSchema":{"type":"object"},"outputSchema":{"type":"object"},"permissions":["read"],"sideEffect":"read"}]
\`\`\`
`;

test('角色卡：从纪要编译出稳定 id 与姓名', () => {
  const card = createCharacterCard(NOTE, { now: 1000 });
  assert.equal(card.id, 'character.苏婉婉');
  assert.equal(card.name, '苏婉婉');
  assert.equal(card.note, NOTE);
  assert.equal(card.updatedAt, 1000);
});

test('角色卡：传入 id 时重命名不改变身份', () => {
  const first = createCharacterCard(NOTE, { now: 1000 });
  const renamed = createCharacterCard(NOTE.replace('姓名：苏婉婉', '姓名：苏婉'), {
    now: 2000,
    id: first.id,
  });
  assert.equal(renamed.id, first.id);
  assert.equal(renamed.name, '苏婉');
});

test('角色卡：JSON 导出可再次导入', () => {
  const card = createCharacterCard(NOTE, { now: 1000 });
  const text = serializeCharacterCard(card);
  const parsed = JSON.parse(text) as Record<string, unknown>;
  assert.equal(parsed['schema'], CHARACTER_CARD_SCHEMA);
  assert.deepEqual(parseCharacterCard(parsed), card);
});

test('角色卡：拒绝空纪要、无姓名与错误 schema', () => {
  assert.throws(() => createCharacterCard('   '), /纪要不能为空/);
  assert.throws(() => createCharacterCard('## 身份\n年龄：19'), /缺少姓名/);
  const card = createCharacterCard(NOTE, { now: 1000 });
  assert.throws(() => parseCharacterCard({ ...card, schema: 'wrong@1' }), /schema/);
  assert.throws(() => parseCharacterCard({ ...card, note: '' }), /note/);
});
