'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

test('六形态设置可转成注入提示词，且随画质档位变化', () => {
    const { FormatSystem: F } = loadModules(['formats.js']);
    const profiles = F.defaultFormatProfiles();
    const draft = F.formatPrompt(F.applyQualityPreset('video', profiles.video, 'draft'), 'video');
    const ultra = F.formatPrompt(F.applyQualityPreset('video', profiles.video, 'ultra'), 'video');
    assert.ok(draft.includes('视频'));
    assert.ok(draft.includes('草稿'));
    assert.ok(ultra.includes('极致'));
    assert.ok(ultra.includes('60 fps'));
    assert.ok(draft.includes('24 fps'));
    assert.ok(ultra.includes('HDR10'));
    const truncated = F.formatPrompt(ultra, 'video', { maxChars: 120 });
    assert.ok(truncated.length <= 123);
    const noted = F.formatPrompt(profiles.text, 'text', { note: '本场景要冷一点' });
    assert.ok(noted.includes('本场景要冷一点'));
});

test('角色卡按触发器生成注入片段，未绑定时为空', () => {
    const { CharacterCards: C } = loadModules(['character-cards.js']);
    const card = C.defaultCard('旁白');
    card.nc_profile.functions = [
        { id: 'f1', trigger: 'preGenerate', action: 'injectPrompt', payload: { text: '保持克制' }, enabled: true },
        { id: 'f2', trigger: 'onEnter', action: 'injectPrompt', payload: { text: '进入时提示' }, enabled: true },
    ];
    const pre = C.injectionFor(card, 'preGenerate');
    assert.ok(pre.includes('旁白'));
    assert.ok(pre.includes('保持克制'));
    assert.equal(pre.includes('进入时提示'), false);
    assert.equal(C.injectionFor(card, 'onSave'), '');
    const custom = C.injectionFor(card, 'preGenerate', '【自定义】');
    assert.ok(custom.startsWith('【自定义】'));
});

test('生成前上下文把形态规格与多张角色卡拼在一起', () => {
    const { FormatSystem: F, CharacterCards: C } = loadModules(['formats.js', 'character-cards.js']);
    const profiles = F.defaultFormatProfiles();
    const formatText = F.formatPrompt(profiles.galgame, 'galgame');
    const cards = ['A', 'B'].map(name => {
        const card = C.defaultCard(name);
        card.nc_profile.functions = [
            { id: 'f', trigger: 'preGenerate', action: 'injectPrompt', payload: { text: `${name} 的约束` }, enabled: true },
        ];
        return card;
    });
    const combined = [formatText, ...cards.map(card => C.injectionFor(card, 'preGenerate'))].filter(Boolean).join('\n\n');
    assert.ok(combined.includes('Galgame'));
    assert.ok(combined.includes('A 的约束'));
    assert.ok(combined.includes('B 的约束'));
});
