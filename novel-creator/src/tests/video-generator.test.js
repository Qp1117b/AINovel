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

const minimaxConfig = {
    source: 'minimax',
    apiUrl: 'https://api.minimax.io',
    key: 'secret',
    model: 'MiniMax-H3',
};

const arkConfig = {
    source: 'seedance',
    apiUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    key: 'ark-key',
    model: 'doubao-seedance-2-5-260628',
};

test('供应商识别与 base 地址推导', () => {
    assert.equal(V.providerOf(minimaxConfig), 'minimax');
    assert.equal(V.providerOf(arkConfig), 'seedance');
    assert.equal(V.providerOf({ source: 'kling' }), 'kling');
    assert.equal(V.providerOf({ source: 'other' }), 'generic');
    assert.equal(V.providerOf({ source: 'sora' }), 'sora'); // 识别得到，但生成时会明确拒绝
    assert.equal(V.providerOf({ source: 'minimax', model: 'MiniMax-H3-Lite' }), 'minimax');
    assert.equal(V.providerOf({ source: 'ark', model: 'doubao-seedance-2-0-260128' }), 'seedance');

    assert.equal(V.baseFor(minimaxConfig, 'minimax'), 'https://api.minimax.io');
    assert.equal(V.baseFor({ apiUrl: 'https://api.minimax.io/v2' }, 'minimax'), 'https://api.minimax.io');
    assert.equal(V.baseFor({
        apiUrl: 'https://api.minimax.chat/v2/query/video_generation/123',
    }, 'minimax'), 'https://api.minimax.chat');
    assert.equal(V.baseFor(arkConfig, 'seedance'), 'https://ark.cn-beijing.volces.com/api/v3');
    assert.equal(V.baseFor({
        apiUrl: 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/abc',
    }, 'seedance'), 'https://ark.cn-beijing.volces.com/api/v3');
});

test('分辨率与比例按形态参数折算', () => {
    assert.equal(V.resolutionTier({ width: 854, height: 480 }), '480P');
    assert.equal(V.resolutionTier({ width: 1280, height: 720 }), '768P');
    assert.equal(V.resolutionTier({ width: 1920, height: 1080 }), '768P');
    assert.equal(V.resolutionTier({ width: 3840, height: 2160 }), '2K');
    assert.equal(V.arkResolution({ width: 1920, height: 1080 }), '1080p');
    assert.equal(V.ratioOf({ width: 1920, height: 1080 }), '16:9');
    assert.equal(V.ratioOf({ width: 1000, height: 1500 }), '3:4');
    assert.equal(V.ratioOf({ ratio: '9:16', width: 1920, height: 1080 }), '9:16');
});

test('MiniMax H3：提交 → 轮询 → 下载 → 保存', async () => {
    const calls = [];
    const events = [];
    const fetchImpl = async (url, init) => {
        calls.push({ url, body: init.body && JSON.parse(init.body) });
        if (url.includes('/v2/query/video_generation/task-h3')) {
            return jsonResponse({ task: { id: 'task-h3', status: 'succeeded', content: { url: 'https://cdn.test/h3.mp4' } } });
        }
        if (url.endsWith('/v2/video_generation')) return jsonResponse({ task_id: 'task-h3' });
        return videoResponse([1, 2, 3]);
    };
    const result = await V.generateShot(
        { index: 0, sceneId: 'ch1', title: '雨夜', text: '雨下得很大', duration: 6 },
        {
            config: minimaxConfig,
            fetchImpl,
            sleep,
            params: { width: 1920, height: 1080, duration: 6 },
            onEvent: (event) => events.push(event.type),
            save: async (dataUrl, index) => `video-${index}`,
        }
    );

    assert.equal(result.status, 'done');
    assert.equal(result.provider, 'minimax');
    assert.equal(result.model, 'MiniMax-H3');
    assert.equal(result.savedId, 'video-0');
    assert.equal(result.url, 'https://cdn.test/h3.mp4');
    assert.deepEqual(events, ['submit', 'poll', 'done']);

    assert.equal(calls[0].url, 'https://api.minimax.io/v2/video_generation');
    assert.equal(calls[0].body.model, 'MiniMax-H3');
    assert.equal(calls[0].body.resolution, '768P');
    assert.equal(calls[0].body.ratio, '16:9');
    assert.equal(calls[0].body.duration, 6);
    assert.deepEqual(calls[0].body.content, [{ type: 'text', text: '雨下得很大' }]);
    assert.equal(calls[1].url, 'https://api.minimax.io/v2/query/video_generation/task-h3');
});

test('MiniMax H3 支持参考图与音频内容', () => {
    const plan = V.buildSubmitPlan({
        text: 'x',
        attachments: [
            { type: 'image', url: 'https://x/a.png', role: 'first_frame' },
            { type: 'audio', url: 'https://x/a.wav' },
        ],
    }, minimaxConfig, 'minimax', {});
    assert.equal(plan.body.content.length, 3);
    assert.equal(plan.body.content[1].type, 'image_url');
    assert.equal(plan.body.content[1].role, 'first_frame');
    assert.equal(plan.body.content[2].type, 'audio_url');
});

test('Seedance 的 content 只发送文本与可选素材', () => {
    const plan = V.buildSubmitPlan({ text: 'x', attachments: [{ type: 'image', url: 'https://x/a.png' }] }, arkConfig, 'seedance', {});
    assert.equal(plan.url, 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks');
    assert.equal(plan.body.content[0].text, 'x');
    assert.equal(plan.body.content[1].type, 'image_url');
});

test('Seedance：POST tasks → GET tasks/{id} → content.video_url', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
        calls.push({ url, body: init.body && JSON.parse(init.body), auth: init.headers && init.headers.Authorization });
        if (url.endsWith('/tasks/cgt-1')) {
            return jsonResponse({ id: 'cgt-1', status: 'succeeded', content: { video_url: 'https://cdn.test/seedance.mp4' } });
        }
        if (url.endsWith('/tasks')) return jsonResponse({ id: 'cgt-1' });
        return videoResponse([4, 5]);
    };
    const result = await V.generateShot(
        { index: 1, text: '灯亮着', duration: 5 },
        {
            config: arkConfig,
            fetchImpl,
            sleep,
            params: { width: 1920, height: 1080, duration: 5, generate_audio: false, watermark: true },
            save: async () => 'seedance-saved',
        }
    );

    assert.equal(result.status, 'done');
    assert.equal(result.provider, 'seedance');
    assert.equal(result.savedId, 'seedance-saved');
    assert.equal(calls[0].url, 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks');
    assert.equal(calls[0].auth, 'Bearer ark-key');
    assert.equal(calls[0].body.model, 'doubao-seedance-2-5-260628');
    assert.equal(calls[0].body.resolution, '1080p');
    assert.equal(calls[0].body.generate_audio, false);
    assert.equal(calls[0].body.watermark, true);
    assert.equal(calls[1].url, 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/cgt-1');
});

test('可灵仍使用旧协议，不被误判为 MiniMax/Seedance', async () => {
    const calls = [];
    const fetchImpl = async (url) => {
        calls.push(url);
        if (url.includes('/videos/text2video/task-k')) {
            return jsonResponse({ data: { task_status: 'succeed', task_result: { videos: [{ url: 'https://cdn.test/k.mp4' }] } } });
        }
        if (url.endsWith('/videos/text2video')) return jsonResponse({ data: { task_id: 'task-k' } });
        return videoResponse([6]);
    };
    const result = await V.generateShot(
        { index: 2, text: '开门' },
        {
            config: { source: 'kling', apiUrl: 'https://api.klingai.com/v1', key: 'k', model: 'kling-v2' },
            fetchImpl,
            sleep,
            save: async () => 'kling-saved',
        }
    );
    assert.equal(result.status, 'done');
    assert.equal(result.provider, 'kling');
    assert.equal(calls[1], 'https://api.klingai.com/v1/videos/text2video/task-k');
});

test('Sora 配置被明确拒绝并提示替代方案', async () => {
    const result = await V.generateShot(
        { text: 'x' },
        {
            config: { source: 'sora', apiUrl: 'https://api.openai.com/v1', key: 'k', model: 'sora-2' },
            fetchImpl: async () => { throw new Error('不应发起请求'); },
            sleep,
        }
    );
    assert.equal(result.status, 'error');
    assert.ok(result.error.includes('MiniMax H3'));
    assert.ok(result.error.includes('Seedance'));
});

test('HTTP 失败与任务失败都转成逐镜头错误', async () => {
    const bad = await V.generateShot(
        { index: 0, text: 'x' },
        { config: minimaxConfig, fetchImpl: async () => jsonResponse({}, false), sleep }
    );
    assert.equal(bad.status, 'error');
    assert.ok(bad.error.includes('HTTP 500'));

    const failed = await V.generateShot(
        { index: 1, text: 'x' },
        {
            config: arkConfig,
            fetchImpl: async (url) => (url.endsWith('/tasks/cgt-fail')
                ? jsonResponse({ id: 'cgt-fail', status: 'failed', error: { message: '内容不合规' } })
                : jsonResponse({ id: 'cgt-fail' })),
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
            config: minimaxConfig,
            fetchImpl: async (url) => (url.includes('query')
                ? jsonResponse({ task: { id: 't', status: 'running' } })
                : jsonResponse({ task_id: 't' })),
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
        config: { source: 'custom', apiUrl: 'https://api.generic.test/generate', key: 'k' },
        concurrency: 2,
        sleep,
        save: async (dataUrl, index) => `saved-${index}`,
        fetchImpl: async (url) => {
            active += 1;
            peak = Math.max(peak, active);
            await new Promise(resolve => setTimeout(resolve, 2));
            active -= 1;
            if (url === 'https://api.generic.test/generate') return jsonResponse({ url: 'https://cdn.test/x.mp4' });
            return videoResponse([1]);
        },
    });
    assert.ok(peak <= 2);
    assert.equal(summary.total, 4);
    assert.equal(summary.done, 4);
    assert.equal(summary.ok, true);
});

test('findConfig 优先挑 MiniMax H3 或 Seedance', () => {
    const configs = {
        text1: { type: 'text', source: 'openai', apiUrl: 'https://api.test', key: 'a' },
        kling: { type: 'video', source: 'kling', apiUrl: 'https://api.klingai.com/v1', key: 'b' },
        h3: { type: 'video', source: 'minimax', apiUrl: 'https://api.minimax.io', key: 'c' },
    };
    assert.equal(V.findConfig(configs).id, 'h3');
    assert.equal(V.findConfig(configs, 'kling').id, 'kling');
    assert.equal(V.findConfig({}, 'minimax'), null);
});

test('base64 编码兜底', () => {
    assert.equal(V.bytesToBase64(Uint8Array.from([72, 105])), 'SGk=');
});
