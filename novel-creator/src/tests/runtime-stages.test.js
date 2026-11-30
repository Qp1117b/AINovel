'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const { RuntimeStages: R, FormatSystem: F } = loadModules(['formats.js', 'runtime-stages.js']);

test('台词解析识别角色前缀、引号旁白与 URL', () => {
    const lines = R.parseLines('林雨：我们走吧。\n“窗外下着雨。”\nhttps://example.com/a');
    assert.equal(lines[0].speaker, '林雨');
    assert.equal(lines[0].narrative, false);
    assert.equal(lines[1].speaker, '旁白');
    assert.equal(lines[1].text, '窗外下着雨。');
    assert.equal(lines[2].narrative, true);
});

test('演出指令解析覆盖立绘/等待/闪白与未知告警', () => {
    const parsed = R.parseBeats('[bg]\n[立绘 1,2]\n[wait 800]\n[flash]\n[unknown]\n他推开门。');
    assert.equal(parsed.beats.length, 6);
    assert.deepEqual(parsed.beats[1].directive.figures, [1, 2]);
    assert.equal(parsed.beats[2].directive.ms, 800);
    assert.equal(parsed.beats[3].directive.type, 'flash');
    assert.equal(parsed.warnings.length, 1);
    assert.ok(parsed.warnings[0].includes('unknown'));
});

test('舞台计划从故事图与媒体里挑出背景/CG/立绘/BGM', () => {
    const graph = F.chaptersToGraph([
        {
            num: 1,
            parent: null,
            title: '雨夜',
            content: '林雨：我们走吧。\n[cg]\n她回头看了一眼。',
            media: [
                { id: 'bg', kind: 'image', role: 'background', prompt: '雨夜房间' },
                { id: 'cg', kind: 'image', role: 'cg', prompt: '高潮 CG' },
                { id: 'st', kind: 'image', role: 'standing' },
                { id: 'bgm', kind: 'audio', role: 'bgm' },
            ],
        },
        { num: 2, parent: null, title: '结局', content: '结束。' },
    ]);
    const plan = R.buildGalgameStagePlan(graph, []);
    assert.equal(plan.scenes.length, 2);
    assert.equal(plan.scenes[0].background.id, 'bg');
    assert.equal(plan.scenes[0].cg.id, 'cg');
    assert.equal(plan.scenes[1].cg, null);
    assert.equal(plan.cgGallery.length, 1);
    assert.equal(plan.cgGallery[0].caption, '高潮 CG');
    assert.equal(plan.endings.length, 2);
});

test('时间线把指令折叠成逐句舞台状态，音效缺失只告警', () => {
    const scene = {
        sceneId: 'ch1',
        background: { id: 'bg' },
        figures: [{ id: 'f1' }, { id: 'f2' }],
        bgm: { id: 'bgm' },
        sfx: [{ id: 'door', prompt: '开门声' }],
        beats: [
            { index: 1, kind: 'line', line: { speaker: 'A', text: '第一句', narrative: false }, raw: 'A：第一句' },
            { index: 2, kind: 'directive', directive: { type: 'hide', raw: '[hide]' }, raw: '[hide]' },
            { index: 3, kind: 'directive', directive: { type: 'se', value: 'door', raw: '[se door]' }, raw: '[se door]' },
            { index: 4, kind: 'line', line: { speaker: 'B', text: '第二句', narrative: false }, raw: 'B：第二句' },
            { index: 5, kind: 'directive', directive: { type: 'se', value: 'missing', raw: '[se missing]' }, raw: '[se missing]' },
        ],
    };
    const timeline = R.buildGalgameTimeline(scene);
    assert.equal(timeline.entries.length, 2);
    assert.deepEqual(timeline.entries[0].figures, [1, 2]);
    assert.equal(timeline.entries[0].voice, false);
    assert.deepEqual(timeline.entries[1].figures, []);
    assert.equal(timeline.entries[1].sfx[0].id, 'door');
    assert.equal(timeline.warnings.length, 1);
    assert.ok(timeline.warnings[0].includes('missing'));
});

test('分镜调度叠加逐镜覆盖，并对非法值回退', () => {
    const graph = F.chaptersToGraph([
        { num: 1, parent: null, title: 'A', content: '第一镜的内容。' },
        { num: 2, parent: null, title: 'B', content: '第二镜的内容。' },
    ]);
    const shots = R.buildShots(graph, { secondsPerShot: 6 });
    assert.equal(shots.length, 2);
    assert.equal(shots[0].duration, 6);
    const directions = R.normalizeDirections([
        { sceneId: 'ch1', duration: 4, size: 'close', move: 'push', transition: 'fade' },
        { sceneId: 'ch2', duration: -5, size: 'nope', move: 'nope', transition: 'nope' },
        { sceneId: 'unknown', duration: 3 },
    ], ['ch1', 'ch2']);
    assert.equal(Object.keys(directions).length, 2);
    const directed = R.applyDirections(shots, directions);
    assert.equal(directed[0].move, 'push');
    assert.equal(directed[0].transition, 'fade');
    assert.equal(directed[1].size, 'medium');
    assert.equal(directed[1].duration, 6);
});

test('字幕按字数据分时长，两行不把标点留在行首，SRT 可导出', () => {
    const cues = R.buildSubtitleCues([
        { index: 0, sceneId: 'ch1', title: 'A', text: '“你好。”\n他推开门。', duration: 10 },
        { index: 1, sceneId: 'ch2', title: 'B', text: '再见。', duration: 5 },
    ], { maxChars: 12, maxLineChars: 6 });
    assert.ok(cues.length >= 2);
    assert.ok(cues[0].start >= 0);
    assert.ok(cues[0].end <= 10.001);
    assert.ok(cues.every(cue => cue.lines.length <= 2));
    assert.equal(R.subtitleAt(cues, -1), null);
    assert.equal(R.subtitleAt(cues, 0), cues[0]);
    assert.equal(R.subtitleAt(cues, 999), cues[cues.length - 1]);
    const srt = R.srtOf(cues);
    assert.ok(srt.includes('-->'));
    assert.ok(srt.includes('00:00:00,000'));
});

test('字幕轮转空输入安全', () => {
    assert.deepEqual(R.splitSubtitleText(''), []);
    assert.deepEqual(R.wrapSubtitleLines('', 6), ['']);
    assert.deepEqual(R.buildSubtitleCues([], {}), []);
    assert.equal(R.subtitleAt([], 0), null);
    assert.equal(R.srtOf([]), '');
});
