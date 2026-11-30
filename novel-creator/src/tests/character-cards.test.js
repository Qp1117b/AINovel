'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const { CharacterCards: C, sandbox } = loadModules(['character-cards.js']);

function richCard() {
    const card = C.defaultCard('林雨');
    card.description = '一名在雨夜归来的调查员，带着一封没有署名的信，执意要查清旧宅的秘密。';
    card.personality = '冷静、敏锐、不轻易相信别人';
    card.scenario = '雨夜的旧宅';
    card.first_mes = '“你终于来了。”';
    card.nc_profile.role = 'protagonist';
    card.nc_profile.appearance = '黑色风衣，短发';
    card.nc_profile.voice.model = 'cosyvoice';
    card.nc_profile.functions = [
        { id: 'f1', name: '开场提示', trigger: 'onEnter', action: 'injectPrompt', payload: { text: '保持悬疑语气' }, enabled: true },
        { id: 'f2', name: '信任值', trigger: 'onChoice', action: 'setVariable', payload: { name: 'trust', value: 3 }, enabled: true },
        { id: 'f3', name: '记录事件', trigger: 'postGenerate', action: 'emitEvent', payload: { event: 'scene.entered', data: { scene: 2 } }, enabled: true },
        { id: 'f4', name: '语音工具', trigger: 'onEnter', action: 'callTool', payload: { tool: 'tts', args: { voice: 'linyu' } }, enabled: true },
    ];
    return card;
}

test('默认卡遵循 chara_card_v2 规范并带自定义档案', () => {
    const card = C.defaultCard('测试角色');
    assert.equal(card.spec, C.SPEC_NAME);
    assert.equal(card.spec_version, C.SPEC_VERSION);
    assert.equal(card.name, '测试角色');
    assert.deepEqual(card.nc_profile.bindings, []);
    assert.deepEqual(card.nc_profile.functions, []);
    assert.equal(card.nc_profile.voice.volume, 0.9);
    assert.equal(C.INTERFACE.version, '1.1');
    assert.ok(C.INTERFACE.methods.length >= 6);
});

test('归一化修正非法函数与档案字段', () => {
    const card = C.normalizeCard({
        name: 'A',
        nc_profile: {
            role: 'unknown',
            functions: [
                { id: 'x', trigger: 'bad', action: 'bad', payload: { text: 'hi' } },
                { id: 'x', trigger: 'onEnter', action: 'injectPrompt', payload: { text: 'again' } },
            ],
        },
    });
    assert.equal(card.nc_profile.role, 'supporting');
    assert.equal(card.nc_profile.functions.length, 1);
    assert.equal(card.nc_profile.functions[0].trigger, 'onEnter');
    assert.equal(card.nc_profile.functions[0].action, 'injectPrompt');
});

test('校验给出规范错误与内容提醒', () => {
    const good = C.validateCard(richCard());
    assert.equal(good.ok, true);
    assert.equal(good.errors.length, 0);
    assert.equal(good.warnings.length, 0);

    const bad = C.validateCard({
        spec: 'old',
        name: '',
        description: '短',
        nc_profile: { functions: [{ id: 'f', action: 'setVariable', payload: {} }] },
    });
    assert.equal(bad.ok, false);
    assert.ok(bad.errors.some(error => error.includes('spec')));
    assert.ok(bad.errors.some(error => error.includes('payload.name')));
    assert.ok(bad.warnings.some(warning => warning.includes('description')));
});

test('注入上下文包含设定、变量与函数摘要', () => {
    const ctx = C.buildCardContext(richCard(), { maxChars: 2000 });
    assert.ok(ctx.snippet.includes('林雨'));
    assert.ok(ctx.snippet.includes('雨夜'));
    assert.equal(ctx.variables.trust, 3);
    assert.equal(ctx.functions.length, 4);
    assert.equal(ctx.functions[0].trigger, 'onEnter');
    const truncated = C.buildCardContext(richCard(), { maxChars: 100 });
    assert.ok(truncated.snippet.length <= 102);
});

test('四类函数动作都可确定性执行', () => {
    const context = C.applyFunction(richCard(), 'onEnter', { prompt: '原始', variables: {}, events: [], toolCalls: [] });
    assert.ok(context.prompt.includes('保持悬疑语气'));
    assert.equal(context.toolCalls[0].tool, 'tts');
    const choice = C.applyFunction(richCard(), 'onChoice', {});
    assert.equal(choice.variables.trust, 3);
    const post = C.applyFunction(richCard(), 'postGenerate', {});
    assert.equal(post.events[0].event, 'scene.entered');
});

test('绑定、导出、导入与本机持久化可用', () => {
    const bound = C.bindToAgent(richCard(), 'finalChapter');
    assert.deepEqual(bound.nc_profile.bindings, ['finalChapter']);
    const json = C.exportCard(bound);
    const imported = C.importCard(json);
    assert.equal(imported.name, '林雨');
    assert.deepEqual(imported.nc_profile.bindings, ['finalChapter']);

    assert.equal(C.saveCards([richCard(), imported]), true);
    const cards = C.loadCards();
    assert.equal(cards.length, 2);
    assert.equal(C.cardsForRole(cards, 'protagonist').length, 2);
    assert.equal(C.cardsForAgent(cards, 'finalChapter').length, 1);
    assert.ok(sandbox.localStorage.getItem(C.STORAGE_KEY));
});
