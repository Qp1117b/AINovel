    // ║  模块 27：统一资源目录与多模型路由                                 ║
    // ║  ResourceHub — 供应商目录 / 部署归一化 / 回退 / 冷却 / 并发池 / 记账 ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module ResourceHub
     * 把文本、图像、音频、视频统一成“部署（deployment）”，节点只描述能力，
     * 供应商差异收敛在目录与协议适配器里。
     *
     * 路由策略（确定性）：
     *   优先级 → 当前并发 → 成功率 → 最近延迟
     * 失败按指数退避进入冷却；一次请求内自动尝试下一个部署。
     */

    const ResourceHub = (() => {
        const KIND_LABELS = { text: '文本', image: '图像', audio: '音频', video: '视频' };
        const KINDS = ['text', 'image', 'audio', 'video'];

        const TEXT_PRESETS = [
            { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', path: '/chat/completions', models: ['gpt-4.1', 'gpt-4.1-mini', 'gpt-4o', 'o4-mini'], note: '官方 OpenAI；也适用于任何兼容端点', requiresKey: true },
            { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', path: '/chat/completions', models: ['deepseek-chat', 'deepseek-reasoner'], note: '中文长文性价比高', requiresKey: true },
            { id: 'moonshot', name: 'Moonshot', baseUrl: 'https://api.moonshot.cn/v1', path: '/chat/completions', models: ['kimi-k2-0711-preview', 'moonshot-v1-128k'], note: '长上下文', requiresKey: true },
            { id: 'glm', name: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', path: '/chat/completions', models: ['glm-4.5', 'glm-4-plus', 'glm-4-flash'], note: '国内直连', requiresKey: true },
            { id: 'siliconflow', name: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', path: '/chat/completions', models: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-72B-Instruct'], note: '聚合多家开源模型', requiresKey: true },
            { id: 'qwen', name: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', path: '/chat/completions', models: ['qwen-max', 'qwen-plus', 'qwen-turbo'], note: '阿里云 DashScope 兼容模式', requiresKey: true },
            { id: 'minimax', name: 'MiniMax', baseUrl: 'https://api.minimax.chat/v1', path: '/text/chatcompletion_v2', models: ['MiniMax-Text-01', 'abab6.5s-chat'], note: '文本与多模态同一账号', requiresKey: true },
            { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', path: '/chat/completions', models: ['anthropic/claude-sonnet-4', 'google/gemini-2.5-pro', 'deepseek/deepseek-chat'], note: '一个 Key 路由多家模型', requiresKey: true },
            { id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', path: '/chat/completions', models: ['llama-3.3-70b-versatile', 'mixtral-8x7b-32768'], note: '低延迟推理', requiresKey: true },
            { id: 'mistral', name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', path: '/chat/completions', models: ['mistral-large-latest', 'mistral-small-latest'], note: '欧洲合规', requiresKey: true },
            { id: 'ollama', name: 'Ollama', baseUrl: 'http://localhost:11434/v1', path: '/chat/completions', models: ['qwen2.5:14b', 'llama3.1:8b'], note: '本地模型，无需 Key', requiresKey: false },
            { id: 'lmstudio', name: 'LM Studio', baseUrl: 'http://localhost:1234/v1', path: '/chat/completions', models: ['local-model'], note: '本地 OpenAI 兼容服务', requiresKey: false },
            { id: 'pollinations', name: 'Pollinations', baseUrl: 'https://text.pollinations.ai', path: '/openai', models: ['openai', 'mistral'], note: '免 Key 公共端点，稳定性有限', requiresKey: false },
            { id: 'custom', name: '自定义兼容端点', baseUrl: 'https://example.com/v1', path: '/chat/completions', models: ['your-model'], note: '任何 OpenAI 兼容服务', requiresKey: true },
        ];

        const IMAGE_PRESETS = [
            { id: 'openai-image', name: 'OpenAI 图像', baseUrl: 'https://api.openai.com/v1', path: '/images/generations', models: ['gpt-image-1', 'dall-e-3'], note: 'gpt-image-1 支持编辑与透明', requiresKey: true },
            { id: 'siliconflow-image', name: 'SiliconFlow 图像', baseUrl: 'https://api.siliconflow.cn/v1', path: '/images/generations', models: ['black-forest-labs/FLUX.1-schnell', 'Kwai-Kolors/Kolors'], note: 'FLUX / Kolors', requiresKey: true },
            { id: 'ark-image', name: '火山方舟图像', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', path: '/images/generations', models: ['doubao-seedream-3-0-t2i'], note: '豆包 Seedream', requiresKey: true },
            { id: 'minimax-image', name: 'MiniMax 图像', baseUrl: 'https://api.minimax.chat/v1', path: '/image_generation', models: ['image-01'], note: '与文本共用 Key', requiresKey: true },
            { id: 'pollinations-image', name: 'Pollinations 图像', baseUrl: 'https://image.pollinations.ai', path: '/prompt', models: ['flux', 'turbo'], note: '免 Key，适合草稿', requiresKey: false },
            { id: 'comfyui', name: 'ComfyUI', baseUrl: 'http://localhost:8188', path: '/prompt', models: ['workflow'], note: '本地工作流，节点参数最灵活', requiresKey: false },
            { id: 'sdwebui', name: 'SD WebUI', baseUrl: 'http://localhost:7860', path: '/sdapi/v1/txt2img', models: ['sd-xl'], note: '本地 Stable Diffusion', requiresKey: false },
            { id: 'stability', name: 'Stability AI', baseUrl: 'https://api.stability.ai/v2beta', path: '/stable-image/generate/core', models: ['sd3.5-large', 'sd3.5-medium'], note: '官方 Stable Diffusion', requiresKey: true },
        ];

        const AUDIO_PRESETS = [
            { id: 'openai-tts', name: 'OpenAI TTS', baseUrl: 'https://api.openai.com/v1', path: '/audio/speech', models: ['gpt-4o-mini-tts', 'tts-1', 'tts-1-hd'], note: '多语言语音', requiresKey: true },
            { id: 'elevenlabs', name: 'ElevenLabs', baseUrl: 'https://api.elevenlabs.io/v1', path: '/text-to-speech', models: ['eleven_multilingual_v2', 'eleven_turbo_v2_5'], note: '角色音色克隆', requiresKey: true },
            { id: 'minimax-speech', name: 'MiniMax Speech', baseUrl: 'https://api.minimax.io/v1', path: '/t2a_v2', models: ['speech-2.8-hd', 'speech-2.8-turbo', 'speech-2.6-hd'], note: '中文角色音色丰富，国内可用 api.minimax.chat', requiresKey: true },
            { id: 'siliconflow-audio', name: 'SiliconFlow 语音', baseUrl: 'https://api.siliconflow.cn/v1', path: '/audio/speech', models: ['FunAudioLLM/CosyVoice2-0.5B'], note: '开源 CosyVoice', requiresKey: true },
            { id: 'azure-speech', name: 'Azure 语音', baseUrl: 'https://eastasia.tts.speech.microsoft.com', path: '/cognitiveservices/v1', models: ['zh-CN-XiaoxiaoNeural'], note: '企业级 TTS', requiresKey: true },
            { id: 'fish-audio', name: 'Fish Audio', baseUrl: 'https://api.fish.audio/v1', path: '/tts', models: ['fish-speech-1.5'], note: '声音克隆', requiresKey: true },
        ];

        const VIDEO_PRESETS = [
            { id: 'minimax-video', name: 'MiniMax H3 海螺', baseUrl: 'https://api.minimax.io', path: '/v2/video_generation', models: ['MiniMax-H3', 'MiniMax-H3-Highspeed', 'MiniMax-H3-Lite', 'MiniMax-H3-Max'], note: '文生/图生/参考生视频，国内可用 api.minimax.chat', requiresKey: true },
            { id: 'ark-video', name: '火山方舟 Seedance', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', path: '/contents/generations/tasks', models: ['doubao-seedance-2-5-260628', 'doubao-seedance-2-0-260128'], note: 'Seedance 2.5 / 2.0，有声视频', requiresKey: true },
            { id: 'runway', name: 'Runway', baseUrl: 'https://api.dev.runwayml.com/v1', path: '/image_to_video', models: ['gen4_turbo'], note: '镜头运动控制强', requiresKey: true },
            { id: 'kling', name: '可灵 Kling', baseUrl: 'https://api.klingai.com/v1', path: '/videos/text2video', models: ['kling-v2'], note: '国内视频生成', requiresKey: true },
            { id: 'luma', name: 'Luma', baseUrl: 'https://api.lumalabs.ai/dream-machine/v1', path: '/generations', models: ['ray-2'], note: 'Dream Machine', requiresKey: true },
            { id: 'pika', name: 'Pika', baseUrl: 'https://api.pika.art/v1', path: '/generate', models: ['pika-2.0'], note: '短视频风格化', requiresKey: true },
        ];

        const DEFAULT_ROUTER = {
            cooldownBaseMs: 30000,
            cooldownMaxMs: 600000,
            defaultConcurrency: 2,
            defaultTimeoutMs: 120000,
        };

        function num(value, fallback) {
            const parsed = typeof value === 'number' ? value : Number(value);
            return Number.isFinite(parsed) ? parsed : fallback;
        }

        function str(value, fallback) {
            return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
        }

        function joinUrl(baseUrl, path) {
            if (!path) return String(baseUrl || '');
            if (/^https?:\/\//i.test(path)) return path;
            const base = String(baseUrl || '').replace(/\/+$/, '');
            const suffix = String(path).startsWith('/') ? path : `/${path}`;
            return `${base}${suffix}`;
        }

        function normalizeDeployment(raw, index) {
            const source = raw && typeof raw === 'object' ? raw : {};
            const kind = KINDS.includes(source.kind) ? source.kind : (KINDS.includes(source.type) ? source.type : 'text');
            return {
                id: str(source.id, `${kind}-${index === undefined ? 0 : index}`),
                kind,
                provider: str(source.provider, str(source.source, 'custom')),
                name: str(source.name, str(source.provider, str(source.source, '自定义'))),
                baseUrl: str(source.baseUrl, str(source.apiUrl, '')),
                path: str(source.path, kind === 'text' ? '/chat/completions' : ''),
                model: str(source.model, ''),
                apiKey: str(source.apiKey, str(source.key, '')),
                protocol: str(source.protocol, kind === 'text' ? 'openai-chat' : kind),
                priority: num(source.priority, index === undefined ? 100 : index),
                concurrency: Math.max(1, Math.round(num(source.concurrency, DEFAULT_ROUTER.defaultConcurrency))),
                rpm: Math.max(0, Math.round(num(source.rpm, 0))),
                timeoutMs: Math.max(1000, Math.round(num(source.timeoutMs, DEFAULT_ROUTER.defaultTimeoutMs))),
                enabled: source.enabled !== false,
                tags: Array.isArray(source.tags) ? source.tags.slice() : [],
                note: str(source.note, ''),
            };
        }

        function catalog() {
            return {
                text: TEXT_PRESETS.map((preset) => Object.assign({ kind: 'text' }, preset)),
                image: IMAGE_PRESETS.map((preset) => Object.assign({ kind: 'image' }, preset)),
                audio: AUDIO_PRESETS.map((preset) => Object.assign({ kind: 'audio' }, preset)),
                video: VIDEO_PRESETS.map((preset) => Object.assign({ kind: 'video' }, preset)),
            };
        }

        function presetById(kind, id) {
            const group = catalog()[kind] || [];
            return group.find((preset) => preset.id === id) || null;
        }

        /**
         * 把旧版 CONFIG.apiConfigs 归一化成部署列表。
         * 旧配置字段：{ type, source, apiUrl, key, model, timeout, mode }
         */
        function deploymentsFromApiConfigs(apiConfigs) {
            const list = [];
            if (!apiConfigs || typeof apiConfigs !== 'object') return list;
            let index = 0;
            for (const [id, config] of Object.entries(apiConfigs)) {
                if (!config || typeof config !== 'object') continue;
                const kind = KINDS.includes(config.type) ? config.type : 'text';
                const preset = presetById(kind, config.source);
                list.push(normalizeDeployment({
                    id,
                    kind,
                    provider: config.source || 'custom',
                    name: config.name || (preset ? preset.name : id),
                    baseUrl: config.apiUrl || (preset ? preset.baseUrl : ''),
                    path: config.path || (preset ? preset.path : ''),
                    model: config.model || (preset ? preset.models[0] : ''),
                    apiKey: config.key || config.apiKey || '',
                    priority: config.priority === undefined ? index : config.priority,
                    concurrency: config.concurrency,
                    rpm: config.rpm,
                    timeoutMs: config.timeout,
                    enabled: config.enabled !== false,
                    tags: config.tags,
                    note: config.note || '',
                }, index));
                index += 1;
            }
            return list;
        }

        function mergeDeployments(deployments, overrides) {
            const map = new Map();
            for (const deployment of deployments || []) {
                map.set(deployment.id, normalizeDeployment(deployment));
            }
            for (const override of overrides || []) {
                if (!override || !override.id) continue;
                const current = map.get(override.id);
                if (current) {
                    map.set(override.id, normalizeDeployment(Object.assign({}, current, override)));
                } else {
                    map.set(override.id, normalizeDeployment(override));
                }
            }
            return Array.from(map.values());
        }

        function buildHeaders(deployment) {
            const headers = { 'Content-Type': 'application/json' };
            if (deployment.apiKey) headers.Authorization = `Bearer ${deployment.apiKey}`;
            if (deployment.provider === 'openrouter') {
                headers['HTTP-Referer'] = 'https://github.com/nosay137/novel-creator';
                headers['X-Title'] = 'Novel Creator Studio';
            }
            return headers;
        }

        function buildChatRequest(deployment, message, overrides) {
            const extra = overrides || {};
            const body = Object.assign({
                model: deployment.model,
                messages: [{ role: 'user', content: String(message || '') }],
            }, extra);
            return {
                url: joinUrl(deployment.baseUrl, deployment.path || '/chat/completions'),
                headers: buildHeaders(deployment),
                body,
            };
        }

        async function callChat(deployment, message, options) {
            const opts = options || {};
            const fetchImpl = opts.fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
            if (typeof fetchImpl !== 'function') throw new Error('当前环境没有 fetch');
            const request = buildChatRequest(deployment, message, opts.overrides);
            const response = await fetchImpl(request.url, {
                method: 'POST',
                headers: request.headers,
                body: JSON.stringify(request.body),
                signal: opts.signal,
            });
            if (!response.ok) {
                const text = await response.text();
                throw new Error(`HTTP ${response.status}: ${String(text || '').slice(0, 300)}`);
            }
            const data = await response.json();
            const text = data && data.choices && data.choices[0]
                ? (data.choices[0].message ? data.choices[0].message.content : data.choices[0].text)
                : (data && data.output ? data.output.text : '');
            if (!text) throw new Error('响应中没有可用文本');
            return String(text);
        }

        async function probeDeployment(deployment, options) {
            const opts = options || {};
            if (deployment.kind !== 'text') {
                return { ok: true, skipped: true, latencyMs: 0, message: `${KIND_LABELS[deployment.kind]}供应商请用生成节点实测` };
            }
            const fetchImpl = opts.fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
            if (typeof fetchImpl !== 'function') return { ok: false, latencyMs: 0, message: '当前环境没有 fetch' };
            const started = Date.now();
            const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timer = controller ? setTimeout(() => controller.abort(), deployment.timeoutMs || 10000) : null;
            try {
                const request = buildChatRequest(deployment, 'ping', { max_tokens: 1 });
                const response = await fetchImpl(request.url, {
                    method: 'POST',
                    headers: request.headers,
                    body: JSON.stringify(request.body),
                    signal: controller ? controller.signal : undefined,
                });
                const latencyMs = Date.now() - started;
                if (response.status >= 500) {
                    return { ok: false, status: response.status, latencyMs, message: `HTTP ${response.status}` };
                }
                return { ok: true, status: response.status, latencyMs, message: `端点可达 · ${latencyMs}ms` };
            } catch (error) {
                return { ok: false, latencyMs: Date.now() - started, message: error && error.message ? error.message : String(error) };
            } finally {
                if (timer) clearTimeout(timer);
            }
        }

        function abortError() {
            const error = new Error('请求已中断');
            error.name = 'AbortError';
            return error;
        }

        class ModelRouter {
            constructor(options) {
                const opts = options || {};
                this.deployments = (opts.deployments || []).map((item, index) => normalizeDeployment(item, index));
                this.defaults = Object.assign({}, DEFAULT_ROUTER, opts.defaults || {});
                this._now = typeof opts.now === 'function' ? opts.now : () => Date.now();
                this._sleep = typeof opts.sleep === 'function' ? opts.sleep : (ms) => new Promise((resolve) => setTimeout(resolve, ms));
                this._stats = new Map();
            }

            _statsFor(id) {
                if (!this._stats.has(id)) {
                    this._stats.set(id, {
                        active: 0,
                        queue: [],
                        calls: 0,
                        ok: 0,
                        fail: 0,
                        consecutiveFailures: 0,
                        cooldownUntil: 0,
                        lastError: '',
                        lastLatencyMs: 0,
                        latencies: [],
                        requestTimes: [],
                    });
                }
                return this._stats.get(id);
            }

            list() {
                return this.deployments.slice();
            }

            add(deployment) {
                const normalized = normalizeDeployment(deployment, this.deployments.length);
                this.deployments.push(normalized);
                return normalized;
            }

            remove(id) {
                const index = this.deployments.findIndex((item) => item.id === id);
                if (index >= 0) this.deployments.splice(index, 1);
                this._stats.delete(id);
                return index >= 0;
            }

            setEnabled(id, enabled) {
                const deployment = this.deployments.find((item) => item.id === id);
                if (!deployment) return false;
                deployment.enabled = Boolean(enabled);
                return true;
            }

            setPriority(id, priority) {
                const deployment = this.deployments.find((item) => item.id === id);
                if (!deployment) return false;
                deployment.priority = num(priority, deployment.priority);
                return true;
            }

            cooldownRemaining(deployment) {
                const stats = this._statsFor(deployment.id);
                return Math.max(0, stats.cooldownUntil - this._now());
            }

            candidates(request) {
                const req = request || {};
                const kind = req.kind || 'text';
                const model = req.model ? String(req.model).toLowerCase() : '';
                const tags = Array.isArray(req.tags) ? req.tags : [];
                const exclude = new Set(req.exclude || []);
                return this.deployments
                    .filter((deployment) => deployment.enabled && deployment.kind === kind && !exclude.has(deployment.id))
                    .filter((deployment) => {
                        if (!model) return true;
                        return deployment.model.toLowerCase() === model || deployment.model.toLowerCase().includes(model);
                    })
                    .filter((deployment) => {
                        if (tags.length === 0) return true;
                        return tags.every((tag) => deployment.tags.includes(tag));
                    })
                    .filter((deployment) => this.cooldownRemaining(deployment) === 0)
                    .sort((a, b) => {
                        if (a.priority !== b.priority) return a.priority - b.priority;
                        const sa = this._statsFor(a.id);
                        const sb = this._statsFor(b.id);
                        if (sa.active !== sb.active) return sa.active - sb.active;
                        const ra = sa.ok / Math.max(1, sa.ok + sa.fail);
                        const rb = sb.ok / Math.max(1, sb.ok + sb.fail);
                        if (ra !== rb) return rb - ra;
                        return a.id.localeCompare(b.id);
                    });
            }

            async _acquire(deployment, signal) {
                const stats = this._statsFor(deployment.id);
                if (signal && signal.aborted) throw abortError();

                if (deployment.rpm > 0) {
                    while (true) {
                        const now = this._now();
                        stats.requestTimes = stats.requestTimes.filter((time) => now - time < 60000);
                        if (stats.requestTimes.length < deployment.rpm) break;
                        const wait = Math.max(50, 60000 - (now - stats.requestTimes[0]));
                        await this._sleep(wait);
                    }
                }

                const takeSlot = () => {
                    stats.active += 1;
                    stats.requestTimes.push(this._now());
                    let released = false;
                    return () => {
                        if (released) return;
                        released = true;
                        stats.active = Math.max(0, stats.active - 1);
                        const next = stats.queue.shift();
                        if (next) next();
                    };
                };

                if (stats.active < deployment.concurrency) return takeSlot();

                return new Promise((resolve, reject) => {
                    let settled = false;
                    const waiter = () => {
                        if (settled) return;
                        settled = true;
                        resolve(takeSlot());
                    };
                    stats.queue.push(waiter);
                    if (signal) {
                        const onAbort = () => {
                            if (settled) return;
                            settled = true;
                            const index = stats.queue.indexOf(waiter);
                            if (index >= 0) stats.queue.splice(index, 1);
                            reject(abortError());
                        };
                        signal.addEventListener('abort', onAbort, { once: true });
                    }
                });
            }

            recordSuccess(deployment, latencyMs) {
                const stats = this._statsFor(deployment.id);
                stats.calls += 1;
                stats.ok += 1;
                stats.consecutiveFailures = 0;
                stats.cooldownUntil = 0;
                stats.lastError = '';
                stats.lastLatencyMs = latencyMs;
                stats.latencies.push(latencyMs);
                if (stats.latencies.length > 30) stats.latencies.shift();
            }

            recordFailure(deployment, error, latencyMs) {
                const stats = this._statsFor(deployment.id);
                stats.calls += 1;
                stats.fail += 1;
                stats.consecutiveFailures += 1;
                stats.lastLatencyMs = latencyMs;
                stats.lastError = error && error.message ? error.message : String(error);
                const exponent = Math.min(8, stats.consecutiveFailures - 1);
                const backoff = Math.min(this.defaults.cooldownMaxMs, this.defaults.cooldownBaseMs * Math.pow(2, exponent));
                stats.cooldownUntil = this._now() + backoff;
            }

            /**
             * 依次尝试候选部署。handler(deployment, ctx) 返回结果。
             * 返回 { value, deployment, attempts }；全部失败时抛出带 attempts 的错误。
             */
            async run(request, handler, options) {
                const opts = options || {};
                const candidates = opts.candidates || this.candidates(request);
                if (candidates.length === 0) {
                    const error = new Error(`没有可用的${KIND_LABELS[(request && request.kind) || 'text']}部署`);
                    error.attempts = [];
                    throw error;
                }
                const attempts = [];
                for (const deployment of candidates) {
                    if (opts.signal && opts.signal.aborted) throw abortError();
                    const release = await this._acquire(deployment, opts.signal);
                    const started = this._now();
                    try {
                        const value = await handler(deployment, { signal: opts.signal, attempt: attempts.length + 1 });
                        this.recordSuccess(deployment, this._now() - started);
                        return { value, deployment, attempts };
                    } catch (error) {
                        if (error && error.name === 'AbortError') throw error;
                        this.recordFailure(deployment, error, this._now() - started);
                        attempts.push({ id: deployment.id, provider: deployment.provider, error: error && error.message ? error.message : String(error) });
                    } finally {
                        release();
                    }
                }
                const error = new Error(`全部 ${attempts.length} 个部署失败：${attempts.map((item) => item.id).join(' → ')}`);
                error.attempts = attempts;
                throw error;
            }

            async chat(message, options) {
                const opts = options || {};
                return this.run(Object.assign({ kind: 'text' }, opts.request || {}), (deployment, ctx) => callChat(deployment, message, {
                    fetchImpl: opts.fetchImpl,
                    overrides: opts.overrides,
                    signal: ctx.signal,
                }), opts);
            }

            snapshot() {
                return this.deployments.map((deployment) => {
                    const stats = this._statsFor(deployment.id);
                    const sorted = stats.latencies.slice().sort((a, b) => a - b);
                    const p50 = sorted.length === 0 ? 0 : sorted[Math.floor(sorted.length / 2)];
                    return {
                        id: deployment.id,
                        name: deployment.name,
                        kind: deployment.kind,
                        provider: deployment.provider,
                        model: deployment.model,
                        baseUrl: deployment.baseUrl,
                        enabled: deployment.enabled,
                        priority: deployment.priority,
                        concurrency: deployment.concurrency,
                        active: stats.active,
                        queued: stats.queue.length,
                        calls: stats.calls,
                        ok: stats.ok,
                        fail: stats.fail,
                        successRate: stats.calls === 0 ? null : Math.round((stats.ok / stats.calls) * 100),
                        consecutiveFailures: stats.consecutiveFailures,
                        cooldownMs: this.cooldownRemaining(deployment),
                        lastLatencyMs: stats.lastLatencyMs,
                        p50LatencyMs: p50,
                        lastError: stats.lastError,
                    };
                });
            }

            resetStats() {
                this._stats.clear();
            }
        }

        function createRouter(apiConfigs, overrides) {
            return new ModelRouter({ deployments: mergeDeployments(deploymentsFromApiConfigs(apiConfigs), overrides) });
        }

        return {
            KIND_LABELS,
            KINDS,
            DEFAULT_ROUTER,
            catalog,
            presetById,
            normalizeDeployment,
            deploymentsFromApiConfigs,
            mergeDeployments,
            buildHeaders,
            buildChatRequest,
            callChat,
            probeDeployment,
            ModelRouter,
            createRouter,
            joinUrl,
        };
    })();
