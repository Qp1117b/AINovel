'use strict';

const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { loadModules } = require('./helpers');

const {
    FormatSystem: F,
    RuntimeStages: R,
    StageExport: S,
} = loadModules(['formats.js', 'runtime-stages.js', 'stage-export.js']);

function galgameData() {
    const graph = F.chaptersToGraph([
        {
            num: 1, title: '雨夜', parent: null,
            content: '[bg:雨夜]\n[voice:甲:你好]\n甲：「你好，来了就好。」',
        },
        { num: 2, title: '门后', parent: 1, interactionResult: '推门' },
    ], { treatParentAsChoice: true });
    const plan = R.buildGalgameStagePlan(graph, []);
    const timelines = plan.scenes.map(scene => ({
        sceneId: scene.sceneId,
        entries: R.buildGalgameTimeline(scene).entries,
    }));
    return { graph, plan, timelines };
}

test('Galgame HTML 内嵌同一份时间线数据并应用形态设置', () => {
    const { graph, plan, timelines } = galgameData();
    const html = S.galgameHtml(plan, timelines, {
        graph,
        title: '<b>标题</b>',
        profile: { textSpeed: 20, dialogueOpacity: 0.9, renderMode: 'webgl', transition: 'slide' },
    });

    assert.ok(html.includes('&lt;b&gt;标题&lt;/b&gt;'), '标题要转义');
    assert.ok(html.includes('window.__NC_GALGAME_DATA__ = {'));
    const embedded = /<script id="nc-galgame-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
    assert.ok(embedded, '找不到内嵌数据');
    const data = JSON.parse(embedded[1].replace(/\\u003c/g, '<').replace(/\\u003e/g, '>').replace(/\\u0026/g, '&'));
    assert.equal(data.scenes.length, 2);
    assert.equal(data.profile.textSpeed, 20);
    assert.equal(data.profile.dialogueOpacity, 0.9);
    assert.equal(data.profile.renderMode, 'webgl');
    assert.equal(data.profile.transition, 'slide');
    assert.equal(data.scenes[0].lines[0].speaker, '甲');
    assert.ok(data.scenes[0].lines[0].text.includes('你好'));
    assert.equal(data.scenes[0].choices[0].label, '推门');
    assert.ok(!html.includes('</script><b>'), '转义失败会提前闭合脚本');
});

test('导出的 Galgame HTML 在最小 DOM 里能播放并走选项', () => {
    const { graph, plan, timelines } = galgameData();
    const html = S.galgameHtml(plan, timelines, { graph, profile: { textSpeed: 20, dialogueOpacity: 0.9 } });
    const playerScript = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
    const embedded = JSON.parse(
        /<script id="nc-galgame-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html)[1]
            .replace(/\\u003c/g, '<').replace(/\\u003e/g, '>').replace(/\\u0026/g, '&')
    );

    const listeners = {};
    const app = { innerHTML: '', addEventListener: (type, fn) => { listeners[type] = fn; } };
    const saved = {};
    const win = {
        __NC_GALGAME_DATA__: embedded,
        localStorage: {
            getItem: (key) => (key in saved ? saved[key] : null),
            setItem: (key, value) => { saved[key] = value; },
        },
        addEventListener: () => {},
    };
    const sandbox = {
        window: win,
        document: { getElementById: (id) => (id === 'app' ? app : null) },
        setTimeout: () => 0,
        clearTimeout: () => {},
        console,
    };
    vm.runInNewContext(playerScript, sandbox);

    assert.ok(app.innerHTML.includes('你好，来了就好。'));
    const click = (attrs) => {
        listeners.click({
            target: {
                getAttribute: (name) => (name in attrs ? attrs[name] : null),
            },
        });
    };

    click({ 'data-action': 'next' });
    assert.ok(app.innerHTML.includes('推门'), '走完台词应显示选项');
    click({ 'data-choice': '0' });
    assert.ok(app.innerHTML.includes('门后'));

    click({ 'data-action': 'save' });
    assert.ok(Object.keys(saved).length > 0);
    click({ 'data-action': 'restart' });
    assert.ok(app.innerHTML.includes('雨夜'));
    click({ 'data-action': 'load' });
    assert.ok(app.innerHTML.includes('门后'));
});

test('视频交付包含镜头清单、SRT、concat 与 FFmpeg 命令', () => {
    const shots = [
        { index: 0, sceneId: 'ch1', title: '开场', duration: 8, size: 'medium', move: 'static', transition: 'fade', text: '雨下得很大。' },
        { index: 1, sceneId: 'ch2', title: '门后', duration: 6, size: 'close', move: 'push', transition: 'cut', text: '灯亮着。' },
    ];
    const cues = [
        { index: 0, shotIndex: 0, start: 0, end: 4, lines: ['雨下得很大'] },
        { index: 1, shotIndex: 1, start: 8, end: 12, lines: ['灯亮着'] },
    ];
    const pack = S.videoPackage(shots, cues, { fps: 30, title: '测试片' });

    assert.equal(pack.manifest.fps, 30);
    assert.equal(pack.manifest.shots.length, 2);
    assert.equal(pack.manifest.totalDuration, 14);
    assert.equal(pack.manifest.shots[1].cues[0].lines[0], '灯亮着');
    assert.ok(pack.srt.includes('00:00:00,000 --> 00:00:04,000'));
    assert.ok(pack.concat.includes("file 'shot-001.mp4'"));
    assert.ok(pack.concat.includes('duration 8'));
    assert.ok(pack.commands.includes('mov_text'));
    assert.ok(pack.csv.startsWith('shot,scene_id,title'));
    assert.deepEqual(Object.keys(pack.files).sort(), [
        'render.sh', 'shot-list.csv', 'shots.json', 'shots.txt', 'subtitles.srt',
    ]);
});

test('视频包对空镜头安全', () => {
    const pack = S.videoPackage([], [], {});
    assert.equal(pack.manifest.shots.length, 0);
    assert.equal(pack.concat, '');
    assert.equal(pack.srt, '');
});

test('导出数据里的尖括号不会破坏 script 标签', () => {
    const json = S.jsonForScript({ text: '<script>alert(1)</script>&' });
    assert.ok(json.includes('\\u003c'));
    assert.ok(!json.includes('</script>'));
    assert.ok(!json.includes('alert(1)</script>'));
});
