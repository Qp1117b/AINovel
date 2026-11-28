/**
 * host/media —— 多模态供应商宿主
 *
 * 供应商协议在这里收口：
 *   - 图像：OpenAI Images / 火山方舟 Seedream / Pollinations
 *   - 音频：OpenAI Speech / MiniMax Speech
 *   - 视频：火山方舟 Seedance / MiniMax Hailuo（异步任务 + 轮询）
 *
 * 返回统一的 MediaAsset；异步视频任务在内部轮询到终态，不把 task_id 泄漏给节点。
 * 浏览器直连被 CORS/鉴权拦截时，可把 viaProxy 打开，由工作台 /api/media 同源转发。
 */

import { CancelledError, EngineError } from '../core/errors.ts';
import type { GenerateMediaRequest, GenerateMediaResult } from '../core/host-port.ts';
import type { MediaAsset, MediaKind } from '../core/media.ts';
import type { MediaProtocol } from '../media/catalog.ts';

export interface MediaProviderConfig {
  id: string;
  kind: MediaKind;
  protocol: MediaProtocol;
  baseUrl: string;
  path: string;
  queryPath?: string;
  filePath?: string;
  apiKey?: string;
  model: string;
  /** 浏览器直连供应商可能被 CORS 拦；true 时走本地 /api/media */
  viaProxy?: boolean;
  proxyUrl?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  pollIntervalMs?: number;
  maxPollMs?: number;
}

export interface MediaHostOptions {
  providers: Partial<Record<MediaKind, MediaProviderConfig>>;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

type Json = Record<string, unknown>;

let assetSeq = 0;

function joinUrl(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  if (path === '') return base;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

function asRecord(value: unknown): Json | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : null;
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function bytesToBase64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    const triple = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += alphabet[(triple >> 18) & 63];
    out += alphabet[(triple >> 12) & 63];
    out += b === undefined ? '=' : alphabet[(triple >> 6) & 63];
    out += c === undefined ? '=' : alphabet[triple & 63];
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  if (clean.length === 0 || clean.length % 2 !== 0) throw new EngineError('host', '供应商返回的音频 hex 不合法');
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function mimeFor(format: string): string {
  switch (format.toLowerCase()) {
    case 'wav':
      return 'audio/wav';
    case 'opus':
    case 'ogg':
      return 'audio/ogg';
    case 'flac':
      return 'audio/flac';
    case 'pcm':
      return 'audio/wav';
    default:
      return 'audio/mpeg';
  }
}

function imageMime(value: unknown): string {
  const format = readString(value).toLowerCase();
  if (format === 'jpg' || format === 'jpeg') return 'image/jpeg';
  if (format === 'webp') return 'image/webp';
  return 'image/png';
}

function findUrl(value: unknown, depth = 0): string {
  if (depth > 5) return '';
  if (typeof value === 'string') return /^https?:\/\//.test(value) ? value : '';
  if (typeof value !== 'object' || value === null) return '';
  const rec = value as Record<string, unknown>;
  for (const key of ['video_url', 'download_url', 'url', 'file_url']) {
    const found = readString(rec[key]);
    if (found) return found;
  }
  for (const child of Object.values(rec)) {
    const found = findUrl(child, depth + 1);
    if (found) return found;
  }
  return '';
}

function statusCode(payload: unknown): number | null {
  const rec = asRecord(payload);
  if (!rec) return null;
  const base = asRecord(rec['base_resp']);
  const code = base?.['status_code'];
  return typeof code === 'number' ? code : null;
}

function errorMessage(payload: unknown): string {
  const rec = asRecord(payload);
  if (!rec) return '';
  const base = asRecord(rec['base_resp']);
  return readString(base?.['status_msg']) || readString(rec['message']) || readString(rec['error']) || '';
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new CancelledError('媒体生成已取消'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort(): void {
      clearTimeout(timer);
      reject(new CancelledError('媒体生成已取消'));
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class MediaHost {
  readonly id = 'media';
  private readonly providers: Partial<Record<MediaKind, MediaProviderConfig>>;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(options: MediaHostOptions) {
    this.providers = options.providers;
    const impl = options.fetchImpl ?? globalThis.fetch;
    if (typeof impl !== 'function') throw new EngineError('host', '当前环境没有 fetch，无法使用多模态宿主');
    this.fetchImpl = impl.bind(globalThis);
    this.now = options.now ?? (() => Date.now());
  }

  supports(kind: MediaKind): boolean {
    return this.providers[kind] !== undefined;
  }

  private provider(kind: MediaKind): MediaProviderConfig {
    const config = this.providers[kind];
    if (!config) throw new EngineError('host', `未配置${kind === 'image' ? '图像' : kind === 'audio' ? '音频' : '视频'}供应商`);
    return config;
  }

  private headers(config: MediaProviderConfig): Record<string, string> {
    const headers: Record<string, string> = { accept: 'application/json', ...(config.headers ?? {}) };
    if (config.apiKey) headers['authorization'] = `Bearer ${config.apiKey}`;
    return headers;
  }

  private async request(
    config: MediaProviderConfig,
    target: string,
    init: RequestInit,
    signal?: AbortSignal,
  ): Promise<Response> {
    const headers: Record<string, string> = {
      ...this.headers(config),
      ...((init.headers as Record<string, string> | undefined) ?? {}),
    };
    const viaProxy = config.viaProxy === true;
    if (viaProxy) headers['x-upstream'] = target;
    const url = viaProxy ? (config.proxyUrl ?? '/api/media') : target;
    const timeout = config.timeoutMs ?? (config.kind === 'video' ? 90_000 : 120_000);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    const onAbort = (): void => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      return await this.fetchImpl(url, { ...init, headers, signal: controller.signal });
    } catch (e) {
      if (signal?.aborted) throw new CancelledError('媒体生成已取消');
      if (controller.signal.aborted) throw new EngineError('host', `媒体请求超时（${Math.round(timeout / 1000)}s）`);
      throw new EngineError('host', `媒体请求失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  private async readJson(response: Response, label: string): Promise<Json> {
    const text = await response.text();
    if (!response.ok) {
      let detail = text.slice(0, 300);
      try {
        const parsed = JSON.parse(text) as unknown;
        detail = errorMessage(parsed) || detail;
      } catch {
        // 保持原始片段
      }
      throw new EngineError('host', `${label} HTTP ${response.status}：${detail}`);
    }
    try {
      return asRecord(JSON.parse(text)) ?? {};
    } catch {
      throw new EngineError('host', `${label} 返回的不是 JSON`);
    }
  }

  private async postJson(
    config: MediaProviderConfig,
    target: string,
    body: Json,
    label: string,
    signal?: AbortSignal,
  ): Promise<Json> {
    const response = await this.request(
      config,
      target,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      signal,
    );
    return this.readJson(response, label);
  }

  private makeAsset(input: {
    kind: MediaKind;
    url: string;
    mime: string;
    provider: MediaProviderConfig;
    model: string;
    prompt: string;
    width?: number | undefined;
    height?: number | undefined;
    duration?: number | undefined;
    taskId?: string | undefined;
    metadata?: Record<string, unknown> | undefined;
  }): MediaAsset {
    assetSeq += 1;
    const asset: MediaAsset = {
      id: `media_${input.kind}_${this.now()}_${assetSeq}`,
      kind: input.kind,
      url: input.url,
      mime: input.mime,
      provider: input.provider.id,
      model: input.model,
      prompt: input.prompt,
      createdAt: this.now(),
      ...(input.width !== undefined ? { width: input.width } : {}),
      ...(input.height !== undefined ? { height: input.height } : {}),
      ...(input.duration !== undefined ? { duration: input.duration } : {}),
      ...(input.taskId !== undefined ? { taskId: input.taskId } : {}),
      ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
    };
    return asset;
  }

  async generate(req: GenerateMediaRequest): Promise<GenerateMediaResult> {
    if (!req.prompt.trim()) throw new EngineError('validation', '媒体提示词不能为空');
    const config = this.provider(req.kind);
    const model = req.model?.trim() || config.model;
    if (!model) throw new EngineError('validation', '媒体模型不能为空');

    let asset: MediaAsset;
    if (req.kind === 'image') {
      asset = await this.image(config, model, req);
    } else if (req.kind === 'audio') {
      asset = await this.audio(config, model, req);
    } else {
      asset = await this.video(config, model, req);
    }
    return { asset, usage: { provider: config.id, model, units: 1 } };
  }

  private async image(config: MediaProviderConfig, model: string, req: GenerateMediaRequest): Promise<MediaAsset> {
    if (config.protocol === 'pollinations-image') {
      const width = req.width ?? 1024;
      const height = req.height ?? 1024;
      const query = new URLSearchParams({
        width: String(width),
        height: String(height),
        model,
        nologo: 'true',
      });
      if (req.seed !== undefined) query.set('seed', String(req.seed));
      if (config.apiKey) query.set('token', config.apiKey);
      const url = `${joinUrl(config.baseUrl, config.path)}/${encodeURIComponent(req.prompt.slice(0, 1600))}?${query.toString()}`;
      return this.makeAsset({ kind: 'image', url, mime: 'image/jpeg', provider: config, model, prompt: req.prompt, width, height });
    }

    const prompt = req.negativePrompt ? `${req.prompt}\n避开以下元素：${req.negativePrompt}` : req.prompt;
    if (config.protocol === 'ark-image') {
      const payload = await this.postJson(
        config,
        joinUrl(config.baseUrl, config.path),
        {
          model,
          prompt,
          size: req.size ?? '2K',
          response_format: 'url',
          watermark: false,
        },
        'Seedream 图像',
        req.signal,
      );
      const data = Array.isArray(payload['data']) ? (payload['data'][0] as unknown) : undefined;
      const rec = asRecord(data);
      const url = readString(rec?.['url']);
      if (!url) throw new EngineError('host', 'Seedream 未返回图像 URL');
      const width = typeof rec?.['width'] === 'number' ? (rec['width'] as number) : req.width;
      const height = typeof rec?.['height'] === 'number' ? (rec['height'] as number) : req.height;
      return this.makeAsset({ kind: 'image', url, mime: imageMime(rec?.['output_format']), provider: config, model, prompt: req.prompt, width, height });
    }

    const payload = await this.postJson(
      config,
      joinUrl(config.baseUrl, config.path),
      {
        model,
        prompt,
        n: 1,
        size: req.size ?? '1024x1024',
        response_format: 'b64_json',
      },
      'OpenAI 图像',
      req.signal,
    );
    const data = Array.isArray(payload['data']) ? (payload['data'][0] as unknown) : undefined;
    const rec = asRecord(data);
    if (!rec) throw new EngineError('host', '图像接口未返回 data[0]');
    const b64 = readString(rec['b64_json']);
    const remote = readString(rec['url']);
    const mime = imageMime(rec['output_format']);
    const url = b64 ? `data:${mime};base64,${b64}` : remote;
    if (!url) throw new EngineError('host', '图像接口既没有 b64_json 也没有 url');
    return this.makeAsset({ kind: 'image', url, mime, provider: config, model, prompt: req.prompt, width: req.width, height: req.height });
  }

  private async audio(config: MediaProviderConfig, model: string, req: GenerateMediaRequest): Promise<MediaAsset> {
    if (config.protocol === 'minimax-speech') {
      const payload = await this.postJson(
        config,
        joinUrl(config.baseUrl, config.path),
        {
          model,
          text: req.prompt,
          stream: false,
          voice_setting: {
            voice_id: req.voiceId ?? 'female-shaonv',
            speed: req.speed ?? 1,
            vol: 1,
            pitch: 0,
            ...(req.emotion ? { emotion: req.emotion } : {}),
          },
          audio_setting: { sample_rate: 32000, bitrate: 128000, format: req.format ?? 'mp3' },
          output_format: 'hex',
        },
        'MiniMax Speech',
        req.signal,
      );
      const code = statusCode(payload);
      if (code !== null && code !== 0) throw new EngineError('host', `MiniMax Speech 失败：${errorMessage(payload) || `状态码 ${code}`}`);
      const data = asRecord(payload['data']);
      const hex = readString(data?.['audio']);
      if (!hex) throw new EngineError('host', 'MiniMax Speech 未返回 audio');
      const mime = mimeFor(req.format ?? 'mp3');
      const url = `data:${mime};base64,${bytesToBase64(hexToBytes(hex))}`;
      return this.makeAsset({ kind: 'audio', url, mime, provider: config, model, prompt: req.prompt, duration: req.duration });
    }

    const response = await this.request(
      config,
      joinUrl(config.baseUrl, config.path),
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          input: req.prompt,
          voice: req.voiceId ?? 'alloy',
          response_format: req.format ?? 'mp3',
          speed: req.speed ?? 1,
        }),
      },
      req.signal,
    );
    if (!response.ok) {
      const text = await response.text();
      throw new EngineError('host', `OpenAI Speech HTTP ${response.status}：${text.slice(0, 300)}`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    const mime = response.headers.get('content-type') ?? mimeFor(req.format ?? 'mp3');
    const url = `data:${mime};base64,${bytesToBase64(bytes)}`;
    return this.makeAsset({ kind: 'audio', url, mime, provider: config, model, prompt: req.prompt, duration: req.duration });
  }

  private async video(config: MediaProviderConfig, model: string, req: GenerateMediaRequest): Promise<MediaAsset> {
    if (config.protocol === 'ark-video') {
      const content: unknown[] = [{ type: 'text', text: req.prompt }];
      if (req.imageUrl) content.push({ type: 'image_url', image_url: { url: req.imageUrl }, role: 'first_frame' });
      const payload = await this.postJson(
        config,
        joinUrl(config.baseUrl, config.path),
        {
          model,
          content,
          ratio: req.ratio ?? '16:9',
          duration: req.duration ?? 5,
          resolution: req.resolution ?? '720p',
          generate_audio: req.emotion === 'audio',
          watermark: false,
        },
        'Seedance 视频任务',
        req.signal,
      );
      const taskId = readString(payload['id']);
      if (!taskId) throw new EngineError('host', `Seedance 未返回任务 ID：${errorMessage(payload) || '响应缺少 id'}`);
      req.onProgress?.(`Seedance 任务 ${taskId} 已提交`);
      const url = await this.pollArkVideo(config, taskId, req);
      return this.makeAsset({
        kind: 'video',
        url,
        mime: 'video/mp4',
        provider: config,
        model,
        prompt: req.prompt,
        duration: req.duration,
        taskId,
      });
    }

    const payload = await this.postJson(
      config,
      joinUrl(config.baseUrl, config.path),
      {
        model,
        prompt: req.prompt,
        duration: req.duration ?? 6,
        resolution: req.resolution ?? '1080P',
        ...(req.imageUrl ? { first_frame_image: req.imageUrl } : {}),
        prompt_optimizer: true,
      },
      'MiniMax Hailuo 视频任务',
      req.signal,
    );
    const code = statusCode(payload);
    if (code !== null && code !== 0) throw new EngineError('host', `MiniMax Hailuo 失败：${errorMessage(payload) || `状态码 ${code}`}`);
    const taskId = readString(payload['task_id']);
    if (!taskId) throw new EngineError('host', 'MiniMax Hailuo 未返回 task_id');
    req.onProgress?.(`Hailuo 任务 ${taskId} 已提交`);
    const url = await this.pollMinimaxVideo(config, taskId, req);
    return this.makeAsset({
      kind: 'video',
      url,
      mime: 'video/mp4',
      provider: config,
      model,
      prompt: req.prompt,
      duration: req.duration,
      taskId,
    });
  }

  private async pollArkVideo(config: MediaProviderConfig, taskId: string, req: GenerateMediaRequest): Promise<string> {
    const template = config.queryPath ?? '/contents/generations/tasks/{id}';
    const target = joinUrl(config.baseUrl, template.replace('{id}', encodeURIComponent(taskId)));
    const interval = config.pollIntervalMs ?? 4_000;
    const max = config.maxPollMs ?? 6 * 60_000;
    const started = this.now();
    for (;;) {
      await sleep(interval, req.signal);
      if (this.now() - started > max) throw new EngineError('host', 'Seedance 任务轮询超时');
      const payload = await this.readJson(await this.request(config, target, { method: 'GET' }, req.signal), 'Seedance 查询');
      const status = readString(payload['status']).toLowerCase();
      if (status === 'succeeded' || status === 'success') {
        const url = findUrl(payload['content']) || findUrl(payload);
        if (!url) throw new EngineError('host', 'Seedance 任务成功但缺少视频 URL');
        return url;
      }
      if (status === 'failed' || status === 'cancelled' || status === 'expired') {
        throw new EngineError('host', `Seedance 任务失败：${errorMessage(payload) || status}`);
      }
      req.onProgress?.(`Seedance 任务 ${taskId} ${status || '处理中'}…`);
    }
  }

  private async pollMinimaxVideo(config: MediaProviderConfig, taskId: string, req: GenerateMediaRequest): Promise<string> {
    const base = config.queryPath ?? '/v1/query/video_generation';
    const target = `${joinUrl(config.baseUrl, base)}${base.includes('?') ? '&' : '?'}task_id=${encodeURIComponent(taskId)}`;
    const interval = config.pollIntervalMs ?? 5_000;
    const max = config.maxPollMs ?? 8 * 60_000;
    const started = this.now();
    for (;;) {
      await sleep(interval, req.signal);
      if (this.now() - started > max) throw new EngineError('host', 'Hailuo 任务轮询超时');
      const payload = await this.readJson(await this.request(config, target, { method: 'GET' }, req.signal), 'Hailuo 查询');
      const code = statusCode(payload);
      if (code !== null && code !== 0) throw new EngineError('host', `Hailuo 查询失败：${errorMessage(payload) || `状态码 ${code}`}`);
      const status = readString(payload['status']);
      if (status === 'Success' || status === 'success') {
        const direct = findUrl(payload);
        if (direct) return direct;
        const fileId = readString(payload['file_id']);
        if (!fileId) throw new EngineError('host', 'Hailuo 任务成功但缺少 file_id');
        const fileBase = config.filePath ?? '/v1/files/retrieve';
        const fileTarget = `${joinUrl(config.baseUrl, fileBase)}${fileBase.includes('?') ? '&' : '?'}file_id=${encodeURIComponent(fileId)}`;
        const filePayload = await this.readJson(await this.request(config, fileTarget, { method: 'GET' }, req.signal), 'Hailuo 下载地址');
        const url = findUrl(filePayload);
        if (!url) throw new EngineError('host', 'Hailuo 未返回视频下载地址');
        return url;
      }
      if (status === 'Fail' || status === 'Failed' || status === 'fail') {
        throw new EngineError('host', `Hailuo 任务失败：${errorMessage(payload) || status}`);
      }
      req.onProgress?.(`Hailuo 任务 ${taskId} ${status || '处理中'}…`);
    }
  }
}
