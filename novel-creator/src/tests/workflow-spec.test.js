'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const { WorkflowSpec: W } = loadModules(['workflow-spec.js']);

test('示例规范合法且能按拓扑分层', () => {
    const validation = W.validateSpec(W.EXAMPLE_SPEC);
    assert.equal(validation.ok, true, validation.errors.join('；'));
    assert.ok(validation.levels.length >= 4);
    assert.equal(validation.levels[0][0], 'outline');
    assert.deepEqual(validation.levels[1].sort(), ['characters', 'world']);
});

test('重复 id、悬空依赖、环形依赖都会被拦下', () => {
    const duplicate = W.validateSpec({
        stages: [{ id: 'a' }, { id: 'a' }],
    });
    assert.ok(duplicate.errors.some(error => error.includes('重复')));

    const dangling = W.validateSpec({
        stages: [{ id: 'a', dependsOn: ['missing'] }],
    });
    assert.ok(dangling.errors.some(error => error.includes('不存在')));

    const cycle = W.validateSpec({
        stages: [{ id: 'a', dependsOn: ['b'] }, { id: 'b', dependsOn: ['a'] }],
    });
    assert.ok(cycle.errors.some(error => error.includes('环形')));
});

test('map / reduce / switch / reuse 的模式约束', () => {
    const mapMissing = W.validateSpec({ stages: [{ id: 'm', mode: 'map' }] });
    assert.ok(mapMissing.errors.some(error => error.includes('items')));

    const reduceMissing = W.validateSpec({ stages: [{ id: 'r', mode: 'reduce' }] });
    assert.ok(reduceMissing.errors.some(error => error.includes('from')));

    const switchMissing = W.validateSpec({ stages: [{ id: 's', mode: 'switch' }] });
    assert.ok(switchMissing.errors.some(error => error.includes('cases')));

    const reuseMissing = W.validateSpec({ stages: [{ id: 'u', mode: 'reuse', template: 'nope' }] });
    assert.ok(reuseMissing.errors.some(error => error.includes('模板')));

    const valid = W.validateSpec({
        stages: [
            { id: 'm', mode: 'map', items: [1, 2] },
            { id: 'r', mode: 'reduce', from: 'm' },
            { id: 's', mode: 'switch', cases: { a: 'm' } },
        ],
    });
    assert.equal(valid.ok, true, valid.errors.join('；'));
});

test('执行计划标出并行组并投影成旧版 Agent 顺序', () => {
    const plan = W.buildPlan(W.EXAMPLE_SPEC);
    assert.equal(plan.ok, true);
    assert.ok(plan.parallelGroups >= 1);
    assert.equal(plan.sequentialOnly, false);
    assert.equal(plan.order[0].id, 'outline');
    assert.ok(plan.order.some(step => step.mode === 'map'));

    const legacy = W.toLegacyOrder(W.EXAMPLE_SPEC);
    assert.equal(legacy.ok, true);
    assert.ok(legacy.agents.length > 0);
    assert.ok(legacy.agents.includes('finalChapter'));
});

test('模板可保存、实例化并展开为纯 DAG', () => {
    const spec = W.normalizeSpec(W.EXAMPLE_SPEC);
    const template = W.createTemplate(spec, ['characters', 'world'], '角色与世界');
    assert.equal(template.stages.length, 2);
    const instances = W.instantiateTemplate(template, { world: { agent: 'custom-world' } });
    assert.equal(instances.length, 2);
    assert.equal(instances[1].agent, 'custom-world');

    const withReuse = W.normalizeSpec({
        stages: [
            { id: 'start', name: '开始' },
            { id: 'reuse1', mode: 'reuse', template: template.id, dependsOn: ['start'] },
            { id: 'end', dependsOn: ['reuse1'] },
        ],
        templates: [template],
    });
    const expanded = W.expandSpec(withReuse);
    assert.equal(expanded.stages.some(stage => stage.id === 'reuse1'), false);
    assert.ok(expanded.stages.some(stage => stage.id.includes('world')));
    assert.equal(W.validateSpec(expanded).ok, true, W.validateSpec(expanded).errors.join('；'));
});

test('断点续跑按已完成阶段计算下一步', () => {
    const plan = W.buildPlan(W.EXAMPLE_SPEC);
    const first = plan.order[0].id;
    const checkpoint = W.checkpoint(W.EXAMPLE_SPEC, [first]);
    assert.equal(checkpoint.ok, true);
    assert.equal(checkpoint.done, false);
    assert.ok(checkpoint.next.includes('characters'));
    assert.ok(checkpoint.next.includes('world'));
    assert.ok(checkpoint.progress > 0 && checkpoint.progress < 100);

    const allDone = W.checkpoint(W.EXAMPLE_SPEC, plan.order.map(step => step.id));
    assert.equal(allDone.done, true);
    assert.deepEqual(allDone.next, []);
});
