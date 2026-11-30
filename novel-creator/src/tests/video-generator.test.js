'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const { VideoGenerator: V } = loadModules(['video-generator.js']);

function jsonResponse(data, ok) {
    return {
        ok: ok !== false,
        status: ok === false ? 500 : 200,
        json: async () => data,
        headers: { get: () => 'application/json' },
    };
}

function videoResponse(bytes) {
    const source = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes || [1, 2, 3]);
    return {
        ok: true,
        status: 200,
        arrayBuffer: async () => source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength),
        headers: { get: () => 'video/mp4' },
    };
}

const sleep = async () => {};

test('base64 编码与配置解析', () => {
    assert.equal(V.bytesToBase64(Uint8Array.from([72, 105])), 'SGk=');
    const config = V.normalizeConfig({ id: 'v1', source: 'Kling', apiUrl: 'https://api.test/v1/', key: 'k', model: 'm' });
    assert.equal(config.source, 'kling');
    assert.equal(config.apiUrl, 'https://api.test/v1');
    assert.equal(V.providerOf(config), 'kling');
    assert.equal(V.providerOf({ source: 'sora' }), 'sora');
    assert.equal(V.providerOf({ source: 'other' }), 'generic');
});

test('Kling：提交 → 轮询 → 下载 → 保存', async () => {
    const calls = [];
    let savedDataUrl = '';
    const fetchImpl = async (url, init) => {
        calls.push({ url, init });
        if (url.includes('/videos/text2video/task-1')) {
            return jsonResponse({ data: { task_status: 'succeed', task_result: { videos: [{ url: 'https://cdn.test/a.mp4' }] } } });
        }
        if (url.includes('/videos/text2video')) return jsonResponse({ data: { task_id: 'task-1' } });
        return videoResponse([1, 2, 3]);
    };
    const events = [];
    const result = await V.generateShot(
        { index: 0, sceneId: 'ch1', title: '雨夜', text: '雨下得很大', duration: 6 },
        {
            config: { source: 'kling', apiUrl: 'https://api.klingai.com/v1', key: 'secret', model: 'kling-v2' },
            fetchImpl,
            sleep,
            params: { width: 1280, height: 720 },
            onEvent: (event) => events.push(event.type),
            save: async (dataUrl) => { savedDataUrl = dataUrl; return 'video-1'; },
        }
    );

    assert.equal(result.status, 'done');
    assert.equal(result.savedId, 'video-1');
    assert.equal(result.url, 'https://cdn.test/a.mp4');
    assert.equal(result.mime, 'video/mp4');
    assert.ok(savedDataUrl.startsWith('data:video/mp4;base64,'));
    assert.equal(calls.length, 3);
    const body = JSON.parse(calls[0].init.body);
    assert.equal(body.prompt, '雨下得很大');
    assert.equal(body.duration, 6);
    assert.equal(body.aspect_ratio, '1280:720');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer secret');
    assert.deepEqual(events, ['submit', 'poll', 'done']);
});

test('Sora：任务完成后从 content 端点下载', async () => {
    const calls = [];
    const fetchImpl = async (url) => {
        calls.push(url);
        if (url.endsWith('/v1/videos')) return jsonResponse({ id: 'sora-1' });
        if (url.endsWith('/v1/videos/sora-1')) return jsonResponse({ status: 'completed' });
        return videoResponse([4, 5]);
    };
    const result = await V.generateShot(
        { index: 1, text: '灯亮着' },
        {
            config: { source: 'sora', apiUrl: 'https://api.openai.com/v1', key: 'k', model: 'sora-2' },
            fetchImpl,
            sleep,
            save: async () => 'sora-saved',
        }
    );
    assert.equal(result.status, 'done');
    assert.ok(calls.includes('https://api.openai.com/v1/videos/sora-1/content'));
});

test('通用供应商可直接返回视频 URL，无需轮询', async () => {
    const calls = [];
    const fetchImpl = async (url) => {
        calls.push(url);
        if (url === 'https://api.generic.test/generate') return jsonResponse({ url: 'https://cdn.test/direct.mp4' });
        return videoResponse([9]);
    };
    const result = await V.generateShot(
        { index: 2, text: '开门' },
        {
            config: { source: 'custom', apiUrl: 'https://api.generic.test/generate', key: 'k' },
            fetchImpl,
            sleep,
            save: async () => 'direct-saved',
        }
    );
    assert.equal(result.status, 'done');
    assert.equal(calls.length, 2);
});

test('HTTP 失败与任务失败都转成逐镜头错误', async () => {
    const bad = await V.generateShot(
        { index: 0, text: 'x' },
        {
            config: { apiUrl: 'https://api.test', key: 'k' },
            fetchImpl: async () => jsonResponse({}, false),
            sleep,
        }
    );
    assert.equal(bad.status, 'error');
    assert.ok(bad.error.includes('HTTP 500'));

    const failed = await V.generateShot(
        { index: 1, text: 'x' },
        {
            config: { source: 'kling', apiUrl: 'https://api.test/v1', key: 'k' },
            fetchImpl: async (url) => (url.includes('/task-9') ? jsonResponse({ data: { task_status: 'failed' } }) : jsonResponse({ data: { task_id: 'task-9' } })),
            sleep,
        }
    );
    assert.equal(failed.status, 'error');
    assert.ok(failed.error.includes('任务失败'));
});

test('轮询次数用尽后报超时', async () => {
    const result = await V.generateShot(
        { index: 0, text: 'x' },
        {
            config: { source: 'kling', apiUrl: 'https://api.test/v1', key: 'k' },
            fetchImpl: async (url) => (url.includes('/task-2') ? jsonResponse({ data: { task_status: 'processing' } }) : jsonResponse({ data: { task_id: 'task-2' } })),
            sleep,
            maxPolls: 2,
        }
    );
    assert.equal(result.status, 'error');
    assert.ok(result.error.includes('轮询超时'));
});

test('批量生成受并发池限制且单镜头失败不中断整体', async () => {
    let active = 0;
    let peak = 0;
    const shots = [0, 1, 2, 3].map(index => ({ index, text: `镜头 ${index}` }));
    const summary = await V.generateShots(shots, {
        config: { apiUrl: 'https://api.test/generate', key: 'k' },
        concurrency: 2,
        sleep,
        save: async (dataUrl, index) => `saved-${index}`,
        fetchImpl: async (url) => {
            active += 1;
            peak = Math.max(peak, active);
            await new Promise(resolve => setTimeout(resolve, 2));
            active -= 1;
            if (url === 'https://api.test/generate') return jsonResponse({ url: 'https://cdn.test/x.mp4' });
            return videoResponse([1]);
        },
    });
    assert.ok(peak <= 2);
    assert.equal(summary.total, 4);
    assert.equal(summary.done, 4);
    assert.equal(summary.ok, true);
    assert.ok(summary.results.every(item => item.status === 'done'));
});

test('findConfig 从配置表里挑出视频供应商', () => {
    const configs = {
        text1: { type: 'text', source: 'openai', apiUrl: 'https://api.test', key: 'a' },
        video1: { type: 'video', source: 'kling', apiUrl: 'https://api.kling.test', key: 'b' },
    };
    const found = V.findConfig(configs, 'kling');
    assert.equal(found.id, 'video1');
    assert.equal(V.providerOf(found), 'kling');
    assert.equal(V.findConfig({}, 'kling'), null);
});
