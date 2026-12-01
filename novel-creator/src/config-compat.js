    // ║  模块 47：配置兼容层                                              ║
    // ║  ConfigCompat — 迁移 / 补全 / 隔离坏配置，避免一份文件全盘失败        ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module ConfigCompat
     *
     * 设计目标：配置系统应该“尽量可用，明确报告”，而不是“一处不合法，整份不能用”。
     *
     * - 推断缺失的 type / mode（sd-webui → image/txt2img，minimax-speech → audio/tts ...）
     * - 用 ResourceHub 供应商目录补全 apiUrl / model
     * - 提示 Agent inputs 里完全相同的重复项（W1 与 W1.last 属于不同内容源，保留原样）
     * - 隔离无法识别的 apiConfig 条目，记录到报告而不是抛错
     *
     * normalize() 不修改传入对象，返回 { config, report }。
     */

    const ConfigCompat = (() => {

        const KNOWN_MODES = {
            text: ['txt-txt'],
            image: ['txt2img', 'img2img', 'fusion'],
            audio: ['tts', 'music-generation', 'voice-cloning', 'audio-editing', 'music', 'voice', 'audio'],
            video: ['text2video', 'image2video', 'reference2video', 'video'],
        };

        const TYPE_HINTS = [
            [/minimax-speech|speech|tts|cosyvoice|海螺语音/i, 'audio'],
            [/minimax-video|minimax-h3|ark-video|seedance|kling|可灵|video|视频/i, 'video'],
            [/sd-webui|stable-diffusion|comfy|image|imagegen|绘图|生图/i, 'image'],
        ];

        function record(value) {
            return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
        }

        function str(value, fallback) {
            return typeof value === 'string' && value.trim() ? value.trim() : (fallback === undefined ? '' : fallback);
        }

        function clone(value) {
            try { return JSON.parse(JSON.stringify(value || {})); } catch (_) { return {}; }
        }

        function inferType(id, config) {
            if (['text', 'image', 'audio', 'video'].includes(config.type)) return config.type;
            const haystack = `${id} ${config.source || ''} ${config.model || ''} ${config.apiUrl || ''}`;
            for (const [pattern, type] of TYPE_HINTS) {
                if (pattern.test(haystack)) return type;
            }
            return 'text';
        }

        function presetFor(config, type) {
            if (typeof ResourceHub === 'undefined' || !ResourceHub.catalog) return {};
            const catalog = ResourceHub.catalog() || {};
            const groups = [type, 'text', 'image', 'audio', 'video'];
            const source = str(config.source).toLowerCase();
            for (const group of groups) {
                const list = catalog[group] || [];
                const found = list.find(item => {
                    const id = str(item && item.id).toLowerCase();
                    const name = str(item && item.name).toLowerCase();
                    return source && (id === source || name === source || id.includes(source) || source.includes(id));
                });
                if (found) return found;
            }
            return {};
        }

        function inferMode(type, config, used) {
            const desired = str(config.mode);
            if (KNOWN_MODES[type].includes(desired) && !used.has(desired)) return desired;
            for (const mode of KNOWN_MODES[type]) {
                if (!used.has(mode)) return mode;
            }
            return '';
        }

        function normalize(raw, options) {
            const opts = options || {};
            const source = clone(raw);
            const config = source;
            const report = {
                fixed: [],
                warnings: [],
                skipped: [],
                errors: [],
                apiConfigs: {},
            };

            // ---------- apiConfigs ----------
            const rawApis = config.apiConfigs;
            if (!rawApis || typeof rawApis !== 'object' || Array.isArray(rawApis)) {
                config.apiConfigs = {};
                report.fixed.push('缺少 apiConfigs，已创建空对象');
            } else {
                const usedModes = { text: new Set(), image: new Set(), audio: new Set(), video: new Set() };
                const normalizedApis = {};
                for (const [id, rawConfig] of Object.entries(rawApis)) {
                    const key = str(id);
                    if (!key || !rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
                        report.skipped.push(`apiConfigs.${id || '(空ID)'} 不是有效配置对象`);
                        continue;
                    }
                    const item = clone(rawConfig);
                    const oldType = item.type;
                    const type = inferType(key, item);
                    if (type !== oldType) {
                        report.fixed.push(`apiConfigs.${key}: type ${str(oldType, '缺失')} → ${type}`);
                    }
                    item.type = type;

                    const preset = presetFor(item, type);
                    if (!str(item.apiUrl) && str(preset.baseUrl || preset.apiUrl)) {
                        item.apiUrl = str(preset.baseUrl || preset.apiUrl);
                        report.fixed.push(`apiConfigs.${key}: 用供应商目录补全 apiUrl`);
                    }
                    if (!str(item.model) && str(preset.models && preset.models[0])) {
                        item.model = preset.models[0];
                        report.fixed.push(`apiConfigs.${key}: 用供应商目录补全 model`);
                    }
                    if (!str(item.source) && str(preset.id)) {
                        item.source = preset.id;
                    }

                    const mode = inferMode(type, item, usedModes[type]);
                    if (!mode) {
                        report.skipped.push(`apiConfigs.${key}: 同类 mode 已用尽，跳过该配置`);
                        continue;
                    }
                    if (mode !== item.mode) {
                        if (item.mode) report.fixed.push(`apiConfigs.${key}: mode ${item.mode} → ${mode}`);
                        else report.fixed.push(`apiConfigs.${key}: 补充 mode=${mode}`);
                    }
                    item.mode = mode;
                    usedModes[type].add(mode);
                    if (item.enabled === undefined) item.enabled = true;

                    if (!str(item.key)) {
                        report.warnings.push(`apiConfigs.${key}: 未配置 key，连通性测试会失败`);
                    }
                    normalizedApis[key] = item;
                    report.apiConfigs[key] = { type, mode, source: str(item.source), hasKey: Boolean(str(item.key)) };
                }
                config.apiConfigs = normalizedApis;
            }

            // ---------- agents ----------
            if (config.agents && typeof config.agents === 'object' && !Array.isArray(config.agents)) {
                for (const [agentKey, rawAgent] of Object.entries(config.agents)) {
                    if (!rawAgent || typeof rawAgent !== 'object') continue;
                    const agent = rawAgent;
                    if (!Array.isArray(agent.inputs)) {
                        agent.inputs = [];
                        report.fixed.push(`Agent ${agentKey}: inputs 不是数组，已置空`);
                    } else {
                        // 注意：W1 与 W1.last / W1.raw 是不同的内容（本章 vs 上一章 vs 原始输出），
                        // 不能按“同源”去重，否则会破坏 inputMode/autoConfig/inputPrompts 的平行数组
                        // 以及 inputTemplate 的占位符数量。这里只提示完全相同的重复项，保持数据原样。
                        const seen = new Set();
                        for (const input of agent.inputs) {
                            if (seen.has(input) && input !== 'auto' && input !== 'user') {
                                report.warnings.push(`Agent ${agentKey}: inputs 中 "${input}" 重复出现，已保留原样`);
                            }
                            seen.add(input);
                        }
                    }
                    if (agent.apiConfigId && !config.apiConfigs[agent.apiConfigId]) {
                        report.warnings.push(`Agent ${agentKey}: 引用的 apiConfigId ${agent.apiConfigId} 不存在，已清空`);
                        agent.apiConfigId = '';
                    }
                }
            }

            // ---------- 数值字段兜底 ----------
            const numericDefaults = {
                maxStateBooks: 5,
                stateTypeLimit: 20,
                maxConsecutiveReflows: 3,
                maxReflowDepth: 100,
            };
            for (const [key, fallback] of Object.entries(numericDefaults)) {
                const value = Number(config[key]);
                if (!Number.isFinite(value) || value <= 0) {
                    config[key] = fallback;
                    report.fixed.push(`${key}: 使用默认值 ${fallback}`);
                }
            }

            if (opts.strict) {
                report.errors = [...report.skipped];
            }
            return { config, report };
        }

        /** 给 UI 用的一行摘要 */
        function describe(report) {
            if (!report) return '';
            const parts = [];
            if (report.fixed.length) parts.push(`已修复 ${report.fixed.length} 项`);
            if (report.skipped.length) parts.push(`跳过 ${report.skipped.length} 项`);
            if (report.warnings.length) parts.push(`提醒 ${report.warnings.length} 项`);
            return parts.join(' · ') || '无需迁移';
        }

        return { normalize, describe, KNOWN_MODES };
    })();
