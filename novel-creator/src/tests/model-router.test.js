'use strict';

const test = require('node:test');
// vm 沙箱对象跨 realm，用宽松 deepEqual 比较结构
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const { ResourceHub: R } = loadModules(['model-router.js']);

function deployment(id, overrides) {
    return Object.assign({
        id,
        kind: 'text',
        provider: 'example',
        name: id,
        baseUrl: 'https://example.com/v1',
        path: '/chat/completions',
        model: 'model-x',
        apiKey: 'sk-test',
        priority: 10,
        concurrency: 1,
        timeoutMs: 1000,
    }, overrides || {});
}

test('目录覆盖文本/图像/音频/视频四类供应商', () => {
    const catalog = R.catalog();
    assert.deepEqual(Object.keys(catalog), R.KINDS);
    for (const kind of R.KINDS) assert.ok(catalog[kind].length > 0);
    const preset = R.presetById('text', 'deepseek');
    assert.equal(preset.name, 'DeepSeek');
    assert.equal(R.joinUrl('https://api.example.com/v1/', '/chat/completions'), 'https://api.example.com/v1/chat/completions');
});

test('旧版 apiConfigs 归一化成统一部署', () => {
    const list = R.deploymentsFromApiConfigs({
        t1: { type: 'text', source: 'deepseek', apiUrl: 'https://api.deepseek.com/v1', key: 'sk-1', model: 'deepseek-chat', timeout: 30000 },
        i1: { type: 'image', source: 'siliconflow-image', apiUrl: 'https://api.siliconflow.cn/v1', key: 'sk-2', model: 'flux' },
    });
    assert.equal(list.length, 2);
    assert.equal(list[0].kind, 'text');
    assert.equal(list[0].provider, 'deepseek');
    assert.equal(list[0].baseUrl, 'https://api.deepseek.com/v1');
    assert.equal(list[0].apiKey, 'sk-1');
    assert.equal(list[0].path, '/chat/completions');
    assert.equal(list[1].kind, 'image');
    assert.equal(list[1].model, 'flux');
});

test('候选按优先级排序，冷却中的部署被排除', () => {
    let clock = 100000;
    const router = new R.ModelRouter({
        deployments: [deployment('slow', { priority: 20 }), deployment('fast', { priority: 1 })],
        now: () => clock,
        sleep: async () => {},
    });
    assert.deepEqual(router.candidates({ kind: 'text' }).map(item => item.id), ['fast', 'slow']);
    router.recordFailure(router.list().find(item => item.id === 'fast'), new Error('boom'), 12);
    assert.ok(router.cooldownRemaining(router.list().find(item => item.id === 'fast')) > 0);
    assert.deepEqual(router.candidates({ kind: 'text' }).map(item => item.id), ['slow']);
    clock += 30001;
    assert.deepEqual(router.candidates({ kind: 'text' }).map(item => item.id), ['fast', 'slow']);
});

test('一次请求内自动回退，并记录每次尝试', async () => {
    const router = new R.ModelRouter({ deployments: [deployment('a', { priority: 1 }), deployment('b', { priority: 2 })] });
    const result = await router.run({ kind: 'text' }, async (item) => {
        if (item.id === 'a') throw new Error('a 挂了');
        return '成功';
    });
    assert.equal(result.value, '成功');
    assert.equal(result.deployment.id, 'b');
    assert.equal(result.attempts.length, 1);
    assert.equal(result.attempts[0].id, 'a');
    assert.equal(router.snapshot().find(item => item.id === 'a').consecutiveFailures, 1);
    assert.equal(router.snapshot().find(item => item.id === 'b').ok, 1);
});

test('全部部署失败时抛出带尝试记录的错误', async () => {
    const router = new R.ModelRouter({ deployments: [deployment('a'), deployment('b')] });
    await assert.rejects(
        () => router.run({ kind: 'text' }, async () => { throw new Error('全挂'); }),
        (error) => error.attempts.length === 2
    );
});

test('并发池限制同时活跃的部署数', async () => {
    const router = new R.ModelRouter({ deployments: [deployment('only', { concurrency: 1 })] });
    let active = 0;
    let peak = 0;
    const tasks = [1, 2, 3].map(() => router.run({ kind: 'text' }, async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise(resolve => setTimeout(resolve, 5));
        active -= 1;
        return true;
    }));
    await Promise.all(tasks);
    assert.equal(peak, 1);
    const snapshot = router.snapshot()[0];
    assert.equal(snapshot.calls, 3);
    assert.equal(snapshot.ok, 3);
    assert.equal(snapshot.active, 0);
    assert.equal(snapshot.queued, 0);
});

test('chat 使用注入的 fetch，并从 OpenAI 兼容响应里取文本', async () => {
    const router = new R.ModelRouter({ deployments: [deployment('ai')] });
    let captured = null;
    const fetchImpl = async (url, init) => {
        captured = { url, init };
        return {
            ok: true,
            status: 200,
            json: async () => ({ choices: [{ message: { content: '你好，世界' } }] }),
        };
    };
    const result = await router.chat('说你好', { fetchImpl, overrides: { temperature: 0.3 } });
    assert.equal(result.value, '你好，世界');
    assert.equal(captured.url, 'https://example.com/v1/chat/completions');
    assert.equal(captured.init.headers.Authorization, 'Bearer sk-test');
    assert.equal(JSON.parse(captured.init.body).temperature, 0.3);
});

test('非文本部署探测标记为跳过，文本部署探测可反馈延迟', async () => {
    const image = deployment('img', { kind: 'image' });
    const skipped = await R.probeDeployment(image);
    assert.equal(skipped.ok, true);
    assert.equal(skipped.skipped, true);

    const text = deployment('txt');
    const fetchImpl = async () => ({ ok: true, status: 200 });
    const probed = await R.probeDeployment(text, { fetchImpl });
    assert.equal(probed.ok, true);
    assert.equal(typeof probed.latencyMs, 'number');
});
