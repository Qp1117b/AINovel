'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const {
    FormatSystem: F,
    GameRuntime: G,
    GodotExport: E,
} = loadModules(['formats.js', 'game-runtime.js', 'godot-export.js']);

function sampleGame() {
    return G.buildGameGraph(F.chaptersToGraph([
        {
            num: 1, title: '入口', parent: null,
            content: '你站在门口。\n- 推门 [if 勇气 >= 2] [set 勇气 += 1] -> ch2',
        },
        { num: 2, title: '门后', parent: 1, content: '【结局：天亮】' },
    ]), { title: '测试游戏', variables: { 勇气: 1 } });
}

test('AST 编译成 GDScript 表达式', () => {
    const ast = G.parseCondition('勇气 >= 2 || flag == 1').ast;
    const code = E.gdExpr(ast);
    assert.ok(code.includes('state["vars"].get("勇气", 0)') && code.includes('>=') && code.includes('2'));
    assert.ok(code.includes(' or '));

    const roll = E.gdExpr(G.parseCondition('roll(6) + 1').ast);
    assert.ok(roll.includes('randi() % 6 + 1'));

    const maxExpr = E.gdExpr(G.parseCondition('max(1, 2, 3)').ast);
    assert.ok(maxExpr.includes('max(max(1, 2), 3)'));
});

test('效果编译成 GDScript 赋值语句', () => {
    const assign = G.parseEffect('set 金币 += 10');
    const statement = E.gdEffectStatement(assign);
    assert.ok(statement.includes('state["vars"]["金币"]'));
    assert.ok(statement.includes('+ (10)'));

    const give = E.gdEffectStatement(G.parseEffect('give 钥匙'));
    assert.ok(give.includes('inventory'));
    assert.ok(give.includes('append'));
});

test('导出包含完整 Godot 4 项目骨架', () => {
    const result = E.exportGodot(sampleGame(), {
        title: '测试游戏',
        profile: { width: 1920, height: 1080, targetFps: 60, engine: 'godot' },
    });

    assert.deepEqual(Object.keys(result.files).sort(), [
        'README.md', 'assets/README.md', 'data/story.json', 'project.godot', 'scenes/Game.tscn', 'scripts/Game.gd',
    ].sort());
    assert.equal(result.sceneCount, 2);
    assert.equal(result.choiceCount, 1);

    const project = result.files['project.godot'];
    assert.ok(project.includes('config_version=5'));
    assert.ok(project.includes('run/main_scene="res://scenes/Game.tscn"'));
    assert.ok(project.includes('window/size/viewport_width=1920'));
    assert.ok(project.includes('common/physics_ticks_per_second=60'));

    const tscn = result.files['scenes/Game.tscn'];
    assert.ok(tscn.includes('[gd_scene'));
    assert.ok(tscn.includes('res://scripts/Game.gd'));
    assert.ok(tscn.includes('[node name="Choices"'));
    assert.ok(tscn.includes('[node name="NextButton"'));
});

test('GDScript 状态机包含条件与效果，且没有 JS 残留', () => {
    const result = E.exportGodot(sampleGame(), { title: '测试游戏' });
    const gd = result.files['scripts/Game.gd'];
    assert.ok(gd.startsWith('#'));
    assert.ok(gd.includes('extends Control'));
    assert.ok(gd.includes('const STORY := {'));
    assert.ok(gd.includes('func check_condition'));
    assert.ok(gd.includes('>=') && gd.includes('2'));
    assert.ok(gd.includes('+ (1)'));
    assert.ok(gd.includes('func apply_effects'));
    assert.ok(gd.includes('func save_game'));
    assert.ok(gd.includes('func load_game'));
    assert.ok(!gd.includes('undefined'));
    assert.ok(!gd.includes('[object Object]'));
    assert.ok(!gd.includes('NaN'));
});

test('story.json 可被解析，包含场景/选项/变量', () => {
    const result = E.exportGodot(sampleGame(), { title: '测试游戏' });
    const story = JSON.parse(result.files['data/story.json']);
    assert.equal(story.title, '测试游戏');
    assert.equal(Object.keys(story.scenes).length, 2);
    assert.equal(story.choices.length, 1);
    assert.ok(story.choices[0].condition.includes('>=') && story.choices[0].condition.includes('2'));
    assert.ok(story.choices[0].effects.some(effect => effect.includes('勇气')));
    assert.ok(story.variables.includes('勇气'));
    assert.equal(story.initialVars.勇气, 1);
});

test('结局场景给出导出提醒', () => {
    const result = E.exportGodot(sampleGame(), {});
    assert.ok(result.warnings.some(warning => warning.includes('结局')));
});

test('字符串转义能安全写入 GDScript 与 tscn', () => {
    const code = E.gdExpr(G.parseCondition('"a\\"b" == "a\\"b"').ast);
    assert.ok(code.includes('\\"'));
    const gd = E.exportGodot({ scenes: [], start: '' }, { title: '引号"标题' }).files['scripts/Game.gd'];
    assert.ok(!gd.includes('undefined'));
});

test('空游戏图也能导出可打开的项目', () => {
    const result = E.exportGodot({}, { title: '空项目' });
    assert.equal(result.sceneCount, 0);
    assert.equal(result.choiceCount, 0);
    assert.ok(result.files['project.godot'].includes('空项目'));
    assert.ok(result.files['scripts/Game.gd'].includes('func _ready'));
});
