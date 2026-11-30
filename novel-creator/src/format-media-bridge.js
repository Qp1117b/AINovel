    // ║  模块 40：形态生成参数桥                                          ║
    // ║  FormatMediaBridge — 把六形态初始属性折算成真实 API 参数             ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module FormatMediaBridge
     *
     * 解决“设置只存本机、不进生成”的最后一公里：
     *   - 分辨率 / 画布 / 渲染倍率 / 图片比例 → width、height、size
     *   - 精细度 / 输出质量 / 步数 / CFG → steps、cfg_scale、quality
     *   - 帧率 / 单镜头秒数 / HDR → fps、duration、hdr10
     *   - 风格约束 → promptSuffix（追加到图像提示词）
     *
     * 默认完全不覆盖旧版 API 配置：只有形态设置里的「应用到生成参数」打开才生效。
     */

    const FormatMediaBridge = (() => {

        const STYLE_PROMPTS = {
            detail: '细节丰富，保留材质纹理、环境线索与连续动作，避免元素重复。',
            cinematic: '电影级布光，宽银幕构图，层次分明的明暗与景深。',
            anime: '二次元赛璐璐风格，干净线条，平整上色，角色表情清晰。',
        };

        function number(value, fallback, min, max) {
            const parsed = typeof value === 'number' ? value : Number(value);
            if (!Number.isFinite(parsed)) return fallback;
            return Math.min(max, Math.max(min, parsed));
        }

        function text(value, fallback) {
            return typeof value === 'string' && value.trim() ? value.trim() : fallback;
        }

        function align64(value) {
            // 向下对齐：生成分辨率不应超过用户设定的画布，避免显存超限
            return Math.max(64, Math.floor(Number(value) / 64) * 64);
        }

        function aspectOf(value) {
            const match = /^(\d+)\s*\/\s*(\d+)$/.exec(text(value, ''));
            if (!match) return null;
            const width = Number(match[1]);
            const height = Number(match[2]);
            if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
            return { width, height };
        }

        function normalizedProfile(format, profile) {
            if (typeof FormatSystem === 'undefined' || !FormatSystem.normalizeFormatProfile) {
                return {
                    quality: 'standard',
                    detail: 70,
                    width: 1920,
                    height: 1080,
                    values: {},
                };
            }
            return FormatSystem.normalizeFormatProfile(format || 'text', profile);
        }

        function setChange(base, changes, key, value) {
            if (base[key] === value) return;
            base[key] = value;
            changes[key] = value;
        }

        /**
         * 把形态设置折算成 API 参数。
         * @param {string} format 形态 id
         * @param {object} profile 形态规格（FormatSystem profile）
         * @param {'image'|'video'|'audio'|'text'} kind 媒体类型
         * @param {object} base 原有 API 配置，不会被修改
         * @param {object} options 可传 mode（txt2img / img2img / fusion）
         */
        function resolve(format, profile, kind, base, options) {
            const opts = options || {};
            const prof = normalizedProfile(format, profile);
            const values = prof.values || {};
            const params = Object.assign({}, base && typeof base === 'object' ? base : {});
            const changes = {};

            if (values.applyToGeneration !== true) {
                return {
                    applied: false,
                    reason: '未开启形态设置里的「应用到生成参数」',
                    format,
                    kind,
                    profileQuality: prof.quality,
                    params,
                    changes,
                    promptSuffix: '',
                };
            }

            const detail = number(prof.detail, 70, 0, 100);
            const quality = text(prof.quality, 'standard');
            const qualityBoost = { draft: 0.85, standard: 1, high: 1.15, ultra: 1.3 }[quality] || 1;
            const scale = number(values.resolutionScale, 1, 0.5, 2);
            const stylePrompt = STYLE_PROMPTS[values.genStylePrompt] || '';
            let width = align64(number(prof.width, 1920, 320, 7680) * scale);
            let height = align64(number(prof.height, 1080, 240, 4320) * scale);

            if (kind === 'image') {
                const aspect = aspectOf(values.imageAspect);
                if (aspect) height = align64(width * aspect.height / aspect.width);
                setChange(params, changes, 'width', width);
                setChange(params, changes, 'height', height);
                setChange(params, changes, 'size', `${width}x${height}`);
                const steps = Math.round(number(values.genSteps, 28, 8, 60) * qualityBoost * (0.7 + detail / 100 * 0.6));
                setChange(params, changes, 'steps', number(steps, 28, 8, 60));
                const cfg = number(values.genCfg, 7, 1, 20) * (0.85 + detail / 100 * 0.3);
                setChange(params, changes, 'cfg_scale', Number(cfg.toFixed(2)));
                const sampler = text(values.genSampler, 'auto');
                if (sampler && sampler !== 'auto') setChange(params, changes, 'sampler', sampler);
                const imageQuality = number(values.imageQuality, 85, 30, 100);
                setChange(params, changes, 'quality', imageQuality >= 95 ? 'hd' : imageQuality <= 50 ? 'low' : 'standard');
                if (opts.mode === 'img2img' && typeof values.denoisingStrength === 'number') {
                    setChange(params, changes, 'denoising_strength', number(values.denoisingStrength, 0.55, 0, 1));
                }
            } else if (kind === 'video') {
                setChange(params, changes, 'width', width);
                setChange(params, changes, 'height', height);
                setChange(params, changes, 'size', `${width}x${height}`);
                const fps = number(values.fps, 30, 12, 120);
                setChange(params, changes, 'fps', fps);
                const seconds = number(values.secondsPerShot, 8, 1, 60);
                setChange(params, changes, 'duration', seconds);
                if (values.hdr10 === true) setChange(params, changes, 'hdr10', true);
                if (values.burnSubtitles === true) setChange(params, changes, 'burn_subtitles', true);
                setChange(params, changes, 'subtitle_size', number(values.subtitleSize, 18, 10, 48));
                setChange(params, changes, 'quality', number(values.imageQuality, 85, 30, 100));
            } else if (kind === 'audio') {
                if (typeof values.bgmVolume === 'number') setChange(params, changes, 'bgm_volume', number(values.bgmVolume, 0.65, 0, 1));
                if (typeof values.voiceVolume === 'number') setChange(params, changes, 'voice_volume', number(values.voiceVolume, 0.9, 0, 1));
                if (typeof values.textSpeed === 'number') setChange(params, changes, 'speech_rate', number(values.textSpeed, 28, 10, 80));
            }

            return {
                applied: true,
                reason: '',
                format,
                kind,
                profileQuality: quality,
                params,
                changes,
                promptSuffix: stylePrompt,
            };
        }

        /** 直接把折算结果合并进一份 API 配置（原对象不变） */
        function applyToConfig(format, profile, config, kind, options) {
            const resolved = resolve(format, profile, kind, config, options);
            return resolved.params;
        }

        /** 六形态 × 四类的参数预览，供 UI 一次展示 */
        function preview(profiles) {
            const source = profiles && typeof profiles === 'object' ? profiles : {};
            const formats = (typeof FormatSystem !== 'undefined' && FormatSystem.FORMAT_IDS)
                ? FormatSystem.FORMAT_IDS
                : ['text', 'illustrated', 'interactive', 'galgame', 'video', 'game'];
            const result = {};
            for (const format of formats) {
                result[format] = {};
                for (const kind of ['image', 'video', 'audio']) {
                    result[format][kind] = resolve(format, source[format], kind, {});
                }
            }
            return result;
        }

        function describeChanges(result) {
            if (!result || !result.applied) return text(result && result.reason, '未应用');
            const labels = {
                width: '宽', height: '高', size: '尺寸', steps: '步数', cfg_scale: 'CFG',
                sampler: '采样器', quality: '质量', fps: '帧率', duration: '镜头秒数',
                hdr10: 'HDR10', burn_subtitles: '烧录字幕', subtitle_size: '字幕字号',
                bgm_volume: 'BGM 音量', voice_volume: '语音音量', speech_rate: '语速',
                denoising_strength: '重绘幅度',
            };
            const parts = Object.entries(result.changes || {}).map(([key, value]) => `${labels[key] || key}=${value}`);
            return parts.length > 0 ? parts.join(' · ') : '参数已与配置一致';
        }

        return { resolve, applyToConfig, preview, describeChanges, STYLE_PROMPTS };
    })();
