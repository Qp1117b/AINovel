'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const {
    FormatSystem: F,
    ContentQuality: Q,
} = loadModules(['formats.js', 'runtime-stages.js', 'game-runtime.js', 'content-quality.js']);

const chapters = [
    {
        num: 1,
        title: '雨夜',
        content: [
            '[bg:雨夜]',
            '[voice:甲:你来了]',
            '[figure:1]',
            '甲：「你来了。」',
            '<p>雨下得很大。</p>',
            '<img src="data:image/png;base64,AAA" alt="雨夜插图">',
        ].join('\n'),
        media: [{ url: 'img-standing-1', role: 'standing', prompt: '黑衣立绘' }],
    },
    {
        num: 2,
        title: '室内',
        content: ['[bg:室内]', '[cg:真相]', '甲：「走吧。」'].join('\n'),
        media: [],
    },
];

function profiles() {
    return F.loadProfiles();
}

test('从章节 media、HTML 图片与演出指令还原真实资产', () => {
    const assets = Q.collectAssets(chapters);
    const roles = assets.map(asset => asset.role);
    assert.ok(roles.includes('standing'));
    assert.ok(roles.includes('background'));
    assert.ok(roles.includes('voice'));
    assert.ok(roles.includes('cg'));
    assert.ok(assets.some(asset => asset.metadata && asset.metadata.source === 'html' && asset.prompt === '雨夜插图'));
    assert.ok(assets.some(asset => asset.metadata && asset.metadata.directive === true));
});

test('从工作流输出的 generatedImages JSON 还原图片', () => {
    const assets = Q.collectAssets([], {
        outputs: { variation: JSON.stringify([{ id: 'gen1', prompt: '背景：雨夜街道' }, { id: 'gen2', prompt: '立绘：女主' }]) },
    });
    assert.equal(assets.length, 2);
    assert.equal(assets[0].role, 'background');
    assert.equal(assets[1].role, 'standing');
});

test('Galgame 产物指标统计指令与台词', () => {
    const report = Q.analyze('galgame', chapters, profiles());
    const artifact = report.artifacts;
    assert.equal(artifact.directives.background, 2);
    assert.equal(artifact.directives.voice, 1);
    assert.equal(artifact.directives.figures, 1);
    assert.equal(artifact.directives.cg, 1);
    assert.ok(artifact.lines >= 2);
    assert.equal(report.source, 'content-quality');
});

test('视频产物指标来自真实镜头与字幕切分', () => {
    const report = Q.analyze('video', chapters, profiles());
    const artifact = report.artifacts;
    assert.ok(artifact.shots >= 2);
    assert.ok(artifact.cues >= artifact.shots);
    assert.ok(artifact.subtitleCoverage >= 1);
    assert.ok(artifact.totalDuration > 0);
    assert.ok(report.findings.some(item => item.id === 'content.video.multi-cue') || artifact.cues === artifact.shots);
});

test('互动/游戏产物指标来自真实游戏图分析', () => {
    const withChoices = [
        { num: 1, title: '入口', content: '你站在门口。' },
        { num: 2, title: '分支', parent: 1, interactionResult: '推门' },
    ];
    const report = Q.analyze('game', withChoices, profiles());
    const artifact = report.artifacts.game;
    assert.ok(artifact.scenes >= 2);
    assert.ok(artifact.choices >= 1);
    assert.ok(artifact.reachable >= 1);
    assert.equal(artifact.dangling, 0);
});

test('富文本统计图片、图注与标题层级', () => {
    const withHeading = [{ num: 1, title: '图册', content: '## 开场\n<img src="a.png" alt="有图注">\n<img src="b.png">' }];
    const report = Q.analyze('illustrated', withHeading, profiles());
    assert.equal(report.artifacts.images, 2);
    assert.equal(report.artifacts.captioned, 1);
    assert.equal(report.artifacts.headings, 1);
    assert.ok(report.findings.some(item => item.id === 'content.illustrated.no-alt'));
});

test('还原资产后质量审计分数不再被空媒体压低', () => {
    const graph = F.chaptersToGraph(chapters, {});
    const empty = F.auditChapterFormats(graph, [], profiles());
    const filled = F.auditChapterFormats(graph, Q.collectAssets(chapters), profiles());
    assert.ok(filled.illustrated.score >= empty.illustrated.score);
    assert.ok(filled.galgame.score >= empty.galgame.score);
    assert.ok(filled.video.score >= empty.video.score);
});

test('compare 覆盖六形态，repairQueue 按严重度排序', () => {
    const all = Q.compare(chapters, profiles());
    assert.deepEqual(Object.keys(all).sort(), [...F.FORMAT_IDS].sort());
    for (const id of F.FORMAT_IDS) {
        assert.equal(all[id].format, id);
        assert.ok(all[id].artifacts);
    }
    const queue = Q.repairQueue(all.video);
    if (queue.length > 1) {
        const rank = { error: 3, warn: 2, info: 1 };
        for (let index = 1; index < queue.length; index += 1) {
            assert.ok(rank[queue[index - 1].level] >= rank[queue[index].level]);
        }
    }
});

test('空输入安全，不抛异常', () => {
    const all = Q.compare([], profiles());
    assert.equal(all.galgame.artifacts.chapters, 0);
    assert.equal(all.video.artifacts.shots, 0);
    assert.deepEqual(Q.collectAssets(null), []);
    assert.deepEqual(Q.repairQueue(null), []);
});
