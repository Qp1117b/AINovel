'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const { FormatSystem: F, FormatMediaBridge: B } = loadModules(['formats.js', 'format-media-bridge.js']);

function profile(format, patch) {
    const base = F.normalizeFormatProfile(format, null);
    base.values = Object.assign({}, base.values, patch || {});
    return base;
}

function enabled(format, patch) {
    return profile(format, Object.assign({ applyToGeneration: true }, patch || {}));
}

test('默认关闭时完全沿用旧版 API 配置', () => {
    const base = { apiUrl: 'http://api', key: 'k', model: 'm', width: 512, steps: 20 };
    const result = B.resolve('illustrated', profile('illustrated'), 'image', base);
    assert.equal(result.applied, false);
    assert.deepEqual(result.params, base);
    assert.deepEqual(result.changes, {});
    assert.equal(result.reason.length > 0, true);
});

test('开启后按画布、精细度与质量折算图像参数', () => {
    const base = { apiUrl: 'http://api', model: 'm', width: 512, steps: 10 };
    const result = B.resolve('galgame', enabled('galgame', {
        genSteps: 30, genCfg: 8, resolutionScale: 1.25, imageQuality: 100, genSampler: 'Euler a',
    }), 'image', base, { mode: 'txt2img' });

    assert.equal(result.applied, true);
    assert.equal(result.params.apiUrl, 'http://api');
    assert.equal(result.params.model, 'm');
    assert.equal(result.params.width, 2368);
    assert.equal(result.params.height, 1344);
    assert.equal(result.params.size, '2368x1344');
    assert.equal(result.params.sampler, 'Euler a');
    assert.equal(result.params.quality, 'hd');
    assert.ok(result.params.steps >= 8 && result.params.steps <= 60);
    assert.ok(result.params.cfg_scale >= 1 && result.params.cfg_scale <= 20);
    assert.equal(base.width, 512, '原配置不能被修改');
    assert.ok(B.describeChanges(result).includes('宽=2368'));
});

test('富文本小说按插图比例重算高度并对齐 64 像素', () => {
    const result = B.resolve('illustrated', enabled('illustrated', {
        imageAspect: '4 / 3', resolutionScale: 1, imageQuality: 100,
    }), 'image', {});
    assert.equal(result.params.quality, 'hd');
    assert.equal(result.params.width, 1920);
    assert.equal(result.params.height, 1408);
    assert.equal(result.params.width % 64, 0);
    assert.equal(result.params.height % 64, 0);
});

test('视频形态把帧率、镜头时长与字幕设置映射成参数', () => {
    const result = B.resolve('video', enabled('video', {
        fps: '60', secondsPerShot: 6, hdr10: true, burnSubtitles: true, subtitleSize: 20,
    }), 'video', { model: 'video-model' });
    assert.equal(result.params.model, 'video-model');
    assert.equal(result.params.fps, 60);
    assert.equal(result.params.duration, 6);
    assert.equal(result.params.hdr10, true);
    assert.equal(result.params.burn_subtitles, true);
    assert.equal(result.params.subtitle_size, 20);
});

test('音频形态映射音量与语速', () => {
    const result = B.resolve('galgame', enabled('galgame', {
        bgmVolume: 0.4, voiceVolume: 0.8, textSpeed: 20,
    }), 'audio', {});
    assert.equal(result.params.bgm_volume, 0.4);
    assert.equal(result.params.voice_volume, 0.8);
    assert.equal(result.params.speech_rate, 20);
});

test('风格约束变成提示词后缀，off 时不追加', () => {
    const on = B.resolve('game', enabled('game', { genStylePrompt: 'cinematic' }), 'image', {});
    assert.ok(on.promptSuffix.includes('电影级'));
    const off = B.resolve('game', enabled('game', { genStylePrompt: 'none' }), 'image', {});
    assert.equal(off.promptSuffix, '');
});

test('img2img 模式映射重绘幅度', () => {
    const result = B.resolve('illustrated', enabled('illustrated', { denoisingStrength: 0.4 }), 'image', {}, { mode: 'img2img' });
    assert.equal(result.params.denoising_strength, 0.4);
});

test('预览覆盖六形态与三类媒体', () => {
    const profiles = {};
    for (const format of F.FORMAT_IDS) profiles[format] = enabled(format);
    const preview = B.preview(profiles);
    assert.deepEqual(Object.keys(preview).sort(), [...F.FORMAT_IDS].sort());
    for (const format of F.FORMAT_IDS) {
        assert.deepEqual(Object.keys(preview[format]).sort(), ['audio', 'image', 'video']);
        assert.equal(preview[format].image.applied, true);
    }
});

test('applyToConfig 返回合并后的副本', () => {
    const original = { apiUrl: 'http://api', width: 256 };
    const merged = B.applyToConfig('text', enabled('text'), original, 'image');
    assert.notEqual(merged, original);
    assert.equal(merged.apiUrl, original.apiUrl);
    assert.notEqual(merged.width, original.width);
});

test('非法 profile 不抛错，normalizeFormatProfile 补齐新字段', () => {
    const fallback = B.resolve('text', null, 'image', { width: 100 });
    assert.equal(fallback.applied, false);
    assert.equal(fallback.params.width, 100);

    const normalized = F.normalizeFormatProfile('text', { values: { quality: 'draft' } });
    assert.equal(typeof normalized.values.applyToGeneration, 'boolean');
    assert.equal(normalized.values.applyToGeneration, false);
    assert.equal(normalized.values.genSteps, 28);
    assert.equal(normalized.values.genCfg, 7);
});

test('画质预设的渲染属性在六种形态都不会被规范化丢掉', () => {
    for (const format of F.FORMAT_IDS) {
        const preset = F.applyQualityPreset(format, F.normalizeFormatProfile(format, null), 'ultra');
        const normalized = F.normalizeFormatProfile(format, preset);
        assert.equal(normalized.quality, 'ultra', format);
        assert.equal(normalized.values.imageQuality, 100, `${format} 输出质量`);
        assert.equal(normalized.values.resolutionScale, 1.5, `${format} 渲染倍率`);
        assert.equal(normalized.values.encodingPreset, 'quality', `${format} 编码预设`);
    }
});

test('每种形态的字段定义没有重复 key', () => {
    for (const format of F.FORMAT_IDS) {
        const spec = F.FORMAT_PROFILE_SPECS ? F.FORMAT_PROFILE_SPECS[format] : null;
        if (!spec) continue;
        const keys = spec.groups.reduce((all, group) => all.concat(group.fields.map(field => field.key)), []);
        assert.equal(new Set(keys).size, keys.length, `${format} 字段重复`);
    }
});

test('超清档位的渲染倍率与质量真正进入视频参数', () => {
    const base = F.normalizeFormatProfile('video', null);
    const preset = F.applyQualityPreset('video', base, 'ultra');
    preset.values = Object.assign({}, preset.values, { applyToGeneration: true });
    const result = B.resolve('video', preset, 'video', {});
    const align = (value) => Math.floor(value / 64) * 64;
    assert.equal(result.params.width, align(preset.width * 1.5));
    assert.equal(result.params.height, align(preset.height * 1.5));
    assert.equal(result.params.quality, 100);
    assert.equal(result.applied, true);
});

test('形态提示词包含新的生成参数组，可被上下文预算截断', () => {
    const text = F.formatPrompt(enabled('illustrated'), 'illustrated');
    assert.ok(text.includes('生成参数'));
    assert.ok(text.includes('应用到生成参数'));
    const short = F.formatPrompt(enabled('illustrated'), 'illustrated', { maxChars: 80 });
    assert.ok(short.length <= 81);
    assert.ok(short.endsWith('…'));
});
