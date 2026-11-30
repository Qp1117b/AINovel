'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const { CharacterCards: C } = loadModules(['game-runtime.js', 'character-cards.js']);

function cardWith(functions, patch) {
    const card = C.defaultCard('测试角色');
    card.nc_profile.functions = functions;
    if (patch && patch.nc_profile) {
        Object.assign(card.nc_profile, patch.nc_profile, { functions });
        Object.assign(card, patch, { nc_profile: card.nc_profile });
    } else {
        Object.assign(card, patch || {});
    }
    return C.normalizeCard(card);
}

test('函数规范化补齐条件、优先级与一次性字段', () => {
    const card = cardWith([{ id: 'f' }]);
    const fn = card.nc_profile.functions[0];
    assert.equal(fn.when, '');
    assert.equal(fn.priority, 50);
    assert.equal(fn.once, false);
    assert.equal(fn.enabled, true);

    const custom = cardWith([{ id: 'g', priority: 999, when: 'x > 1', once: true }]);
    assert.equal(custom.nc_profile.functions[0].priority, 100);
    assert.equal(custom.nc_profile.functions[0].when, 'x > 1');
    assert.equal(custom.nc_profile.functions[0].once, true);
});

test('变量插值支持字符串、对象、数组与默认值', () => {
    const variables = { hp: 8, profile: { role: '主角' }, tags: ['a', 'b'] };
    assert.equal(C.interpolate('HP={{hp}} / {{missing|0}}', variables), 'HP=8 / 0');
    assert.deepEqual(
        C.interpolate({ text: '{{hp}}', list: ['{{profile}}'], nested: { role: '{{profile}}' } }, variables),
        { text: '8', list: ['{"role":"主角"}'], nested: { role: '{"role":"主角"}' } }
    );
});

test('条件函数按变量跳过或执行，并记录 trace', () => {
    const card = cardWith([{
        id: 'f', trigger: 'preGenerate', action: 'injectPrompt',
        payload: { text: '高能预警' }, when: 'hp > 10',
    }]);
    const low = C.applyFunction(card, 'preGenerate', { variables: { hp: 8 } });
    assert.equal(low.prompt, '');
    assert.equal(low.trace[0].skipped, 'condition');

    const high = C.applyFunction(card, 'preGenerate', { variables: { hp: 15 } });
    assert.equal(high.prompt, '高能预警');
    assert.equal(high.trace[0].id, 'f');
});

test('非法条件被校验拦下，执行时写入错误而不抛异常', () => {
    const card = cardWith([{
        id: 'bad', trigger: 'onEnter', action: 'injectPrompt',
        payload: { text: 'x' }, when: '&&',
    }]);
    const validation = C.validateCard(card);
    assert.equal(validation.ok, false);
    assert.ok(validation.errors.some(error => error.includes('条件无效')));

    const ctx = C.applyFunction(card, 'onEnter', {});
    assert.equal(ctx.prompt, '');
    assert.equal(ctx.errors.length, 1);
});

test('优先级决定执行顺序，一次性函数只生效一次', () => {
    const card = cardWith([
        { id: 'low', trigger: 'preGenerate', action: 'injectPrompt', payload: { text: '先' }, priority: 10 },
        { id: 'high', trigger: 'preGenerate', action: 'injectPrompt', payload: { text: '后' }, priority: 90, once: true },
    ]);
    const first = C.dispatch([card], 'preGenerate', {});
    assert.equal(first.prompt, '先\n后');
    assert.deepEqual(first.trace.map(item => item.id), ['low', 'high']);

    const second = C.dispatch([card], 'preGenerate', first);
    assert.equal(second.prompt, '先\n后\n先');
});

test('setVariable 支持嵌套路径与插值', () => {
    const card = cardWith([{
        id: 'v', trigger: 'onEnter', action: 'setVariable',
        payload: { name: 'state.hp', value: '{{base}}' },
    }]);
    const ctx = C.applyFunction(card, 'onEnter', { variables: { base: 12 } });
    assert.equal(ctx.variables.state.hp, '12');
});

test('事件与工具调用的参数也会被插值', () => {
    const card = cardWith([
        {
            id: 'e', trigger: 'onChoice', action: 'emitEvent',
            payload: { event: 'hit', data: { target: '{{target}}' } },
        },
        {
            id: 't', trigger: 'onChoice', action: 'callTool',
            payload: { tool: 'log', args: { text: '{{target}} 受伤' } },
        },
    ]);
    const ctx = C.applyFunction(card, 'onChoice', { variables: { target: '雨夜' } });
    assert.deepEqual(ctx.events[0], { event: 'hit', data: { target: '雨夜' }, card: '测试角色' });
    assert.deepEqual(ctx.toolCalls[0], { tool: 'log', args: { text: '雨夜 受伤' }, card: '测试角色' });
});

test('dispatch 按 agentKey 过滤角色卡', () => {
    const draft = cardWith([{ id: 'd', trigger: 'preGenerate', action: 'injectPrompt', payload: { text: '草稿约束' } }], {
        nc_profile: { bindings: ['draft'] },
    });
    const final = cardWith([{ id: 'f', trigger: 'preGenerate', action: 'injectPrompt', payload: { text: '定稿约束' } }], {
        nc_profile: { bindings: ['final'] },
    });
    const ctx = C.dispatch([draft, final], 'preGenerate', {}, { agentKey: 'draft' });
    assert.equal(ctx.prompt, '草稿约束');
    assert.equal(ctx.trace.length, 1);
});

test('toGameState 抽取初始变量与角色资料，跳过条件变量', () => {
    const card = cardWith([
        { id: 'gold', trigger: 'onEnter', action: 'setVariable', payload: { name: 'gold', value: 100 } },
        { id: 'secret', trigger: 'onEnter', action: 'setVariable', payload: { name: 'secret', value: 1 }, when: 'hp > 5' },
    ], { nc_profile: { role: 'protagonist', appearance: '黑衣' } });

    const state = C.toGameState([card]);
    assert.equal(state.variables.gold, 100);
    assert.equal(state.variables.secret, undefined);
    assert.equal(state.characters[0].name, '测试角色');
    assert.equal(state.characters[0].appearance, '黑衣');
    assert.deepEqual(state.cards, ['测试角色']);
});

test('migrate 兼容 chara_card_v1 与 data 包装', () => {
    const v1 = { name: '旧角色', description: '一段很长的角色描述用来通过提醒检查', personality: '冷静' };
    const migrated = C.migrate(v1);
    assert.equal(migrated.card.spec, 'chara_card_v2');
    assert.equal(migrated.card.spec_version, '2.0');
    assert.ok(migrated.changes.some(change => change.includes('补充 spec')));

    const wrapped = C.migrate({ data: Object.assign({}, v1, { spec: 'chara_card_v1' }) });
    assert.equal(wrapped.card.name, '旧角色');
    assert.ok(wrapped.changes.some(change => change.includes('spec 从 chara_card_v1 迁移')));
    assert.equal(C.importCard(JSON.stringify(v1)).spec, 'chara_card_v2');
});

test('buildCardContext 暴露函数的条件、优先级与一次性标记', () => {
    const card = cardWith([{
        id: 'f', trigger: 'preGenerate', action: 'injectPrompt', payload: { text: 'x' },
        when: 'hp > 1', priority: 70, once: true,
    }]);
    const context = C.buildCardContext(card);
    assert.equal(context.functions[0].when, 'hp > 1');
    assert.equal(context.functions[0].priority, 70);
    assert.equal(context.functions[0].once, true);
    assert.equal(C.INTERFACE.version, '1.1');
});
