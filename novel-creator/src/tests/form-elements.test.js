'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const { FormatSystem: F, FormElements: E } = loadModules(['formats.js', 'form-elements.js']);

function scene(num, parent, text, media, interactionResult) {
    return {
        num,
        parent,
        title: `场景${num}`,
        interactionResult,
        content: text,
        media,
    };
}

function buildRichGraph() {
    const chapters = [
        scene(1, null, '“你醒了。”窗外的雨没有停。远处传来低沉的雷声。“是谁在屋里？”他低声问。他坐起身，发现灯还亮着。', [
            { id: 'bg1', kind: 'image', role: 'background', prompt: '雨夜房间' },
            { id: 'st1', kind: 'image', role: 'standing', prompt: '主角立绘' },
            { id: 'v1', kind: 'audio', role: 'voice' },
        ]),
        scene(2, 1, '“我们走吧。”他推开走廊的门。空气里有潮湿的味道。“别出声，快走。”她拉住他。墙上的时钟停在三点。', [
            { id: 'bg2', kind: 'image', role: 'background', prompt: '走廊' },
            { id: 'st2', kind: 'image', role: 'standing', prompt: '同伴立绘' },
            { id: 'bgm', kind: 'audio', role: 'bgm' },
        ], '推门'),
        scene(3, 2, '“再见。”雨终于停了。他站在门口，看着天边发白。“我明白了，谢谢。”他说。手里还攥着那封信。', [
            { id: 'bg3', kind: 'image', role: 'background', prompt: '黎明' },
        ]),
        scene(4, 1, '“我留下。”她坐回椅子上。钟声敲了三下。“再等一会儿。”她摇头。房间重新安静下来。', [
            { id: 'bg4', kind: 'image', role: 'background', prompt: '房间' },
        ], '留下'),
    ];
    const graph = F.chaptersToGraph(chapters, {
        variables: [{ id: 'trust', name: 'trust' }],
    });
    graph.edges[0].condition = 'trust > 0';
    graph.edges[0].effects = [{ variable: 'trust', value: 1 }];
    return graph;
}

test('要素上下文汇总场景、媒体、变量与文本度量', () => {
    const graph = buildRichGraph();
    const ctx = E.collectContext(graph, [], F.defaultFormatProfiles().text);
    assert.equal(ctx.sceneCount, 4);
    assert.equal(ctx.images.length, 6);
    assert.equal(ctx.audios.length, 2);
    assert.equal(ctx.choices.length, 2);
    assert.equal(ctx.conditionalEdges.length, 1);
    assert.ok(ctx.totalChars > 100);
    assert.ok(ctx.prose.dialogueRatio > 0);
});

test('六个形态都能给出要素分与可解释缺口', () => {
    const graph = buildRichGraph();
    const profiles = F.defaultFormatProfiles();
    for (const form of E.ORDER) {
        const report = E.evaluate(form, graph, [], profiles[form]);
        assert.ok(report, form);
        assert.equal(typeof report.score, 'number');
        assert.ok(report.elements.length > 0);
        assert.ok(Array.isArray(report.gaps));
        assert.ok(report.elements.every(item => item.status && item.label && item.detail));
    }
});

test('空内容会明确缺正文、插图、选择等要素', () => {
    const graph = F.chaptersToGraph([{ num: 1, parent: null, title: '', content: '' }]);
    const profiles = F.defaultFormatProfiles();
    const text = E.evaluate('text', graph, [], profiles.text);
    assert.equal(text.ready, false);
    assert.ok(text.gaps.some(gap => gap.id === 'body'));
    const illustrated = E.evaluate('illustrated', graph, [], profiles.illustrated);
    assert.ok(illustrated.gaps.some(gap => gap.id === 'image'));
    const interactive = E.evaluate('interactive', graph, [], profiles.interactive);
    assert.ok(interactive.gaps.some(gap => gap.id === 'choice'));
});

test('齐备的内容在六形态矩阵里全部标记就绪', () => {
    const graph = buildRichGraph();
    const profiles = F.defaultFormatProfiles();
    const matrix = E.alignmentMatrix(graph, [], profiles);
    assert.equal(matrix.length, 6);
    assert.deepEqual(matrix.map(row => row.form), E.ORDER);
    for (const row of matrix) {
        assert.equal(row.ready, true, `${row.form}: ${row.missing.join('、')}`);
        assert.equal(row.missing.length, 0);
    }
});

test('补齐清单去重并按失败优先排序', () => {
    const graph = buildRichGraph();
    const profiles = F.defaultFormatProfiles();
    const reports = E.ORDER.map(form => E.evaluate(form, graph, [], profiles[form]));
    const plan = E.repairPlan(reports);
    const keys = plan.map(item => `${item.id}:${item.repair}`);
    assert.equal(new Set(keys).size, keys.length);
    for (let i = 1; i < plan.length; i++) {
        assert.ok(plan[i - 1].priority <= plan[i].priority);
    }
    assert.deepEqual(E.repairPlan(reports, 1).length, Math.min(1, plan.length));
});
