    // ║  模块 45：语音生成调度                                            ║
    // ║  AudioGenerator — MiniMax Speech / OpenAI 兼容 TTS + 角色卡音色桥接  ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module AudioGenerator
     *
     * 参考主流 TTS API：
     *   - MiniMax Speech 2.8/2.6：POST /v1/t2a_v2，非流式返回 data.audio（hex）
     *   - OpenAI 兼容：POST /v1/audio/speech，直接返回音频二进制
     *   - generic：同 OpenAI 形状，兼容 data.audio hex / url
     *
     * 输出统一为 data URL，并优先通过 AudioStore 落库。角色卡的 nc_profile.voice
     * 可直接映射到 voice_id / speed / vol，让 Galgame 台词按说话人生成语音。
     */

    const AudioGenerator = (() => {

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

        function hexToBytes(hex) {
            const source = str(hex).replace(/^0x/i, '').replace(/\s/g, '');
            if (source.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(source)) return new Uint8Array(0);
            const bytes = new Uint8Array(source.length / 2);
            for (let index = 0; index < bytes.length; index += 1) {
                bytes[index] = Number.parseInt(source.slice(index * 2, index * 2 + 2), 16);
            }
            return bytes;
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
                id: str(source.id, 'audio-api'),
                source: str(source.source, 'generic').toLowerCase(),
                apiUrl: str(source.apiUrl || source.baseUrl).replace(/\/+$/, ''),
                key: str(source.key),
                model: str(source.model),
                timeout: num(source.timeout, 60000, 1000, 3600000),
                headers: record(source.headers),
            });
        }

        function providerOf(config) {
            const source = str(config && config.source).toLowerCase();
            const model = str(config && config.model).toLowerCase();
            if (/minimax|speech|海螺/.test(source) || /^speech-/.test(model)) return 'minimax';
            if (/openai|azure|兼容|compatible/.test(source) || /tts-1|gpt-4o-mini-tts/.test(model)) return 'openai';
            return 'generic';
        }

        function authHeaders(config) {
            const headers = Object.assign({ 'Content-Type': 'application/json' }, config.headers);
            if (config.key && !headers.Authorization && !headers.authorization) headers.Authorization = `Bearer ${config.key}`;
            return headers;
        }

        function baseFor(config, provider) {
            let url = str(config.apiUrl).replace(/\/+$/, '');
            if (provider === 'minimax') {
                url = url.replace(/\/v1\/t2a_v2(?:\/[^?#]*)?$/, '').replace(/\/v1$/, '');
            } else {
                url = url.replace(/\/v1\/audio\/speech(?:\/[^?#]*)?$/, '').replace(/\/v1$/, '');
            }
            return url;
        }

        /**
         * 把角色卡的 nc_profile.voice 转成 TTS 音色配置表。
         */
        function cardsToVoices(cards) {
            const map = {};
            for (const raw of Array.isArray(cards) ? cards : []) {
                const card = record(raw);
                const name = str(card.name);
                if (!name) continue;
                const voice = record(record(card.nc_profile).voice);
                map[name] = {
                    voice_id: str(voice.timbre || voice.model),
                    speed: num(voice.speed, 1, 0.5, 2),
                    vol: num(voice.volume, 0.9, 0, 10),
                    pitch: num(voice.pitch, 0, -12, 12),
                };
            }
            return map;
        }

        function voiceFor(voiceMap, speaker, options) {
            const source = voiceMap && typeof voiceMap === 'object' ? voiceMap : {};
            const candidate = source[str(speaker)] || source['旁白'] || {};
            const overrides = record(options && options.voice);
            return Object.assign({}, candidate, overrides);
        }

        function buildRequest(text, config, provider, options) {
            const opts = options || {};
            const voice = record(opts.voice);
            if (provider === 'minimax') {
                const base = baseFor(config, provider);
                return {
                    url: `${base}/v1/t2a_v2`,
                    body: {
                        model: str(config.model) || 'speech-2.8-hd',
                        text: str(text),
                        stream: false,
                        output_format: 'hex',
                        language_boost: str(opts.language, 'auto'),
                        voice_setting: {
                            voice_id: str(voice.voice_id, str(opts.voiceId, 'Chinese (Mandarin)_Lyrical_Voice')),
                            speed: num(voice.speed, 1, 0.5, 2),
                            vol: num(voice.vol, 1, 0.01, 10),
                            pitch: num(voice.pitch, 0, -12, 12),
                        },
                        audio_setting: {
                            sample_rate: num(opts.sampleRate, 32000, 8000, 44100),
                            bitrate: num(opts.bitrate, 128000, 32000, 256000),
                            format: str(opts.format, 'mp3'),
                            channel: num(opts.channel, 1, 1, 2),
                        },
                    },
                    expectsJson: true,
                };
            }
            const base = baseFor(config, provider);
            return {
                url: provider === 'openai' ? `${base}/v1/audio/speech` : config.apiUrl,
                body: Object.assign({
                    model: str(config.model) || 'tts-1',
                    input: str(text),
                    text: str(text),
                    voice: str(voice.voice_id, str(opts.voiceId, 'alloy')),
                    response_format: str(opts.format, 'mp3'),
                    speed: num(voice.speed, 1, 0.25, 4),
                }, record(opts.extraBody)),
                expectsJson: false,
            };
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
                    throw new Error(`TTS API 请求失败：HTTP ${status}`);
                }
                return response;
            } finally {
                if (timer) clearTimeout(timer);
            }
        }

        async function bytesOf(response, expectsJson) {
            if (expectsJson || typeof response.json === 'function' && !response.arrayBuffer) {
                const payload = await response.json();
                const data = record(payload.data);
                const nested = record(record(payload.data).audio);
                const baseResp = record(payload.base_resp);
                if (baseResp.status_code && Number(baseResp.status_code) !== 0) {
                    throw new Error(str(baseResp.status_msg, 'TTS 合成失败'));
                }
                const hex = str(data.audio || nested.audio || payload.audio);
                if (hex) return { bytes: hexToBytes(hex), mime: str(data.audio_format || payload.audio_format, 'audio/mpeg') };
                const url = str(data.url || payload.url);
                if (url) return { url };
                throw new Error('TTS 响应没有音频数据');
            }
            const buffer = await response.arrayBuffer();
            const mime = str((response.headers && response.headers.get && response.headers.get('content-type')) || 'audio/mpeg').split(';')[0];
            return { bytes: buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer), mime };
        }

        async function persist(dataUrl, options, index) {
            const opts = options || {};
            if (typeof opts.save === 'function') return opts.save(dataUrl, index);
            if (typeof AudioStore !== 'undefined' && AudioStore && typeof AudioStore.save === 'function' && typeof Blob !== 'undefined') {
                try {
                    const binary = atob(dataUrl.split(',')[1] || '');
                    const bytes = new Uint8Array(binary.length);
                    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
                    return await AudioStore.save(new Blob([bytes], { type: 'audio/mpeg' }), `audio_line_${Date.now()}_${index}`);
                } catch (_) {
                    return dataUrl;
                }
            }
            return dataUrl;
        }

        async function downloadUrl(fetchImpl, url, config) {
            const response = await http(fetchImpl, url, { method: 'GET', headers: authHeaders(config) }, config.timeout);
            const buffer = await response.arrayBuffer();
            return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
        }

        async function synthesize(text, options) {
            const opts = options || {};
            const config = normalizeConfig(opts.config);
            const provider = providerOf(config);
            const fetchImpl = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
            const emit = typeof opts.onEvent === 'function' ? opts.onEvent : () => {};
            if (!config.apiUrl) throw new Error('没有配置 TTS API 地址');
            const plan = buildRequest(text, config, provider, opts);
            emit({ type: 'request', provider, model: plan.body.model });
            const response = await http(fetchImpl, plan.url, {
                method: 'POST',
                headers: authHeaders(config),
                body: JSON.stringify(plan.body),
            }, config.timeout);
            const output = await bytesOf(response, plan.expectsJson);
            let bytes = output.bytes;
            if (output.url) bytes = await downloadUrl(fetchImpl, output.url, config);
            if (!bytes || bytes.length === 0) throw new Error('TTS 没有返回可播放的音频');
            const mime = str(output.mime, 'audio/mpeg');
            const dataUrl = `data:${mime};base64,${bytesToBase64(bytes)}`;
            const savedId = await persist(dataUrl, opts, num(opts.index, 0, 0, 9999));
            emit({ type: 'done', savedId });
            return { dataUrl, mime, savedId, bytes: bytes.length, provider };
        }

        async function generateLine(line, options) {
            const opts = options || {};
            const item = record(line);
            const index = num(item.index, 0, 0, 9999);
            const base = { index, speaker: str(item.speaker, '旁白'), text: str(item.text) };
            if (!base.text) return Object.assign({}, base, { status: 'skipped', error: '空台词' });
            const voice = voiceFor(opts.voices, base.speaker, opts);
            try {
                const result = await synthesize(base.text, Object.assign({}, opts, { voice, index }));
                return Object.assign({}, base, { status: 'done', savedId: result.savedId, mime: result.mime, provider: result.provider });
            } catch (error) {
                if (typeof opts.onEvent === 'function') opts.onEvent({ type: 'error', index, message: error.message });
                return Object.assign({}, base, { status: 'error', error: error.message });
            }
        }

        async function generateLines(lines, options) {
            const list = Array.isArray(lines) ? lines : [];
            const limit = num(options && options.concurrency, 2, 1, 8);
            const results = new Array(list.length);
            let cursor = 0;
            const workers = Array.from({ length: Math.min(limit, Math.max(1, list.length)) }, async () => {
                while (cursor < list.length) {
                    const index = cursor;
                    cursor += 1;
                    results[index] = await generateLine(list[index], Object.assign({}, options, { index }));
                }
            });
            await Promise.all(workers);
            const done = results.filter(item => item && item.status === 'done').length;
            return { ok: done === list.length && list.length > 0, done, total: list.length, results };
        }

        function findConfig(apiConfigs, sourceHint) {
            const list = apiConfigs && typeof apiConfigs === 'object' && !Array.isArray(apiConfigs)
                ? Object.entries(apiConfigs).map(([id, value]) => Object.assign({ id }, record(value)))
                : (Array.isArray(apiConfigs) ? apiConfigs.map(record) : []);
            const audios = list.filter(item => (item.type === 'audio' || /minimax-speech|speech/.test(str(item.source))) && item.apiUrl);
            if (!audios.length) return null;
            if (sourceHint) {
                const matched = audios.find(item => item.source === sourceHint || item.id === sourceHint);
                if (matched) return normalizeConfig(matched);
            }
            const preferred = audios.find(item => providerOf(normalizeConfig(item)) === 'minimax') || audios[0];
            return normalizeConfig(preferred);
        }

        return {
            hexToBytes,
            bytesToBase64,
            normalizeConfig,
            providerOf,
            baseFor,
            cardsToVoices,
            voiceFor,
            buildRequest,
            synthesize,
            generateLine,
            generateLines,
            findConfig,
        };
    })();
