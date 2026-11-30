'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const { WorkflowRunner: R } = loadModules(['workflow-spec.js', 'workflow-runner.js']);

const immediate = () => Promise.resolve();

const baseSpec = {
    id: 'base',
    name: '基础流程',
    defaults: { concurrency: 2, timeoutMs: 1000 },
    stages: [
        { id: 'a', name: 'A', mode: 'serial', agent: 'draft', outputs: ['draft'] },
        { id: 'b', name: 'B', mode: 'parallel', dependsOn: ['a'], agent: 'world', outputs: ['world'] },
        { id: 'c', name: 'C', mode: 'parallel', dependsOn: ['a'], agent: 'character', outputs: ['character'] },
        { id: 'map', name: '扇出', mode: 'map', dependsOn: ['b', 'c'], items: [1, 2, 3] },
        { id: 'reduce', name: '归并', mode: 'reduce', from: 'map', agent: 'final', outputs: ['final'] },
        { id: 'use', name: '引用', mode: 'serial', dependsOn: ['reduce'], inputs: ['draft', '$branch'], outputs: ['used'] },
    ],
};

function makeRunner(spec, options) {
    return R.create(spec, Object.assign({ sleep: immediate, now: () => 1000, vars: { branch: 'left' } }, options || {}));
}

test('按拓扑层级执行 serial / parallel / map / reduce', async () => {
    const calls = [];
    const runner = makeRunner(baseSpec);
    const result = await runner.run(async ({ stage, item, input }) => {
        calls.push(item === undefined ? stage.id : `${stage.id}#${item}`);
        if (stage.id === 'use') return input;
        return { stage: stage.id, item: item === undefined ? null : item };
    });

    assert.equal(result.ok, true);
    assert.equal(result.status, 'done');
    assert.ok(calls.indexOf('a') < calls.indexOf('b'));
    assert.ok(calls.indexOf('a') < calls.indexOf('c'));
    assert.ok(calls.indexOf('reduce') > calls.indexOf('map#3'));
    assert.ok(calls.includes('map#1') && calls.includes('map#2') && calls.includes('map#3'));
    assert.equal(result.results.map.length, 3);
    assert.deepEqual(Object.keys(result.outputs).sort(), ['character', 'draft', 'final', 'used', 'world']);
    assert.deepEqual(result.outputs.used, { draft: { stage: 'a', item: null }, branch: 'left' });
    assert.equal(result.completed.length, baseSpec.stages.length);
    assert.ok(result.journal.some(entry => entry.type === 'run-start'));
    assert.ok(result.journal.some(entry => entry.type === 'stage-done'));
    assert.ok(result.elapsedMs >= 0);
});

test('plan 与 snapshot 暴露层级、进度和事件', () => {
    const runner = makeRunner(baseSpec);
    const plan = runner.plan();
    assert.equal(plan.ok, true);
    assert.ok(plan.levels.length >= 3);
    const snapshot = runner.snapshot();
    assert.equal(snapshot.valid, true);
    assert.equal(snapshot.stageCount, baseSpec.stages.length);
    assert.equal(snapshot.progress, 0);
});

test('重试成功：记录失败事件，最终完成', async () => {
    const spec = {
        stages: [
            { id: 'a', mode: 'serial', retries: 1, outputs: ['draft'], onError: 'abort' },
            { id: 'b', mode: 'serial', dependsOn: ['a'] },
        ],
    };
    let attempts = 0;
    const runner = makeRunner(spec);
    const result = await runner.run(async ({ stage }) => {
        if (stage.id === 'a' && ++attempts === 1) throw new Error('首次失败');
        return stage.id;
    });
    assert.equal(result.ok, true);
    assert.equal(attempts, 2);
    assert.equal(result.journal.filter(entry => entry.type === 'stage-error').length, 1);
});

test('onError=abort 中断整个工作流', async () => {
    const spec = {
        stages: [
            { id: 'a', mode: 'serial', onError: 'abort' },
            { id: 'b', mode: 'serial', dependsOn: ['a'] },
        ],
    };
    const seen = [];
    const runner = makeRunner(spec);
    const result = await runner.run(async ({ stage }) => {
        seen.push(stage.id);
        if (stage.id === 'a') throw new Error('致命错误');
        return stage.id;
    });
    assert.equal(result.status, 'failed');
    assert.deepEqual(seen, ['a']);
    assert.ok(result.errors.some(error => error.message === '致命错误'));
});

test('onError=skip 跳过失败阶段但继续下游', async () => {
    const spec = {
        stages: [
            { id: 'a', mode: 'serial', onError: 'skip' },
            { id: 'b', mode: 'serial', dependsOn: ['a'], outputs: ['draft'] },
        ],
    };
    const seen = [];
    const runner = makeRunner(spec);
    const result = await runner.run(async ({ stage }) => {
        seen.push(stage.id);
        if (stage.id === 'a') throw new Error('可跳过');
        return 'ok';
    });
    assert.equal(result.ok, true);
    assert.deepEqual(seen, ['a', 'b']);
    assert.ok(result.skipped.includes('a'));
    assert.equal(result.outputs.draft, 'ok');
});

test('onError=fallback 写入兜底值', async () => {
    const spec = {
        stages: [{ id: 'a', mode: 'serial', retries: 0, onError: 'fallback', fallback: '兜底', outputs: ['draft'] }],
    };
    const runner = makeRunner(spec);
    const result = await runner.run(async () => { throw new Error('不可用'); });
    assert.equal(result.ok, true);
    assert.equal(result.outputs.draft, '兜底');
    assert.ok(result.journal.some(entry => entry.type === 'fallback'));
});

test('超时按 onError 处理', async () => {
    const spec = {
        defaults: { timeoutMs: 20 },
        stages: [{ id: 'a', mode: 'serial', timeoutMs: 20, onError: 'abort' }],
    };
    const runner = makeRunner(spec);
    const result = await runner.run(async () => new Promise(() => {}));
    assert.equal(result.status, 'failed');
    assert.ok(result.errors.some(error => error.message.includes('超时')));
});

test('switch 按变量跳过未选分支', async () => {
    const spec = {
        stages: [
            { id: 'decide', name: '分支', mode: 'switch', when: 'branch', cases: { left: 'l', right: 'r' } },
            { id: 'l', mode: 'serial', dependsOn: ['decide'] },
            { id: 'r', mode: 'serial', dependsOn: ['decide'] },
        ],
    };
    const seen = [];
    const runner = makeRunner(spec);
    const result = await runner.run(async ({ stage }) => {
        seen.push(stage.id);
        return stage.id;
    });
    assert.equal(result.ok, true);
    assert.deepEqual(seen, ['l']);
    assert.ok(result.skipped.includes('r'));
    assert.equal(result.results.decide, 'l');
});

test('reuse 展开模板并保留 bindings 与依赖重指', async () => {
    const spec = {
        stages: [
            { id: 'reuse1', mode: 'reuse', template: 'tpl1', bindings: { s1: { agent: 'overridden' } } },
            { id: 'after', mode: 'serial', dependsOn: ['reuse1'] },
        ],
        templates: [{
            id: 'tpl1',
            name: '模板',
            stages: [
                { id: 's1', mode: 'serial', agent: 'original' },
                { id: 's2', mode: 'serial', agent: 'second', dependsOn: ['s1'] },
            ],
        }],
    };
    const seen = [];
    const runner = makeRunner(spec);
    const result = await runner.run(async ({ stage }) => {
        seen.push({ id: stage.id, agent: stage.agent });
        return stage.id;
    });
    assert.equal(result.ok, true);
    assert.ok(result.completed.includes('tpl1:s1'));
    assert.ok(result.completed.includes('tpl1:s2'));
    assert.ok(result.completed.includes('after'));
    assert.deepEqual(seen[0], { id: 'tpl1:s1', agent: 'overridden' });
});

test('续跑跳过已完成阶段并复用上一次结果', async () => {
    const spec = {
        stages: [
            { id: 'a', mode: 'serial', outputs: ['draft'] },
            { id: 'b', mode: 'serial', dependsOn: ['a'], inputs: ['a'], outputs: ['world'] },
        ],
    };
    const seen = [];
    const runner = makeRunner(spec, { completed: ['a'], results: { a: '缓存稿' } });
    const result = await runner.run(async ({ stage, input }) => {
        seen.push(stage.id);
        return stage.id === 'b' ? input.a : stage.id;
    });
    assert.equal(result.ok, true);
    assert.deepEqual(seen, ['b']);
    assert.equal(result.outputs.world, '缓存稿');
    assert.ok(result.journal.some(entry => entry.type === 'skipped' && entry.reason === 'completed'));
});

test('并发池限制并行阶段同时执行数量', async () => {
    const spec = {
        defaults: { concurrency: 1 },
        stages: [1, 2, 3, 4].map(index => ({ id: `p${index}`, mode: 'parallel' })),
    };
    let active = 0;
    let peak = 0;
    const limited = makeRunner(spec, { sleep: (ms) => new Promise(resolve => setTimeout(resolve, ms)) });
    await limited.run(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise(resolve => setTimeout(resolve, 10));
        active -= 1;
        return 'ok';
    });
    assert.equal(peak, 1);

    const wideSpec = Object.assign({}, spec, { defaults: { concurrency: 4 } });
    const wide = makeRunner(wideSpec, { sleep: (ms) => new Promise(resolve => setTimeout(resolve, ms)) });
    active = 0;
    peak = 0;
    await wide.run(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise(resolve => setTimeout(resolve, 20));
        active -= 1;
        return 'ok';
    });
    assert.ok(peak > 1);
});

test('取消会中断后续阶段并置为 cancelled', async () => {
    const spec = {
        stages: [
            { id: 'a', mode: 'serial' },
            { id: 'b', mode: 'serial', dependsOn: ['a'] },
        ],
    };
    const runner = makeRunner(spec);
    const seen = [];
    const result = await runner.run(async ({ stage }) => {
        seen.push(stage.id);
        if (stage.id === 'a') runner.cancel();
        return stage.id;
    });
    assert.deepEqual(seen, ['a']);
    assert.equal(result.status, 'cancelled');
});

test('暂停门阻塞下一阶段，resume 后继续', async () => {
    const spec = {
        stages: [
            { id: 'a', mode: 'serial' },
            { id: 'b', mode: 'serial', dependsOn: ['a'] },
        ],
    };
    const runner = makeRunner(spec, { sleep: (ms) => new Promise(resolve => setTimeout(resolve, ms)) });
    const seen = [];
    const promise = runner.run(async ({ stage }) => {
        seen.push(stage.id);
        if (stage.id === 'a') runner.pause();
        return stage.id;
    });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(runner.snapshot().paused, true);
    assert.deepEqual(seen, ['a']);
    runner.resume();
    const result = await promise;
    assert.equal(result.status, 'done');
    assert.deepEqual(seen, ['a', 'b']);
});

test('非法 spec 不执行，返回校验错误', async () => {
    const runner = makeRunner({ stages: [{ id: 'a', mode: 'map' }] });
    let called = false;
    const result = await runner.run(async () => { called = true; });
    assert.equal(result.ok, false);
    assert.equal(result.status, 'failed');
    assert.equal(called, false);
    assert.ok(result.validationErrors.some(error => error.includes('map')));
});

test('事件回调收到快照，reset 清空进度', async () => {
    const events = [];
    const spec = { stages: [{ id: 'a', mode: 'serial' }] };
    const runner = makeRunner(spec, { onEvent: (entry, snapshot) => events.push({ type: entry.type, status: snapshot.status }) });
    await runner.run(async () => 'ok');
    assert.ok(events.length >= 3);
    assert.equal(events[0].type, 'run-start');
    assert.equal(events[events.length - 1].type, 'run-end');
    const reset = runner.reset();
    assert.equal(reset.progress, 0);
    assert.deepEqual(reset.completed, []);
});
