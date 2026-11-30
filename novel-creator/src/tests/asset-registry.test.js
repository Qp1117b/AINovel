'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const {
    AssetRegistry: R,
    ContentQuality: Q,
    FormatSystem: F,
} = loadModules(['asset-registry.js', 'formats.js', 'runtime-stages.js', 'game-runtime.js', 'content-quality.js']);

test('登记 / 更新 / 查询 / 删除资产索引', () => {
    R.clear();
    assert.equal(R.link('audio-1', { kind: 'audio', role: 'voice', chapter: 2, sceneId: 'ch2', label: '甲', prompt: '你好' }), true);
    assert.equal(R.link('video-1', { kind: 'video', role: 'clip', chapter: 2, sceneId: 'ch2', label: '镜头 1' }), true);
    assert.equal(R.link('audio-1', { label: '甲（修订）', role: 'voice' }), true);

    const entries = R.list();
    assert.equal(entries.length, 2);
    assert.equal(entries.find(item => item.id === 'audio-1').label, '甲（修订）');
    assert.equal(R.forChapter(2).length, 2);
    assert.equal(R.forScene('ch2').length, 2);
    assert.equal(R.forChapter(9).length, 0);

    assert.equal(R.unlink('video-1'), true);
    assert.equal(R.list().length, 1);
    R.clear();
    assert.equal(R.list().length, 0);
});

test('toMedia 输出 FormatSystem 可用的媒体形状', () => {
    R.clear();
    R.link('audio-9', {
        kind: 'audio', role: 'voice', chapter: 3, sceneId: 'ch3',
        label: '乙：走吧', prompt: '走吧', url: '', registeredAt: 12345,
    });
    const media = R.toMedia();
    assert.equal(media.length, 1);
    assert.equal(media[0].id, 'audio-9');
    assert.equal(media[0].kind, 'audio');
    assert.equal(media[0].role, 'voice');
    assert.equal(media[0].url, 'idb:audio-9');
    assert.equal(media[0].prompt, '走吧');
    assert.equal(media[0].metadata.source, 'asset-registry');
    assert.equal(media[0].metadata.sceneId, 'ch3');
});

test('summary 给出分类计数与章节列表', () => {
    R.clear();
    R.link('a1', { kind: 'audio', role: 'voice', chapter: 1 });
    R.link('a2', { kind: 'audio', role: 'voice', chapter: 2 });
    R.link('v1', { kind: 'video', role: 'clip', chapter: 1 });
    const summary = R.summary();
    assert.equal(summary.total, 3);
    assert.deepEqual(summary.byKind, { audio: 2, video: 1 });
    assert.deepEqual(summary.chapters, [1, 2]);
});

test('ContentQuality 默认把登记资产计入质量证据，可用 registry:false 关闭', () => {
    R.clear();
    const chapters = [{ num: 1, title: '雨夜', content: '甲：「你来了。」' }];
    const before = Q.collectAssets(chapters, { registry: false });
    R.link('v-quality', { kind: 'video', role: 'clip', chapter: 1, sceneId: 'ch1', label: '镜头 1' });
    const after = Q.collectAssets(chapters);
    assert.equal(after.length, before.length + 1);
    assert.ok(after.some(asset => asset.id === 'v-quality' && asset.role === 'clip'));

    const report = Q.analyze('video', chapters, F.loadProfiles());
    assert.ok(report.artifacts.assets >= after.length);
    assert.equal(report.source, 'content-quality');
});

test('非法登记项被忽略', () => {
    R.clear();
    assert.equal(R.link('', { kind: 'audio' }), false);
    assert.equal(R.link('a1', null), true);
    assert.equal(R.list().length, 1);
    assert.equal(R.list()[0].kind, 'image');
});
