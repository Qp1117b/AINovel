'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const { ConfigCompat: C } = loadModules(['model-router.js', 'config-compat.js']);

function baseConfig(apiConfigs, agents) {
    return {
        version: '1.0',
        mode: 'normal',
        maxStateBooks: 5,
        stateTypeLimit: 20,
        maxConsecutiveReflows: 3,
        maxReflowDepth: 100,
        apiConfigs,
        agents: agents || {},
    };
}

test('推断缺失的 type 与 mode', () => {
    const raw = baseConfig({
        'sd-webui': { source: 'sd-webui', apiUrl: 'http://127.0.0.1:7860', key: '' },
        'speech-1': { source: 'minimax-speech', apiUrl: 'https://api.minimax.io/v1', key: 'k' },
        'video-1': { source: 'seedance', apiUrl: 'https://ark.cn-beijing.volces.com/api/v3', key: 'k' },
    });
    const { config, report } = C.normalize(raw);

    assert.equal(config.apiConfigs['sd-webui'].type, 'image');
    assert.equal(config.apiConfigs['sd-webui'].mode, 'txt2img');
    assert.equal(config.apiConfigs['speech-1'].type, 'audio');
    assert.equal(config.apiConfigs['speech-1'].mode, 'tts');
    assert.equal(config.apiConfigs['video-1'].type, 'video');
    assert.equal(config.apiConfigs['video-1'].mode, 'text2video');
    assert.ok(report.fixed.some(item => item.includes('mode')));
    assert.equal(raw.apiConfigs['sd-webui'].type, undefined, '不修改原配置');
});

test('用供应商目录补全 apiUrl 与 model', () => {
    const { config, report } = C.normalize(baseConfig({
        h3: { source: 'minimax-video', key: 'k' },
        ark: { source: 'ark-video', key: 'k' },
    }));
    assert.ok(config.apiConfigs.h3.apiUrl.startsWith('https://'));
    assert.equal(config.apiConfigs.h3.model, 'MiniMax-H3');
    assert.equal(config.apiConfigs.ark.model, 'doubao-seedance-2-5-260628');
    assert.ok(report.fixed.some(item => item.includes('apiUrl')));
});

test('W1 与 W1.last 属于不同内容源，保留原样', () => {
    const raw = baseConfig({}, {
        M1: { name: 'M1', inputs: ['W1', 'W1.last', 'W2', 'auto'] },
        M2: { name: 'M2', inputs: ['W1', 'W1'] },
    });
    const { config, report } = C.normalize(raw);
    assert.deepEqual(config.agents.M1.inputs, ['W1', 'W1.last', 'W2', 'auto']);
    // 完全相同的重复项也不删，避免破坏平行数组与模板占位符，只提示
    assert.deepEqual(config.agents.M2.inputs, ['W1', 'W1']);
    assert.ok(report.warnings.some(item => item.includes('M2')));
});

test('无效 apiConfig 被隔离而不是中断整份配置', () => {
    const { config, report } = C.normalize(baseConfig({
        good: { source: 'openai', apiUrl: 'https://api.openai.com/v1', key: 'k' },
        broken: 'not-an-object',
        '': { source: 'x', apiUrl: 'https://x' },
    }));
    assert.equal(Object.keys(config.apiConfigs).length, 1);
    assert.ok(config.apiConfigs.good);
    assert.ok(report.skipped.length >= 1);
});

test('同类 mode 冲突时自动分配下一个可用值', () => {
    const { config } = C.normalize(baseConfig({
        a: { source: 'sd-webui', apiUrl: 'http://a', key: '' },
        b: { source: 'comfyui', apiUrl: 'http://b', key: '' },
    }));
    const modes = Object.values(config.apiConfigs).map(item => item.mode);
    assert.equal(new Set(modes).size, 2);
    assert.ok(modes.includes('txt2img'));
});

test('严格模式把跳过项列为错误', () => {
    const result = C.normalize(baseConfig({ broken: 123 }), { strict: true });
    assert.ok(result.report.errors.length > 0);
});

test('迁移摘要可读', () => {
    const result = C.normalize(baseConfig({ 'sd-webui': { source: 'sd-webui', apiUrl: 'http://x' } }));
    const text = C.describe(result.report);
    assert.ok(text.includes('已修复'));
    assert.ok(text.includes('提醒'));
});

test('归一化后的配置可以通过旧版严格校验', () => {
    const modules = loadModules(['config-parser.js', 'config-compat.js', 'model-router.js']);
    const validateConfig = modules.sandbox.validateConfig;
    const raw = baseConfig({
        'sd-webui': { source: 'sd-webui', apiUrl: 'http://127.0.0.1:7860', key: '' },
        'speech-1': { source: 'minimax-speech', apiUrl: 'https://api.minimax.io/v1', key: 'k' },
        'video-1': { source: 'seedance', apiUrl: 'https://ark.cn-beijing.volces.com/api/v3', key: 'k' },
    }, {
        M1: { name: 'M1', inputs: ['W1', 'W1.last'] },
    });
    const normalized = C.normalize(raw).config;
    const validation = validateConfig(normalized);
    // 旧校验仍会因为测试里刻意省略的必填字段报错，但兼容层修掉的两类错误必须消失
    assert.ok(!validation.errors.some(error => error.includes('缺少必填字段 mode')));
    assert.ok(!validation.errors.some(error => error.includes('重复的必然内容源')));
});
