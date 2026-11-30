'use strict';

const test = require('node:test');
// vm 沙箱对象跨 realm，用宽松 deepEqual 比较结构
const assert = require('node:assert');
const { loadModules } = require('./helpers');

function setup() {
    return loadModules(['formats.js']);
}

test('六形态默认规格齐全，归一化会夹紧非法值', () => {
    const { FormatSystem: F } = setup();
    const profiles = F.defaultFormatProfiles();
    assert.deepEqual(Object.keys(profiles), F.FORMAT_IDS);
    assert.equal(F.FORMAT_IDS.length, 6);
    assert.equal(profiles.text.quality, 'standard');
    assert.deepEqual(profiles.text.gate.allowedStatuses, ['ready']);

    const normalized = F.normalizeFormatProfile('text', {
        quality: 'nonsense',
        detail: 999,
        width: -10,
        values: { fontSize: 999, align: 'broken', dropCap: 'yes' },
    });
    assert.equal(normalized.quality, 'standard');
    assert.equal(normalized.detail, 100);
    assert.equal(normalized.width, 320);
    assert.equal(normalized.values.fontSize, 24);
    assert.equal(normalized.values.align, 'justify');
    assert.equal(normalized.values.dropCap, false);
});

test('质量档位会同步一整套初始属性与门禁', () => {
    const { FormatSystem: F } = setup();
    const draft = F.applyQualityPreset('video', F.defaultFormatProfile('video'), 'draft');
    const ultra = F.applyQualityPreset('video', F.defaultFormatProfile('video'), 'ultra');
    assert.equal(draft.values.fps, '24');
    assert.equal(ultra.values.fps, '60');
    assert.equal(ultra.values.hdr10, true);
    assert.equal(ultra.gate.minScore, 92);
    assert.ok(F.formatQualityTarget('text', 'ultra').bodyChars > F.formatQualityTarget('text', 'draft').bodyChars);
    assert.ok(ultra.width > draft.width);
});

test('文本度量识别对白、重复句与占位文本', () => {
    const { FormatSystem: F } = setup();
    const prose = F.analyzeProse('“你好”。\n他走向窗边。\n他走向窗边。\nTODO 待补');
    assert.ok(prose.chars > 0);
    assert.ok(prose.dialogueRatio > 0);
    assert.ok(prose.duplicateSentenceRatio > 0);
    assert.equal(prose.placeholder, true);
    assert.equal(F.analyzeProse('').chars, 0);
});

test('章节可投影为故事图，结构校验能发现断边与不可达场景', () => {
    const { FormatSystem: F } = setup();
    const chapters = [
        { num: 1, parent: null, title: '开场', content: '他醒来。' },
        { num: 2, parent: 1, interactionResult: '推开门', title: '走廊', content: '门后是一片黑暗。' },
        { num: 3, parent: 99, title: '孤岛', content: '无人到达。' },
    ];
    const graph = F.chaptersToGraph(chapters, { title: '测试投影' });
    assert.equal(graph.scenes.length, 3);
    assert.equal(graph.edges.length, 1);
    assert.equal(graph.edges[0].kind, 'choice');
    assert.equal(graph.edges[0].label, '推开门');
    assert.equal(F.reachableSceneIds(graph).has('ch3'), false);

    const issues = F.validateGraph(graph);
    assert.ok(issues.some(issue => issue.code === 'SCENE_UNREACHABLE'));
    const broken = Object.assign({}, graph, {
        edges: graph.edges.concat([{ id: 'e-broken', from: 'ch1', to: 'ch404', kind: 'next' }]),
    });
    assert.ok(F.validateGraph(broken).some(issue => issue.code === 'EDGE_DANGLING'));
    assert.deepEqual(F.mainlineScenes(graph).map(scene => scene.id), ['ch1', 'ch2']);
});

test('六形态审计与发布门禁给出可解释结果', () => {
    const { FormatSystem: F } = setup();
    const chapters = [
        { num: 1, parent: null, title: '开场', content: '“你醒了。”\n窗外的雨没有停。' },
        { num: 2, parent: 1, interactionResult: '起身', title: '走廊', content: '他走进走廊。' },
    ];
    const graph = F.chaptersToGraph(chapters);
    const profiles = F.defaultFormatProfiles();
    const audit = F.auditChapterFormats(graph, [], profiles);
    assert.deepEqual(Object.keys(audit), F.FORMAT_IDS);
    for (const id of F.FORMAT_IDS) {
        assert.equal(typeof audit[id].score, 'number');
        assert.ok(audit[id].score >= 0 && audit[id].score <= 100);
        assert.ok(Array.isArray(audit[id].checks));
        assert.ok(audit[id].checks.length > 0);
    }
    assert.ok(audit.text.checks.some(check => check.id === 'body'));

    const quality = F.analyzeFormatQuality(graph, [], profiles);
    assert.equal(quality.text.dimensions.length, 4);
    assert.ok(Array.isArray(quality.text.findings));
    assert.equal(typeof quality.text.score, 'number');

    const policies = {};
    for (const id of F.FORMAT_IDS) policies[id] = profiles[id].gate;
    const gate = F.evaluateFormatGate(audit, { policies });
    assert.equal(gate.items.length, 6);
    assert.ok(gate.blocked.includes('galgame'));
    assert.ok(gate.repairs.length > 0);
    assert.ok(gate.repairs.every(step => typeof step.repair === 'string' && step.repair.length > 0));
});

test('门禁未通过项可折叠成串行结构→并行内容/素材→复检的补齐计划', () => {
    const { FormatSystem: F } = setup();
    const chapters = [
        { num: 1, parent: null, title: '开场', content: '“你好。”' },
        { num: 2, parent: 1, interactionResult: '走', title: '走廊', content: '他走过去。' },
    ];
    const graph = F.chaptersToGraph(chapters);
    const profiles = F.defaultFormatProfiles();
    const audit = F.auditChapterFormats(graph, [], profiles);
    const policies = {};
    for (const id of F.FORMAT_IDS) policies[id] = profiles[id].gate;
    const gate = F.evaluateFormatGate(audit, { policies });
    const item = gate.items.find(entry => entry.format === 'galgame');
    const plan = F.buildFormatRepairPlan(audit.galgame, item);
    assert.equal(plan.format, 'galgame');
    assert.ok(plan.tasks.length > 0);
    assert.ok(plan.stages.some(stage => stage.id === 'media' && stage.mode === 'parallel'));
    assert.ok(plan.stages.some(stage => stage.id === 'review' && stage.mode === 'serial'));
    assert.ok(plan.tasks.every(task => task.acceptance && task.action));
    assert.ok(plan.criticalPath.some(id => id.includes('review')));

    const passed = F.buildFormatRepairPlan(
        Object.assign({}, audit.galgame, { score: 100 }),
        { passed: true, reasons: [], minScore: 80, allowedStatuses: ['ready'], score: 100 },
    );
    assert.equal(passed.tasks.length, 0);
    assert.ok(passed.summary.includes('无需补齐'));
});

test('规格快照可在本机存储中往返', () => {
    const { FormatSystem: F, sandbox } = setup();
    const profiles = F.defaultFormatProfiles();
    profiles.text.quality = 'high';
    profiles.text.values.fontSize = 19;
    assert.equal(F.saveProfiles(profiles), true);
    assert.ok(sandbox.localStorage.getItem(F.PROFILE_STORAGE_KEY));
    const loaded = F.loadProfiles();
    assert.equal(loaded.text.quality, 'high');
    assert.equal(loaded.text.values.fontSize, 19);
    assert.equal(loaded.video.quality, 'standard');
});
