    // ║  模块 44：视频生成调度                                            ║
    // ║  VideoGenerator — 多供应商提交/轮询/下载 + 并发池 + 参数桥接          ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module VideoGenerator
     *
     * 参考主流视频 API 的异步任务模型（提交 → task_id → 轮询 → 下载）：
     *   - Kling：`/videos/text2video` + `task_status`
     *   - Sora：`/v1/videos` + `status` + `/content`
     *   - generic：响应里直接给 URL 或兼容上面的任务形状
     *
     * 模块不依赖 DOM 或酒馆：fetch / sleep / 存储全部可注入，便于测试。
     */

    const VideoGenerator = (() => {

        const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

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
                model: str(source.model, 'video'),
                timeout: num(source.timeout, 120000, 1000, 3600000),
                pollInterval: num(source.pollInterval, 3000, 200, 60000),
                headers: record(source.headers),
            });
        }

        function providerOf(config) {
            if (/kling|可灵/.test(config.source)) return 'kling';
            if (/sora/.test(config.source)) return 'sora';
            return 'generic';
        }

        function authHeaders(config) {
            const headers = Object.assign({
                'Content-Type': 'application/json',
            }, config.headers);
            if (config.key && !headers.Authorization && !headers.authorization) {
                headers.Authorization = `Bearer ${config.key}`;
            }
            return headers;
        }

        async function http(fetchImpl, url, init, timeoutMs) {
            if (typeof fetchImpl !== 'function') throw new Error('当前环境没有可用的 fetch');
            const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
            let timer = null;
            if (controller && timeoutMs > 0) {
                timer = setTimeout(() => controller.abort(), timeoutMs);
            }
            try {
                const response = await fetchImpl(url, Object.assign({}, init, controller ? { signal: controller.signal } : {}));
                if (!response || response.ok === false) {
                    const status = response ? response.status : 'unknown';
                    throw new Error(`视频 API 请求失败：HTTP ${status}`);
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
            if (provider === 'kling') {
                return /\/videos\/text2video/.test(config.apiUrl)
                    ? config.apiUrl.split('/videos/text2video')[0]
                    : config.apiUrl;
            }
            if (provider === 'sora') {
                if (/\/v1\/videos/.test(config.apiUrl)) return config.apiUrl.split('/v1/videos')[0];
                if (/\/v1$/.test(config.apiUrl)) return config.apiUrl.replace(/\/v1$/, '');
                return config.apiUrl;
            }
            return config.apiUrl;
        }

        function submitPlan(shot, config, provider, params) {
            const prompt = str(shot.prompt || shot.text || shot.description);
            const seconds = num(shot.duration, params.duration || 5, 1, 60);
            const width = num(params.width, 1280, 320, 7680);
            const height = num(params.height, 720, 240, 4320);
            const aspect = `${width}:${height}`;
            if (provider === 'kling') {
                const base = baseFor(config, provider);
                return {
                    url: `${base}/videos/text2video`,
                    body: {
                        model: config.model,
                        prompt,
                        duration: seconds,
                        aspect_ratio: aspect,
                        mode: str(params.mode, 'std'),
                        cfg_scale: num(params.cfg_scale, 7, 1, 20),
                    },
                    base,
                };
            }
            if (provider === 'sora') {
                const base = baseFor(config, provider);
                return {
                    url: `${base}/v1/videos`,
                    body: {
                        model: config.model,
                        prompt,
                        seconds,
                        size: `${width}x${height}`,
                    },
                    base,
                };
            }
            return {
                url: config.apiUrl,
                body: Object.assign({
                    model: config.model,
                    prompt,
                    duration: seconds,
                    fps: num(params.fps, 30, 12, 120),
                    width,
                    height,
                    size: `${width}x${height}`,
                }, params.apiBody || {}),
                base: config.apiUrl,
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
                || firstDefined(nested, ['task_id', 'id']));
            const directUrl = str(firstDefined(payload, ['video_url', 'url'])
                || firstDefined(data, ['video_url', 'url'])
                || (Array.isArray(data.videos) && data.videos[0] && data.videos[0].url)
                || (Array.isArray(data.output) && data.output[0]));
            const status = str(firstDefined(payload, ['status', 'task_status'])
                || firstDefined(data, ['status', 'task_status'])).toLowerCase();
            return { id, url: directUrl, status, provider };
        }

        function resultInfo(payload, task, config, provider) {
            const data = record(payload && payload.data ? payload.data : payload);
            const result = record(data.task_result);
            const direct = task.url
                || str(firstDefined(payload, ['video_url', 'url']))
                || str(firstDefined(data, ['video_url', 'url']))
                || (Array.isArray(data.videos) && data.videos[0] && data.videos[0].url)
                || (Array.isArray(result.videos) && result.videos[0] && result.videos[0].url)
                || (Array.isArray(result.videos) && result.videos[0] && result.videos[0].id);
            if (direct) return direct;
            if (provider === 'sora' && task.id) return `${baseFor(config, provider)}/v1/videos/${task.id}/content`;
            if (provider === 'kling' && task.id) {
                return str(firstDefined(data, ['video_url', 'url']));
            }
            return '';
        }

        function pollUrl(config, provider, taskId, payload) {
            const data = record(payload && payload.data ? payload.data : payload);
            const explicit = str(firstDefined(payload, ['statusUrl', 'pollUrl']) || firstDefined(data, ['statusUrl', 'pollUrl']));
            if (explicit) return explicit;
            if (provider === 'kling') return `${baseFor(config, provider)}/videos/text2video/${taskId}`;
            if (provider === 'sora') return `${baseFor(config, provider)}/v1/videos/${taskId}`;
            return `${config.apiUrl}/${encodeURIComponent(taskId)}`;
        }

        function isDone(status) {
            return ['succeed', 'success', 'completed', 'done', 'finished'].includes(status);
        }

        function isFailed(status) {
            return ['failed', 'error', 'cancelled', 'canceled', 'rejected'].includes(status);
        }

        async function downloadVideo(fetchImpl, url, config, headers) {
            const response = await http(fetchImpl, url, {
                method: 'GET',
                headers: Object.assign({}, headers, { Accept: 'video/mp4,video/*/*' }),
            }, config.timeout);
            const buffer = await response.arrayBuffer();
            const mime = str((response.headers && response.headers.get && response.headers.get('content-type')) || 'video/mp4').split(';')[0];
            return {
                mime,
                dataUrl: `data:${mime};base64,${bytesToBase64(buffer)}`,
            };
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

        /**
         * 生成单个镜头。
         */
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
                if (!config.apiUrl) throw new Error('没有配置视频 API 地址');
                const plan = submitPlan(item, config, provider, params);
                emit({ type: 'submit', index, provider });
                const submitResponse = await http(fetchImpl, plan.url, {
                    method: 'POST',
                    headers: authHeaders(config),
                    body: JSON.stringify(plan.body),
                }, config.timeout);
                const submitted = await jsonOf(submitResponse);
                const task = taskInfo(submitted, provider);

                let videoUrl = task.url;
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
                        if (isDone(state.status) || state.url) {
                            const completeTask = Object.assign({}, state, {
                                id: task.id,
                                url: state.url || task.url,
                            });
                            videoUrl = resultInfo(polled, completeTask, config, provider);
                            break;
                        }
                    }
                    if (!videoUrl) throw new Error('视频任务轮询超时');
                }
                if (!videoUrl) throw new Error('视频 API 没有返回可下载地址');

                const downloaded = await downloadVideo(fetchImpl, videoUrl, config, authHeaders(config));
                const savedId = await persist(downloaded.dataUrl, index, opts);
                emit({ type: 'done', index, savedId });
                return Object.assign({}, baseResult, {
                    status: 'done',
                    url: videoUrl,
                    savedId,
                    mime: downloaded.mime,
                });
            } catch (error) {
                emit({ type: 'error', index, message: error.message });
                return Object.assign({}, baseResult, { status: 'error', error: error.message });
            }
        }

        /**
         * 批量生成：并发池 + 单镜头错误隔离。
         */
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

        /** 从 CONFIG.apiConfigs 里找可用的视频配置 */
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
            return normalizeConfig(videos[0]);
        }

        return { generateShot, generateShots, findConfig, normalizeConfig, providerOf, bytesToBase64 };
    })();
