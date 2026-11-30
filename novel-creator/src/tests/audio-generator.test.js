'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const { AudioGenerator: A } = loadModules(['audio-generator.js']);

const minimaxConfig = {
    source: 'minimax-speech',
    apiUrl: 'https://api.minimax.io/v1',
    key: 'mk',
    model: 'speech-2.8-hd',
};

const openaiConfig = {
    source: 'openai',
    apiUrl: 'https://api.openai.com/v1',
    key: 'ok',
    model: 'tts-1',
};

function jsonResponse(payload) {
    return { ok: true, status: 200, json: async () => payload, headers: { get: () => 'application/json' } };
}

function binaryResponse(bytes, mime) {
    const source = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
    return {
        ok: true,
        status: 200,
        arrayBuffer: async () => source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength),
        headers: { get: () => mime || 'audio/mpeg' },
    };
}

test('hex 与 base64 编解码', () => {
    assert.deepEqual([...A.hexToBytes('48656c6c6f')], [72, 101, 108, 108, 111]);
    assert.equal(A.bytesToBase64(Uint8Array.from([72, 105])), 'SGk=');
    assert.deepEqual([...A.hexToBytes('xyz')], []);
});

test('供应商识别与 base 推导', () => {
    assert.equal(A.providerOf(minimaxConfig), 'minimax');
    assert.equal(A.providerOf(openaiConfig), 'openai');
    assert.equal(A.providerOf({ source: 'custom' }), 'generic');
    assert.equal(A.baseFor(minimaxConfig, 'minimax'), 'https://api.minimax.io');
    assert.equal(A.baseFor(openaiConfig, 'openai'), 'https://api.openai.com');
});

test('角色卡音色映射为 TTS 参数', () => {
    const voices = A.cardsToVoices([
        {
            name: '甲',
            nc_profile: { voice: { model: 'speech-2.8-hd', timbre: 'male-qn-qingse', speed: 1.2, volume: 0.6, pitch: 2 } },
        },
        { name: '乙', nc_profile: { voice: {} } },
    ]);
    assert.equal(voices['甲'].voice_id, 'male-qn-qingse');
    assert.equal(voices['甲'].speed, 1.2);
    assert.equal(voices['甲'].vol, 0.6);
    assert.equal(voices['乙'].speed, 1);
    assert.equal(A.voiceFor(voices, '甲').voice_id, 'male-qn-qingse');
    assert.equal(A.voiceFor(voices, '未知', { voice: { voice_id: 'narrator' } }).voice_id, 'narrator');
});

test('MiniMax T2A v2 请求形状与 hex 响应', async () => {
    let captured;
    const fetchImpl = async (url, init) => {
        captured = { url, body: JSON.parse(init.body), auth: init.headers.Authorization };
        return jsonResponse({
            data: { audio: '48656c6c6f', status: 2 },
            extra_info: { audio_format: 'mp3', usage_characters: 5 },
            base_resp: { status_code: 0, status_msg: 'success' },
        });
    };
    let saved = '';
    const result = await A.synthesize('你好', {
        config: minimaxConfig,
        fetchImpl,
        voice: { voice_id: 'male-qn-qingse', speed: 1.2, vol: 0.7 },
        save: async (dataUrl) => { saved = dataUrl; return 'audio-1'; },
    });

    assert.equal(result.savedId, 'audio-1');
    assert.equal(result.provider, 'minimax');
    assert.equal(result.bytes, 5);
    assert.equal(saved, 'data:audio/mpeg;base64,SGVsbG8=');
    assert.equal(captured.url, 'https://api.minimax.io/v1/t2a_v2');
    assert.equal(captured.auth, 'Bearer mk');
    assert.equal(captured.body.model, 'speech-2.8-hd');
    assert.equal(captured.body.text, '你好');
    assert.equal(captured.body.stream, false);
    assert.equal(captured.body.output_format, 'hex');
    assert.deepEqual(captured.body.voice_setting, { voice_id: 'male-qn-qingse', speed: 1.2, vol: 0.7, pitch: 0 });
    assert.equal(captured.body.audio_setting.format, 'mp3');
});

test('OpenAI 兼容 TTS 直接返回二进制', async () => {
    let captured;
    const fetchImpl = async (url, init) => {
        captured = { url, body: JSON.parse(init.body) };
        return binaryResponse([1, 2, 3], 'audio/mpeg');
    };
    const result = await A.synthesize('灯亮着', {
        config: openaiConfig,
        fetchImpl,
        voice: { voice_id: 'alloy', speed: 1.1 },
        save: async () => 'audio-2',
    });
    assert.equal(result.status, undefined);
    assert.equal(result.savedId, 'audio-2');
    assert.equal(captured.url, 'https://api.openai.com/v1/audio/speech');
    assert.equal(captured.body.input, '灯亮着');
    assert.equal(captured.body.voice, 'alloy');
    assert.equal(captured.body.response_format, 'mp3');
});

test('MiniMax 返回下载链接时再下载一次', async () => {
    const calls = [];
    const fetchImpl = async (url) => {
        calls.push(url);
        if (url.includes('/v1/t2a_v2')) return jsonResponse({ data: { url: 'https://cdn.test/audio.mp3' } });
        return binaryResponse([9, 8], 'audio/mpeg');
    };
    const result = await A.synthesize('走吧', {
        config: minimaxConfig,
        fetchImpl,
        save: async () => 'audio-3',
    });
    assert.equal(result.savedId, 'audio-3');
    assert.deepEqual(calls, ['https://api.minimax.io/v1/t2a_v2', 'https://cdn.test/audio.mp3']);
});

test('base_resp 非零与 HTTP 错误都按错误处理', async () => {
    const apiError = await A.synthesize('x', {
        config: minimaxConfig,
        fetchImpl: async () => jsonResponse({ data: { audio: '' }, base_resp: { status_code: 1004, status_msg: 'auth fail' } }),
    }).catch(error => error);
    assert.ok(String(apiError.message).includes('auth fail'));

    const httpError = await A.synthesize('x', {
        config: openaiConfig,
        fetchImpl: async () => ({ ok: false, status: 429 }),
    }).catch(error => error);
    assert.ok(String(httpError.message).includes('HTTP 429'));
});

test('generateLines 按说话人分配音色并隔离错误', async () => {
    const voices = {
        甲: { voice_id: 'voice-a', speed: 1, vol: 1 },
        乙: { voice_id: 'voice-b', speed: 1, vol: 1 },
    };
    const seen = [];
    const lines = [
        { index: 0, speaker: '甲', text: '第一句' },
        { index: 1, speaker: '乙', text: '第二句' },
        { index: 2, speaker: '甲', text: '' },
    ];
    const summary = await A.generateLines(lines, {
        config: minimaxConfig,
        voices,
        concurrency: 1,
        save: async (_dataUrl, index) => `audio-${index}`,
        fetchImpl: async (_url, init) => {
            seen.push(JSON.parse(init.body).voice_setting.voice_id);
            return jsonResponse({ data: { audio: '4869', status: 2 }, base_resp: { status_code: 0 } });
        },
    });
    assert.equal(summary.done, 2);
    assert.equal(summary.results[2].status, 'skipped');
    assert.deepEqual(seen, ['voice-a', 'voice-b']);
    assert.equal(summary.results[0].savedId, 'audio-0');
});

test('并发池生效', async () => {
    let active = 0;
    let peak = 0;
    const lines = [0, 1, 2, 3].map(index => ({ index, speaker: '甲', text: `句 ${index}` }));
    const summary = await A.generateLines(lines, {
        config: minimaxConfig,
        concurrency: 2,
        save: async () => 'saved',
        fetchImpl: async () => {
            active += 1;
            peak = Math.max(peak, active);
            await new Promise(resolve => setTimeout(resolve, 2));
            active -= 1;
            return jsonResponse({ data: { audio: '4869', status: 2 }, base_resp: { status_code: 0 } });
        },
    });
    assert.ok(peak <= 2);
    assert.equal(summary.done, 4);
});

test('findConfig 优先 MiniMax Speech', () => {
    const configs = {
        text: { type: 'text', apiUrl: 'https://api.test', key: 'x' },
        openaiAudio: { type: 'audio', source: 'openai', apiUrl: 'https://api.openai.com/v1', key: 'y' },
        mmAudio: { type: 'audio', source: 'minimax-speech', apiUrl: 'https://api.minimax.io/v1', key: 'z' },
    };
    assert.equal(A.findConfig(configs).id, 'mmAudio');
    assert.equal(A.findConfig(configs, 'openai').id, 'openaiAudio');
    assert.equal(A.findConfig({}, 'minimax'), null);
});

test('buildRequest 暴露给外部工具核验', () => {
    const plan = A.buildRequest('你好', minimaxConfig, 'minimax', { voiceId: 'narrator' });
    assert.equal(plan.expectsJson, true);
    assert.equal(plan.body.voice_setting.voice_id, 'narrator');
});
