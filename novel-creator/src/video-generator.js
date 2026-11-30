    // ║  模块 44：视频生成调度                                            ║
    // ║  VideoGenerator — MiniMax H3 / Seedance / 可灵 + 轮询下载 + 并发池   ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module VideoGenerator
     *
     * 参考 2026 年主流视频 API 的异步任务模型（提交 → task_id → 轮询 → 下载）：
     *
     * - MiniMax H3（海外 api.minimax.io / 国内 api.minimax.chat）：
     *     POST /v2/video_generation  → { task_id }
     *     GET  /v2/query/video_generation/{task_id} → { task: { status, content: { url } } }
     *     status: queued / running / succeeded / failed
     *
     * - Seedance（火山方舟 Ark）：
     *     POST {base}/api/v3/contents/generations/tasks → { id }
     *     GET  {base}/api/v3/contents/generations/tasks/{id}
     *       → { status, content: { video_url } }
     *     status: queued / running / succeeded / failed / cancelled / expired
     *
     * - 可灵 Kling：POST /videos/text2video → task_id；GET /videos/text2video/{id}
     * - generic：可直接返回 URL，也可按上面任意任务形状轮询
     *
     * 已移除废弃的 Sora 分支。模块不依赖 DOM 或酒馆：fetch / sleep / 存储全部可注入。
     */

    const VideoGenerator = (() => {

        const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
        const RATIOS = ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'];

        function str(value, fallback) {
            return typeof value === 'string' && value.trim() ? value.trim() : (fallback === undefined ? '' : fallback);
        }

        function num(value, fallback, min, max) {
            const parsed = typeof value === 'number' ? value : Number(value);
            if (!Number.isFinite(parsed)) return fallback;
            return Math.min(max, Math.max(min, parsed));
        }

        function record(value) {
            return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
        }

        function bytesToBase64(bytes) {
            const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
            if (typeof Buffer !== 'undefined') return Buffer.from(source).toString('base64');
            let output = '';
            for (let index = 0; index < source.length; index += 3) {
                const a = source[index];
                const b = index + 1 < source.length ? source[index + 1] : 0;
                const c = index + 2 < source.length ? source[index + 2] : 0;
                const bits = (a << 16) | (b << 8) | c;
                output += BASE64[(bits >> 18) & 63] + BASE64[(bits >> 12) & 63];
                output += index + 1 < source.length ? BASE64[(bits >> 6) & 63] : '=';
                output += index + 2 < source.length ? BASE64[bits & 63] : '=';
            }
            return output;
        }

        function normalizeConfig(raw) {
            const source = record(raw);
            return Object.assign({}, source, {
                id: str(source.id, 'video-api'),
                source: str(source.source, 'generic').toLowerCase(),
                apiUrl: str(source.apiUrl || source.baseUrl).replace(/\/+$/, ''),
                key: str(source.key),
                model: str(source.model, ''),
                timeout: num(source.timeout, 120000, 1000, 3600000),
                pollInterval: num(source.pollInterval, 3000, 200, 60000),
                headers: record(source.headers),
            });
        }

        function providerOf(config) {
            const source = str(config && config.source).toLowerCase();
            const model = str(config && config.model).toLowerCase();
            if (/minimax|hailuo|海螺/.test(source) || /minimax-h3/.test(model)) return 'minimax';
            if (/ark|seedance|volce|火山|doubao-seedance/.test(source) || /seedance|doubao-seedance/.test(model)) return 'seedance';
            if (/kling|可灵/.test(source)) return 'kling';
            if (/sora/.test(source) || /sora/.test(model)) return 'sora';
            return 'generic';
        }

        function authHeaders(config) {
            const headers = Object.assign({ 'Content-Type': 'application/json' }, config.headers);
            if (config.key && !headers.Authorization && !headers.authorization) {
                headers.Authorization = `Bearer ${config.key}`;
            }
            return headers;
        }

        async function http(fetchImpl, url, init, timeoutMs) {
            if (typeof fetchImpl !== 'function') throw new Error('当前环境没有可用的 fetch');
            const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
            let timer = null;
            if (controller && timeoutMs > 0) timer = setTimeout(() => controller.abort(), timeoutMs);
            try {
                const response = await fetchImpl(url, Object.assign({}, init, controller ? { signal: controller.signal } : {}));
                if (!response || response.ok === false) {
                    const status = response ? response.status : 'unknown';
                    let detail = '';
                    try {
                        const body = await jsonOf(response);
                        detail = str(body && body.error && body.error.message || body.message);
                    } catch (_) { /* 忽略解析失败 */ }
                    throw new Error(`视频 API 请求失败：HTTP ${status}${detail ? ` · ${detail}` : ''}`);
                }
                return response;
            } finally {
                if (timer) clearTimeout(timer);
            }
        }

        async function jsonOf(response) {
            if (response && typeof response.json === 'function') return response.json();
            return {};
        }

        function baseFor(config, provider) {
            let url = str(config.apiUrl).replace(/\/+$/, '');
            if (provider === 'minimax') {
                url = url.replace(/\/v2\/query\/video_generation(?:\/[^?#]*)?$/, '')
                    .replace(/\/v2\/video_generation(?:\/[^?#]*)?$/, '')
                    .replace(/\/v2$/, '');
                return url.replace(/\/+$/, '');
            }
            if (provider === 'seedance') {
                url = url.replace(/\/contents\/generations\/tasks(?:\/[^?#]*)?$/, '').replace(/\/+$/, '');
                if (!/\/api\/v3$/.test(url)) url = `${url}/api/v3`;
                return url;
            }
            if (provider === 'kling') {
                return url.replace(/\/videos\/text2video(?:\/[^?#]*)?$/, '').replace(/\/+$/, '');
            }
            return url;
        }

        function resolutionTier(params) {
            const width = num(params.width, 1280, 320, 7680);
            const height = num(params.height, 720, 240, 4320);
            const longest = Math.max(width, height);
            if (longest >= 2160) return '2K';
            if (longest >= 1080) return '768P';
            return '480P';
        }

        function arkResolution(params) {
            const tier = resolutionTier(params);
            if (tier === '2K') return '4k';
            if (tier === '768P') return '1080p';
            return '720p';
        }

        function ratioOf(params) {
            const requested = str(params.ratio);
            if (RATIOS.includes(requested)) return requested;
            const width = num(params.width, 1280, 320, 7680);
            const height = num(params.height, 720, 240, 4320);
            const value = width / height;
            let best = '16:9';
            let bestDelta = Infinity;
            for (const ratio of RATIOS) {
                const [w, h] = ratio.split(':').map(Number);
                const delta = Math.abs(w / h - value);
                if (delta < bestDelta) { bestDelta = delta; best = ratio; }
            }
            return best;
        }

        function contentItem(text, attachments) {
            const list = [{ type: 'text', text: str(text) }];
            for (const item of Array.isArray(attachments) ? attachments : []) {
                const url = str(item && (item.url || item.src));
                if (!url) continue;
                const kind = str(item.type || item.kind).toLowerCase();
                if (kind === 'image' || /image|png|jpg|jpeg|webp/i.test(url)) {
                    list.push({ type: 'image_url', image_url: { url }, role: str(item.role) || undefined });
                } else if (kind === 'audio' || /audio|mp3|wav/i.test(url)) {
                    list.push({ type: 'audio_url', audio_url: { url }, role: str(item.role) || 'reference_audio' });
                } else if (kind === 'video' || /video|mp4|mov/i.test(url)) {
                    list.push({ type: 'video_url', video_url: { url }, role: str(item.role) || 'reference_video' });
                }
            }
            return list;
        }

        const DEFAULT_MODELS = {
            minimax: 'MiniMax-H3',
            seedance: 'doubao-seedance-2-5-260628',
            kling: 'kling-v2',
        };

        function submitPlan(shot, config, provider, params) {
            const prompt = str(shot.prompt || shot.text || shot.description);
            const seconds = num(shot.duration, params.duration || 5, 1, 60);
            const base = baseFor(config, provider);
            const model = str(config.model) || DEFAULT_MODELS[provider] || 'video';

            if (provider === 'minimax') {
                return {
                    url: `${base}/v2/video_generation`,
                    body: {
                        model,
                        content: contentItem(prompt, shot.attachments),
                        resolution: str(params.resolution, resolutionTier(params)),
                        duration: num(params.duration || seconds, 5, 4, 15),
                        ratio: ratioOf(params),
                        generate_audio: params.generate_audio !== false,
                    },
                    base,
                };
            }

            if (provider === 'seedance') {
                return {
                    url: `${base}/contents/generations/tasks`,
                    body: {
                        model,
                        content: contentItem(prompt, shot.attachments),
                        resolution: str(params.resolution, arkResolution(params)),
                        ratio: str(params.ratio, ratioOf(params)),
                        duration: num(params.duration || seconds, 5, 4, 30),
                        generate_audio: params.generate_audio !== false,
                        watermark: params.watermark === true,
                    },
                    base,
                };
            }

            if (provider === 'kling') {
                const width = num(params.width, 1280, 320, 7680);
                const height = num(params.height, 720, 240, 4320);
                return {
                    url: `${base}/videos/text2video`,
                    body: {
                        model,
                        prompt,
                        duration: seconds,
                        aspect_ratio: `${width}:${height}`,
                        mode: str(params.mode, 'std'),
                        cfg_scale: num(params.cfg_scale, 7, 1, 20),
                    },
                    base,
                };
            }

            return {
                url: config.apiUrl,
                body: Object.assign({
                    model,
                    prompt,
                    duration: seconds,
                    fps: num(params.fps, 30, 12, 120),
                    width: num(params.width, 1280, 320, 7680),
                    height: num(params.height, 720, 240, 4320),
                }, params.apiBody || {}),
                base,
            };
        }

        function firstDefined(source, keys) {
            for (const key of keys) {
                if (source && source[key] !== undefined && source[key] !== null) return source[key];
            }
            return undefined;
        }

        function taskInfo(payload, provider) {
            const data = record(payload && payload.data ? payload.data : payload);
            const nested = record(data.task);
            const id = str(firstDefined(payload, ['task_id', 'id', 'taskId'])
                || firstDefined(data, ['task_id', 'id', 'taskId'])
                || firstDefined(nested, ['id', 'task_id']));
            const status = str(firstDefined(nested, ['status'])
                || firstDefined(payload, ['status', 'task_status'])
                || firstDefined(data, ['status', 'task_status'])).toLowerCase();
            return { id, status, provider };
        }

        function resultInfo(payload, provider) {
            const data = record(payload && payload.data ? payload.data : payload);
            const task = record(data.task);
            const content = record(data.content);
            const taskContent = record(task.content);
            const result = record(data.task_result);
            const candidate = firstDefined(content, ['url', 'video_url', 'file_url'])
                || firstDefined(taskContent, ['url', 'video_url'])
                || firstDefined(task, ['video_url', 'url'])
                || firstDefined(data, ['video_url', 'url'])
                || firstDefined(result, ['video_url', 'url'])
                || (Array.isArray(result.videos) && result.videos[0] && (result.videos[0].url || result.videos[0].id))
                || (Array.isArray(data.videos) && data.videos[0] && data.videos[0].url);
            return str(candidate);
        }

        function pollUrl(config, provider, taskId, payload) {
            const data = record(payload && payload.data ? payload.data : payload);
            const explicit = str(firstDefined(payload, ['statusUrl', 'pollUrl']) || firstDefined(data, ['statusUrl', 'pollUrl']));
            if (explicit) return explicit;
            if (provider === 'minimax') return `${baseFor(config, provider)}/v2/query/video_generation/${encodeURIComponent(taskId)}`;
            if (provider === 'seedance') return `${baseFor(config, provider)}/contents/generations/tasks/${encodeURIComponent(taskId)}`;
            if (provider === 'kling') return `${baseFor(config, provider)}/videos/text2video/${encodeURIComponent(taskId)}`;
            return `${config.apiUrl}/${encodeURIComponent(taskId)}`;
        }

        function isDone(status) {
            return ['succeed', 'succeeded', 'success', 'completed', 'done', 'finished'].includes(status);
        }

        function isFailed(status) {
            return ['failed', 'error', 'cancelled', 'canceled', 'rejected', 'expired'].includes(status);
        }

        async function downloadVideo(fetchImpl, url, config, headers) {
            const response = await http(fetchImpl, url, {
                method: 'GET',
                headers: Object.assign({}, headers, { Accept: 'video/mp4,video/*' }),
            }, config.timeout);
            const buffer = await response.arrayBuffer();
            const mime = str((response.headers && response.headers.get && response.headers.get('content-type')) || 'video/mp4').split(';')[0];
            return { mime, dataUrl: `data:${mime};base64,${bytesToBase64(buffer)}` };
        }

        async function persist(dataUrl, index, options) {
            const opts = options || {};
            if (typeof opts.save === 'function') return opts.save(dataUrl, index);
            if (typeof OtherFileStore !== 'undefined' && OtherFileStore && typeof OtherFileStore.save === 'function') {
                try {
                    return await OtherFileStore.save(dataUrl, 'mp4', `video_${Date.now()}_${index}`);
                } catch (_) {
                    return dataUrl;
                }
            }
            return dataUrl;
        }

        async function generateShot(shot, options) {
            const opts = options || {};
            const config = normalizeConfig(opts.config);
            const provider = providerOf(config);
            const fetchImpl = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
            const sleep = opts.sleep || ((ms) => new Promise(resolve => setTimeout(resolve, ms)));
            const emit = typeof opts.onEvent === 'function' ? opts.onEvent : () => {};
            const params = record(opts.params);
            const item = record(shot);
            const index = num(item.index, 0, 0, 9999);
            const baseResult = { index, sceneId: str(item.sceneId), title: str(item.title), status: 'pending' };

            try {
                if (provider === 'sora') throw new Error('Sora 已废弃，请改用 MiniMax H3 或 Seedance');
                if (!config.apiUrl) throw new Error('没有配置视频 API 地址');
                const plan = submitPlan(item, config, provider, params);
                emit({ type: 'submit', index, provider, model: plan.body.model });
                const submitResponse = await http(fetchImpl, plan.url, {
                    method: 'POST',
                    headers: authHeaders(config),
                    body: JSON.stringify(plan.body),
                }, config.timeout);
                const submitted = await jsonOf(submitResponse);
                const task = taskInfo(submitted, provider);

                let videoUrl = resultInfo(submitted, provider);
                if (!videoUrl && task.id) {
                    const maxPolls = num(opts.maxPolls, 60, 1, 600);
                    for (let attempt = 0; attempt < maxPolls; attempt += 1) {
                        await sleep(config.pollInterval);
                        const pollResponse = await http(
                            fetchImpl,
                            pollUrl(config, provider, task.id, submitted),
                            { method: 'GET', headers: authHeaders(config) },
                            config.timeout
                        );
                        const polled = await jsonOf(pollResponse);
                        const state = taskInfo(polled, provider);
                        emit({ type: 'poll', index, attempt: attempt + 1, status: state.status });
                        if (isFailed(state.status)) throw new Error(`视频任务失败：${state.status}`);
                        if (isDone(state.status) || state.status === '') {
                            videoUrl = resultInfo(polled, provider);
                            if (videoUrl) break;
                        }
                        const pollResult = resultInfo(polled, provider);
                        if (pollResult) { videoUrl = pollResult; break; }
                    }
                    if (!videoUrl) throw new Error('视频任务轮询超时');
                }
                if (!videoUrl) throw new Error('视频 API 没有返回可下载地址');

                const downloaded = await downloadVideo(fetchImpl, videoUrl, config, authHeaders(config));
                const savedId = await persist(downloaded.dataUrl, index, opts);
                emit({ type: 'done', index, savedId });
                return Object.assign({}, baseResult, {
                    status: 'done',
                    provider,
                    model: plan.body.model,
                    url: videoUrl,
                    savedId,
                    mime: downloaded.mime,
                });
            } catch (error) {
                emit({ type: 'error', index, message: error.message });
                return Object.assign({}, baseResult, { status: 'error', error: error.message });
            }
        }

        async function generateShots(shots, options) {
            const opts = options || {};
            const list = Array.isArray(shots) ? shots : [];
            const limit = num(opts.concurrency, 1, 1, 8);
            const results = new Array(list.length);
            let cursor = 0;
            const emit = typeof opts.onEvent === 'function' ? opts.onEvent : () => {};
            emit({ type: 'start', count: list.length, concurrency: limit });
            const workers = Array.from({ length: Math.min(limit, Math.max(1, list.length)) }, async () => {
                while (cursor < list.length) {
                    const index = cursor;
                    cursor += 1;
                    results[index] = await generateShot(list[index], opts);
                }
            });
            await Promise.all(workers);
            const done = results.filter(item => item && item.status === 'done').length;
            emit({ type: 'end', done, total: list.length });
            return {
                ok: done === list.length && list.length > 0,
                done,
                total: list.length,
                failed: list.length - done,
                results,
            };
        }

        function findConfig(apiConfigs, sourceHint) {
            const list = apiConfigs && typeof apiConfigs === 'object' && !Array.isArray(apiConfigs)
                ? Object.entries(apiConfigs).map(([id, value]) => Object.assign({ id }, record(value)))
                : (Array.isArray(apiConfigs) ? apiConfigs.map(record) : []);
            const videos = list.filter(item => item.type === 'video' && item.apiUrl);
            if (!videos.length) return null;
            if (sourceHint) {
                const matched = videos.find(item => item.source === sourceHint || item.id === sourceHint);
                if (matched) return normalizeConfig(matched);
            }
            const preferred = videos.find(item => {
                const provider = providerOf(normalizeConfig(item));
                return provider === 'minimax' || provider === 'seedance';
            });
            return normalizeConfig(preferred || videos[0]);
        }

        return {
            generateShot,
            generateShots,
            findConfig,
            normalizeConfig,
            providerOf,
            baseFor,
            resolutionTier,
            arkResolution,
            ratioOf,
            buildSubmitPlan: submitPlan,
            bytesToBase64,
        };
    })();
