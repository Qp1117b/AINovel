import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildCharacterFunctionChainFragment,
  buildCharacterFunctionFragment,
  buildCharacterFunctionGroupFragment,
} from '../src/core/character-workflow.ts';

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

test('角色并行片段：profile 扇出到多路调用，再由 util.collect 收齐', () => {
  const fragment = buildCharacterFunctionGroupFragment({
    note: NOTE,
    profileId: 'character.su_wanwan',
    calls: [
      { functionId: 'guide_in_graveyard', input: { from: '入口', to: '第七排' } },
      { functionId: 'read_epitaph' },
      { functionId: 'guide_in_graveyard', input: { from: '第七排', to: '出口' } },
    ],
    idPrefix: 'entries',
  });
  assert.equal(fragment.entry, 'entries_note');
  assert.equal(fragment.exit, 'entries_collect');
  assert.equal(fragment.nodes.length, 6);
  assert.equal(fragment.nodes.filter((node) => node.type === 'util.function_call').length, 3);
  const collect = fragment.nodes.find((node) => node.type === 'util.collect')!;
  assert.deepEqual(collect.params, {});
  const inbound = fragment.connections.filter((item) => item.to === 'entries_collect:values');
  assert.equal(inbound.length, 3);
  assert.deepEqual(inbound[0], { from: 'entries_call_1:result', to: 'entries_collect:values' });
  assert.deepEqual(inbound[1], { from: 'entries_call_2:result', to: 'entries_collect:values' });
  assert.deepEqual(inbound[2], { from: 'entries_call_3:result', to: 'entries_collect:values' });
  const call2 = fragment.nodes.find((node) => node.id === 'entries_call_2')!;
  assert.deepEqual(call2.params['input'], {});
  const call3 = fragment.nodes.find((node) => node.id === 'entries_call_3')!;
  assert.equal(call3.params['functionId'], 'guide_in_graveyard');
  assert.deepEqual(call3.params['input'], { from: '第七排', to: '出口' });
  assert.throws(() => buildCharacterFunctionGroupFragment({ note: NOTE, calls: [] }), /至少需要 2 个函数/);
});

test('角色串行片段：前一步 result 接下一步 input，各步仍汇入 collect', () => {
  const fragment = buildCharacterFunctionChainFragment({
    note: NOTE,
    profileId: 'character.su_wanwan',
    calls: [
      { functionId: 'guide_in_graveyard', input: { from: '入口', to: '第七排' } },
      { functionId: 'read_epitaph' },
      { functionId: 'guide_in_graveyard', input: { from: '第七排', to: '出口' } },
    ],
    idPrefix: 'chain',
  });
  assert.equal(fragment.entry, 'chain_note');
  assert.equal(fragment.exit, 'chain_collect');
  assert.equal(fragment.nodes.length, 6);
  const chainLinks = fragment.connections.filter((item) => item.to.endsWith(':input'));
  assert.deepEqual(chainLinks, [
    { from: 'chain_call_1:result', to: 'chain_call_2:input' },
    { from: 'chain_call_2:result', to: 'chain_call_3:input' },
  ]);
  const collectLinks = fragment.connections.filter((item) => item.to === 'chain_collect:values');
  assert.equal(collectLinks.length, 3);
  assert.deepEqual(collectLinks[0], { from: 'chain_call_1:result', to: 'chain_collect:values' });
  assert.deepEqual(collectLinks[2], { from: 'chain_call_3:result', to: 'chain_collect:values' });
  assert.throws(() => buildCharacterFunctionChainFragment({ note: NOTE, calls: [] }), /至少需要 2 个函数/);
});
