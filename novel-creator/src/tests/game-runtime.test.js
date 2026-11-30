'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const { GameRuntime: G, FormatSystem: F } = loadModules(['formats.js', 'game-runtime.js']);

function makeStory() {
    return F.chaptersToGraph([
        {
            num: 1,
            parent: null,
            title: '雨夜',
            content: [
                '雨下得很大。',
                '【选项】',
                '- 推开门 -> ch2',
                '- 留在原地 [if 勇气 >= 2] -> ch3',
                '- 转身离开 [set 勇气 += 1] -> end:雨停',
                '[set 基础 = 1]',
                '[give 钥匙]',
            ].join('\n'),
        },
        { num: 2, parent: 1, title: '门后', content: '【结局：天亮】' },
        { num: 3, parent: 1, title: '等待', content: '什么也没发生。' },
    ]);
}

test('条件表达式支持优先级、括号、物品与骰子', () => {
    const parsed = G.parseCondition('勇气 >= 2 && (has("钥匙") || d20 > 10)');
    assert.equal(parsed.ok, true);
    const ctx = {
        vars: { 勇气: 3 },
        inventory: { has: (key) => key === '钥匙' },
        visited: { has: () => false },
        luck: 'lucky',
    };
    assert.equal(G.evaluateCondition(parsed, ctx), true);
    assert.equal(G.evaluateCondition(G.parseCondition('勇气 - 1 * 2 == 1'), ctx), true);
    assert.equal(G.evaluateCondition(G.parseCondition('!has("钥匙")'), ctx), false);
    assert.equal(G.evaluateCondition(G.parseCondition('d20 >= 20'), ctx), true);
    assert.equal(G.evaluateCondition(G.parseCondition('d20 >= 20'), { ...ctx, luck: 'unlucky' }), false);
});

test('赋值与物品指令可解析并执行', () => {
    const state = { vars: { 勇气: 1 }, inventory: [], visited: [], steps: 0 };
    const plus = G.parseEffect('勇气 += 2');
    const assign = G.parseEffect('set 金币 = 10');
    const give = G.parseEffect('give 钥匙');
    const take = G.parseEffect('take 钥匙');
    assert.equal(plus.type, 'assign');
    assert.equal(assign.type, 'assign');
    assert.equal(give.type, 'give');
    assert.equal(take.type, 'take');
    G.applyEffects(state, [plus, assign, give]);
    assert.equal(state.vars.勇气, 3);
    assert.equal(state.vars.金币, 10);
    assert.deepEqual(state.inventory, ['钥匙']);
    G.applyEffects(state, [take]);
    assert.deepEqual(state.inventory, []);
});

test('章节正文解析出选项、条件、入口效果与结局', () => {
    const warnings = [];
    const scene = G.parseScene({
        id: 'ch1',
        title: '雨夜',
        content: [
            '雨下得很大。',
            '【选项】',
            '- 推开门 -> ch2',
            '- 留在原地 [if 勇气 >= 2] -> ch3 [set 勇气 += 1]',
            '[set 勇气 = 1]',
            '[unknown]',
        ].join('\n'),
    }, warnings);
    assert.deepEqual(scene.prose, ['雨下得很大。']);
    assert.equal(scene.choices.length, 2);
    assert.equal(scene.choices[1].conditionRaw, '(勇气 >= 2)');
    assert.equal(scene.choices[1].effects[0].key, '勇气');
    assert.equal(scene.entryEffects.length, 1);
    assert.equal(warnings.length, 1);
    assert.ok(warnings[0].includes('unknown'));
});

test('游戏图解析目标（id / 标题 / 数字）并补线性继续', () => {
    const graph = F.chaptersToGraph([
        { num: 1, parent: null, title: '起点', content: '- 去门后 -> 门后\n- 去等待 -> 3' },
        { num: 2, parent: 1, title: '门后', content: '到了。' },
        { num: 3, parent: 1, title: '等待', content: '继续。' },
        { num: 4, parent: 3, title: '收束', content: '结束。' },
    ]);
    const game = G.buildGameGraph(graph, { title: '测试作品' });
    assert.equal(game.title, '测试作品');
    assert.equal(game.start, 'ch1');
    assert.equal(game.scenes[0].choices[0].targetId, 'ch2');
    assert.equal(game.scenes[0].choices[1].targetId, 'ch3');
    const wait = game.scenes.find((scene) => scene.id === 'ch3');
    assert.equal(wait.choices.length, 1);
    assert.equal(wait.choices[0].targetId, 'ch4');
    assert.equal(game.warnings.length, 0);
    assert.equal(game.vars.勇气, undefined);
});

test('未知目标会标记 unresolved 并给出告警', () => {
    const graph = F.chaptersToGraph([
        { num: 1, parent: null, title: '起点', content: '- 去不存在 -> 不存在' },
    ]);
    const game = G.buildGameGraph(graph);
    assert.equal(game.scenes[0].choices[0].unresolved, true);
    assert.equal(game.warnings.length, 1);
    assert.ok(game.warnings[0].includes('不存在'));
});

test('结构分析识别不可达、死路、断链与环', () => {
    const graph = {
        entrySceneId: 'a',
        scenes: [
            { id: 'a', title: 'A', content: '- 去 B -> b' },
            { id: 'b', title: 'B', content: '- 回 A -> a' },
            { id: 'c', title: 'C', content: '孤立场景。' },
            { id: 'd', title: 'D', content: '- 断链 -> nowhere' },
        ],
        edges: [],
    };
    const game = G.buildGameGraph(graph);
    const report = G.analyze(game);
    assert.ok(report.unreachable.includes('c'));
    assert.ok(report.unreachable.includes('d'));
    assert.equal(report.dangling.length, 1);
    assert.ok(report.deadEnds.includes('c'));
    assert.ok(report.loops.length >= 1);
    assert.equal(report.ok, false);
});

test('路径模拟找出可达结局并报告缺失结局', () => {
    const game = G.buildGameGraph(makeStory(), { variables: { 勇气: 0 } });
    const low = G.simulate(game, { luck: 'seeded' });
    assert.deepEqual(low.endingsFound.slice().sort(), ['天亮', '雨停'].sort());
    assert.deepEqual(low.endingsMissing, []);
    assert.ok(low.paths.length >= 2);

    const gated = G.buildGameGraph(makeStory(), { variables: { 勇气: 5 } });
    const high = G.simulate(gated, { luck: 'seeded' });
    assert.ok(high.paths.some((path) => path[path.length - 1] === 'DEAD_END'));
});

test('单步推进遵循条件、应用效果并进入结局', () => {
    const game = G.buildGameGraph(makeStory(), { variables: { 勇气: 0 } });
    const state = G.initialState(game);
    assert.equal(state.vars.勇气, 0);
    assert.equal(state.vars.基础, 1);
    assert.deepEqual(state.inventory, ['钥匙']);
    assert.deepEqual(state.visited, [game.start]);

    const list = G.availableChoices(game, state);
    assert.equal(list[1].enabled, false);
    assert.throws(() => G.step(game, state, 1), /条件不满足/);

    const next = G.step(game, state, 2);
    assert.equal(next.endingLabel, '雨停');
    assert.equal(next.vars.勇气, 1);
    assert.equal(next.steps, 1);
});

test('存档可往返并通过版本与作品校验', () => {
    const game = G.buildGameGraph(makeStory());
    const state = G.initialState(game);
    state.vars.勇气 = 4;
    const save = G.createSave(game, state, { label: '手动存档', now: 1700000000000 });
    assert.equal(save.version, G.SAVE_VERSION);
    assert.equal(save.label, '手动存档');
    const restored = G.loadSave(JSON.parse(JSON.stringify(save)), game);
    assert.equal(restored.vars.勇气, 4);
    assert.equal(restored.sceneId, game.start);

    const broken = JSON.parse(JSON.stringify(save));
    broken.version = 99;
    assert.equal(G.validateSave(broken, game).ok, false);
    assert.throws(() => G.loadSave(broken, game), /版本/);

    const wrongGame = G.buildGameGraph(makeStory(), { title: '别的作品' });
    wrongGame.id = 'another';
    assert.equal(G.validateSave(save, wrongGame).ok, false);
});

test('独立 HTML 单文件可玩且转义脚本闭合', () => {
    const game = G.buildGameGraph(makeStory(), { title: '雨夜 </script><b>x</b>' });
    const html = G.exportPlayableHtml(game, { saveSlots: 3, showVariables: true, choiceLayout: 'grid' });
    assert.ok(html.startsWith('<!DOCTYPE html>'));
    assert.ok(html.includes('nc-play-'));
    assert.ok(html.includes('data-choice'));
    assert.ok(html.includes('推开门'));
    assert.ok(html.includes('\\u003c/script>'));
    assert.ok(!html.includes('</script><b>'));
    assert.ok(html.includes('archive') === false);
    assert.ok(html.includes('grid'));
});

test('导出的 HTML 在最小 DOM 里能开始并走通选项', () => {
    const vm = require('node:vm');
    const game = G.buildGameGraph(F.chaptersToGraph([
        { num: 1, parent: null, title: '雨夜', content: '雨下得很大。\n- 推开门 -> ch2\n- 留在原地 [if 勇气 >= 2] -> end:雨停' },
        { num: 2, parent: 1, title: '门后', content: '【结局：天亮】' },
    ]), { variables: { 勇气: 1 } });
    const html = G.exportPlayableHtml(game, { saveSlots: 2 });
    const script = /<script>([\s\S]*)<\/script>/.exec(html)[1];

    const listeners = {};
    const app = { innerHTML: '', addEventListener: (type, fn) => { listeners[type] = fn; } };
    const notice = { textContent: '', className: '' };
    const sandbox = {
        document: { getElementById: (id) => (id === 'app' ? app : notice) },
        localStorage: { getItem: () => null, setItem: () => {} },
        setTimeout: (fn) => 0,
        clearTimeout: () => {},
        console,
    };
    vm.runInNewContext(script, sandbox);

    assert.ok(app.innerHTML.includes('雨下得很大。'));
    assert.ok(app.innerHTML.includes('推开门'));
    assert.ok(app.innerHTML.includes('disabled'));

    const click = (attrs) => {
        const target = {
            getAttribute: (name) => (name in attrs ? attrs[name] : null),
            closest: () => target,
        };
        listeners.click({ target });
    };
    click({ 'data-choice': '0' });
    assert.ok(app.innerHTML.includes('结局：天亮'));
    assert.ok(app.innerHTML.includes('重新开始'));

    click({ 'data-action': 'restart' });
    assert.ok(app.innerHTML.includes('雨下得很大。'));
});

test('空故事与空输入安全', () => {
    const empty = G.buildGameGraph({ scenes: [], edges: [] });
    assert.equal(empty.start, null);
    const report = G.analyze(empty);
    assert.equal(report.sceneCount, 0);
    assert.equal(report.ok, false);
    const sim = G.simulate(empty, {});
    assert.deepEqual(sim.paths, []);
    assert.equal(G.parseCondition('').ok, true);
    assert.equal(G.evaluateCondition(null, { vars: {} }), true);
});
