'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const { StateMachine: S } = loadModules(['state-machine.js']);

function drive(actor, events) {
    for (const event of events) actor.send(typeof event === 'string' ? { type: event } : event);
    return actor.getSnapshot();
}

test('小说流程机按预定义路径推进到 done', () => {
    const actor = S.interpret(S.buildNovelMachine());
    actor.start();
    assert.equal(actor.value, 'idle');
    drive(actor, ['START']);
    assert.equal(actor.value, 'preflight');
    drive(actor, ['OK']);
    assert.equal(actor.value, 'planning');
    drive(actor, ['READY']);
    assert.equal(actor.value, 'generating');
    drive(actor, ['CHUNK_DONE']);
    assert.equal(actor.value, 'reviewing');
    drive(actor, ['NEED_REPAIR']);
    assert.equal(actor.value, 'generating');
    drive(actor, ['DONE']);
    assert.equal(actor.value, 'saving');
    const snapshot = drive(actor, ['SAVED']);
    assert.equal(snapshot.value, 'done');
    assert.equal(snapshot.status, 'done');
    assert.ok(snapshot.context.log.includes('章节已保存'));
});

test('暂停、恢复与中止路径', () => {
    const actor = S.interpret(S.buildNovelMachine());
    actor.start();
    drive(actor, ['START', 'OK', 'READY']);
    drive(actor, ['PAUSE']);
    assert.equal(actor.value, 'paused');
    assert.equal(actor.status, 'running');
    drive(actor, ['RESUME']);
    assert.equal(actor.value, 'generating');
    actor.send({ type: 'FAIL', error: 'boom' });
    assert.equal(actor.value, 'error');
    drive(actor, ['ABORT']);
    assert.equal(actor.value, 'aborted');
    assert.equal(actor.status, 'done');
});

test('guard 决定分支，事件历史可被订阅', () => {
    const machine = S.createMachine({
        initial: 'check',
        context: { score: 10 },
        states: {
            check: {
                on: {
                    EVAL: [
                        { target: 'pass', guard: (ctx) => ctx.score >= 60 },
                        { target: 'fail' },
                    ],
                },
            },
            pass: { on: { RESET: 'check' } },
            fail: { on: { RESET: 'check' } },
        },
    });
    const seen = [];
    const actor = S.interpret(machine);
    const unsubscribe = actor.subscribe(snapshot => seen.push(snapshot.value));
    actor.send({ type: 'EVAL' });
    assert.equal(actor.value, 'fail');
    actor.context.score = 80;
    actor.send({ type: 'RESET' });
    actor.send({ type: 'EVAL' });
    assert.equal(actor.value, 'pass');
    assert.ok(seen.length >= 4);
    assert.equal(actor.getSnapshot().history.length, 3);
    unsubscribe();
});

test('事件 payload 会传给 guard / assign / 订阅者', () => {
    const machine = S.createMachine({
        initial: 'check',
        context: { value: 0 },
        states: {
            check: {
                on: {
                    SET: {
                        target: 'check',
                        guard: (ctx, event) => event.value > 0,
                        actions: { type: 'assign', assign: (ctx, event) => ({ value: event.value }) },
                    },
                },
            },
        },
    });
    const seen = [];
    const actor = S.interpret(machine);
    actor.subscribe((snapshot, meta) => {
        if (meta && meta.event && meta.event.value) seen.push(meta.event.value);
    });
    actor.start();
    actor.send({ type: 'SET', value: 42 });
    assert.equal(actor.context.value, 42);
    assert.deepEqual(seen, [42]);
});

test('runner 按状态调用 handler 并返回终止快照', async () => {
    const actor = S.interpret(S.buildNovelMachine());
    const handlers = {
        preflight: async () => ({ type: 'OK' }),
        planning: async () => ({ type: 'READY' }),
        generating: async () => ({ type: 'DONE' }),
        saving: async () => ({ type: 'SAVED' }),
    };
    const runner = S.createRunner(actor, handlers, { maxSteps: 12 });
    const snapshot = await runner.run({ type: 'START' });
    assert.equal(snapshot.value, 'done');
    assert.equal(snapshot.context.log.length > 0, true);
});

test('handler 抛错会进入 error，可由 runner 重试恢复', async () => {
    const actor = S.interpret(S.buildNovelMachine());
    let first = true;
    const runner = S.createRunner(actor, {
        preflight: async () => {
            if (first) { first = false; throw new Error('网络失败'); }
            return 'OK';
        },
        planning: async () => 'READY',
        generating: async () => 'DONE',
        saving: async () => 'SAVED',
        error: async () => 'RETRY',
    }, { maxSteps: 20 });
    const snapshot = await runner.run('START');
    assert.equal(snapshot.value, 'done');
    assert.ok(snapshot.context.log.some(entry => entry.includes('重试')));
});

test('快照可序列化并恢复', () => {
    const actor = S.interpret(S.buildNovelMachine());
    actor.start();
    drive(actor, ['START', 'OK']);
    actor.context.chapter = 7;
    const data = actor.serialize();
    assert.equal(data.value, 'planning');
    const restored = S.restore(S.buildNovelMachine(), data);
    assert.equal(restored.value, 'planning');
    assert.equal(restored.context.chapter, 7);
    assert.equal(restored.getSnapshot().status, data.status);
});
