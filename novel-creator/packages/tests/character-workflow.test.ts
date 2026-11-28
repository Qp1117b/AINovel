import assert from 'node:assert/strict';
import test from 'node:test';

import { buildCharacterFunctionFragment } from '../src/core/character-workflow.ts';

const NOTE = '# 苏婉婉\n\n## 身份\n姓名：苏婉婉\n';

test('角色工作流片段：纪要 → 编译 → 函数调用三段接线', () => {
  const fragment = buildCharacterFunctionFragment({
    note: NOTE,
    functionId: 'guide_in_graveyard',
    profileId: 'character.su_wanwan',
    input: { from: '入口', to: '第七排' },
    name: '苏婉婉 · 墓园引路',
    idPrefix: 'char_su',
  });
  assert.equal(fragment.nodes.length, 3);
  assert.equal(fragment.connections.length, 2);
  assert.equal(fragment.entry, 'char_su_note');
  assert.equal(fragment.exit, 'char_su_call');
  assert.deepEqual(fragment.connections[0], { from: 'char_su_note:text', to: 'char_su_compile:note' });
  assert.deepEqual(fragment.connections[1], { from: 'char_su_compile:profile', to: 'char_su_call:profile' });
  const call = fragment.nodes.find((node) => node.id === 'char_su_call')!;
  assert.equal(call.params['functionId'], 'guide_in_graveyard');
  assert.deepEqual(call.params['input'], { from: '入口', to: '第七排' });
  const compile = fragment.nodes.find((node) => node.id === 'char_su_compile')!;
  assert.equal(compile.params['id'], 'character.su_wanwan');
});

test('角色工作流片段：前缀净化、空 functionId 拒绝、默认空参数', () => {
  const fragment = buildCharacterFunctionFragment({
    note: NOTE,
    functionId: 'read',
    idPrefix: 'char 1/二',
  });
  assert.equal(fragment.entry, 'char_1_note');
  const call = fragment.nodes.find((node) => node.type === 'util.function_call')!;
  assert.deepEqual(call.params['input'], {});
  assert.throws(() => buildCharacterFunctionFragment({ note: NOTE, functionId: '   ' }), /functionId/);
});
