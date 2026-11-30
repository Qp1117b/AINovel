'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const { ExecutionControl: E } = loadModules(['state-machine.js', 'execution-control.js']);

const agents = ['draft', 'review', 'final'];
const stages = [
    { stage: 1, name: '规划', mode: 'serial', agents: ['draft', 'review'] },
    { stage: 2, name: '定稿', mode: 'parallel', agents: ['final'] },
];

function fresh(options) {
    E.reset();
    return E.beginRun(Object.assign({
        chapter: 1,
        agents,
        stages,
        format: 'novel',
    }, options || {}));
}

test('签名对顺序不敏感，能区分阶段模式变化', () => {
    assert.equal(E.signatureOf(agents, stages), E.signatureOf([...agents].reverse(), stages));
    const changed = stages.map((stage) => Object.assign({}, stage, { mode: stage.mode === 'serial' ? 'parallel' : 'serial' }));
    assert.notEqual(E.signatureOf(agents, stages), E.signatureOf(agents, changed));
});

test('阶段与 Agent 事件驱动状态机上下文', () => {
    const start = fresh();
    assert.equal(start.state, 'generating');
    assert.equal(start.context.chapter, 1);
    assert.equal(start.context.resumed, false);

    E.stageStart(1, '规划', 'serial');
    E.agentStart('draft');
    E.agentDone('draft');
    E.stageDone(1);

    const snapshot = E.snapshot();
    assert.equal(snapshot.context.stage, 1);
    assert.equal(snapshot.context.stageName, '规划');
    assert.equal(snapshot.context.agentVisits, 1);
    assert.deepEqual(snapshot.context.completedAgents, ['draft']);
    assert.deepEqual(snapshot.context.completedStages, [1]);
    assert.equal(snapshot.progress.percent, 33);
    assert.ok(E.getJournal().some((entry) => entry.event === 'AGENT_DONE'));
});

test('完成全部阶段后进入 saving，保存后进入 done 并清除检查点', () => {
    fresh();
    E.stageStart(1, '规划', 'serial');
    E.agentDone('draft');
    E.agentDone('review');
    E.stageDone(1);
    E.stageStart(2, '定稿', 'parallel');
    E.agentDone('final');
    E.stageDone(2);
    E.allDone();
    assert.equal(E.snapshot().state, 'saving');

    E.saved();
    assert.equal(E.snapshot().state, 'done');
    assert.equal(E.checkpointInfo().exists, false);
});

test('检查点记录输出与进度，可校验章节与 Agent 签名', () => {
    fresh();
    E.syncOutputs({ draft: '正文草稿', review: '审校意见' });
    E.agentDone('draft');

    const checkpoint = E.loadCheckpoint();
    assert.equal(checkpoint.chapter, 1);
    assert.equal(checkpoint.format, 'novel');
    assert.equal(checkpoint.outputs.draft, '正文草稿');
    assert.deepEqual(checkpoint.completedAgents, ['draft']);
    assert.equal(checkpoint.actor.value, 'generating');

    assert.equal(E.consumeResume(2, agents, stages), null);
    assert.equal(E.consumeResume(1, [...agents, 'extra'], stages), null);
    const resumed = E.consumeResume(1, agents, stages);
    assert.equal(resumed.outputs.review, '审校意见');
    assert.deepEqual(resumed.completedAgents, ['draft']);
});

test('恢复时跳过已完成 Agent，未完成阶段照常执行', () => {
    fresh();
    E.agentDone('draft');
    E.agentDone('review');
    E.syncOutputs({ draft: '草稿', review: '审校' });

    const resume = E.consumeResume(1, agents, stages);
    const snapshot = E.beginRun({
        chapter: 1,
        agents,
        stages,
        snapshot: { books: {} },
        resume: true,
    });
    assert.equal(snapshot.context.resumed, true);
    assert.deepEqual(snapshot.context.completedAgents, ['draft', 'review']);
    assert.equal(E.shouldSkipAgent(1, 'draft'), true);
    assert.equal(E.shouldSkipAgent(1, 'review'), true);
    assert.equal(E.shouldSkipAgent(2, 'final'), false);
    assert.equal(E.shouldSkipStage(1), true);
    assert.equal(E.shouldSkipStage(2), false);

    E.agentDone('final');
    E.stageDone(2);
    E.allDone();
    E.saved();
    assert.equal(E.snapshot().state, 'done');
    assert.equal(resume.outputs.draft, '草稿');
});

test('暂停门会等待继续，终止会拒绝等待者', async () => {
    fresh();
    const paused = E.pause();
    assert.equal(paused.state, 'paused');
    assert.equal(paused.paused, true);

    let resolved = false;
    const waiting = E.waitForGate('draft').then(() => { resolved = true; });
    await Promise.resolve();
    assert.equal(resolved, false);

    E.resume();
    await waiting;
    assert.equal(resolved, true);
    assert.equal(E.snapshot().state, 'generating');

    E.pause();
    const blocked = E.waitForGate('final');
    E.abort('用户停止');
    await assert.rejects(blocked, /用户停止/);
    assert.equal(E.snapshot().state, 'aborted');
});

test('shouldAbort 回调自动终止并拒绝等待', async () => {
    fresh();
    await assert.rejects(E.waitForGate('final', () => true), /用户终止执行/);
    assert.equal(E.snapshot().aborted, true);
});

test('暂停门支持自定义错误类型，供旧版中断语义复用', async () => {
    fresh();
    E.pause();
    const blocked = E.waitForGate('final', null, (message) => {
        const error = new Error(message);
        error.name = 'UserInterruptError';
        return error;
    });
    E.abort('中断');
    await assert.rejects(blocked, (error) => error.name === 'UserInterruptError');
});

test('失败保留检查点，废弃章节清除检查点', () => {
    fresh();
    E.syncOutputs({ draft: '草稿' });
    E.fail('网络超时');
    assert.equal(E.snapshot().state, 'error');
    assert.equal(E.checkpointInfo().exists, true);

    E.finish({ discarded: true });
    assert.equal(E.snapshot().state, 'aborted');
    assert.equal(E.checkpointInfo().exists, false);
});

test('监听器在事件边界触发，快照包含可用事件', () => {
    E.reset();
    let calls = 0;
    E.setListener(() => { calls += 1; });
    fresh();
    assert.ok(calls > 0);
    const snapshot = E.snapshot();
    assert.ok(Array.isArray(snapshot.availableEvents));
    assert.ok(snapshot.availableEvents.includes('STAGE_START'));
    assert.ok(snapshot.journal.length > 0);
    E.setListener(null);
});

test('无检查点时消费恢复返回 null，检查点清除后不可恢复', () => {
    E.reset();
    assert.equal(E.consumeResume(1, agents, stages), null);
    fresh();
    E.clearCheckpoint();
    E.reset();
    assert.equal(E.checkpointInfo().exists, false);
    assert.equal(E.consumeResume(1, agents, stages), null);
});
