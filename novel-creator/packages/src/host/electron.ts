/**
 * host/electron —— 桌面端宿主适配器
 * 一切出站走 IPC；主进程负责 HTTP、文件、SQLite。
 */

import { CancelledError, EngineError } from '../core/errors.ts';
import type {
  ChapterDraft,
  GenerateTextRequest,
  GenerateTextResult,
  HostCapabilities,
  HostPort,
  RequestInputRequest,
} from '../core/host-port.ts';
import { estimateTokens } from './tokens.ts';

export interface ElectronIpcBridge {
  invoke(channel: string, payload: unknown): Promise<unknown>;
}

export interface ElectronHostOptions {
  bridge: ElectronIpcBridge;
  provider?: string;
  model?: string;
  streaming?: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export class ElectronHost implements HostPort {
  readonly id = 'electron';
  private readonly bridge: ElectronIpcBridge;
  private readonly provider: string;
  private readonly model: string | null;
  private readonly streaming: boolean;

  constructor(options: ElectronHostOptions) {
    this.bridge = options.bridge;
    this.provider = options.provider ?? 'electron';
    this.model = options.model ?? null;
    this.streaming = options.streaming ?? false;
  }

  capabilities(): HostCapabilities {
    return {
      text: true,
      image: false,
      audio: false,
      video: false,
      userInput: true,
      worldbook: true,
      streaming: this.streaming,
    };
  }

  async generateText(req: GenerateTextRequest): Promise<GenerateTextResult> {
    const payload: Record<string, unknown> = { prompt: req.prompt };
    const model = this.model ?? req.model;
    if (model !== undefined) payload['model'] = model;
    if (req.system !== undefined) payload['system'] = req.system;
    if (req.temperature !== undefined) payload['temperature'] = req.temperature;
    if (req.maxTokens !== undefined) payload['maxTokens'] = req.maxTokens;

    const raw = await this.bridge.invoke('nc:generateText', payload);

    if (req.signal?.aborted) throw new CancelledError('桌面端生成已取消');

    const rec = asRecord(raw);
    if (!rec || typeof rec['text'] !== 'string') {
      throw new EngineError('host', '主进程返回结构异常：缺少 text 字符串');
    }

    const usage = asRecord(rec['usage']);
    return {
      text: rec['text'],
      usage: {
        inputTokens:
          typeof usage?.['inputTokens'] === 'number'
            ? usage['inputTokens']
            : estimateTokens(`${req.system ?? ''}${req.prompt}`),
        outputTokens:
          typeof usage?.['outputTokens'] === 'number' ? usage['outputTokens'] : estimateTokens(rec['text']),
        provider: typeof usage?.['provider'] === 'string' ? usage['provider'] : this.provider,
        model: typeof usage?.['model'] === 'string' ? usage['model'] : (this.model ?? req.model ?? 'default'),
      },
      finishReason: 'stop',
    };
  }

  async requestInput(request: RequestInputRequest): Promise<unknown> {
    return this.bridge.invoke('nc:requestInput', {
      prompt: request.prompt,
      mode: request.mode,
      options: request.options,
    });
  }

  async saveChapter(chapter: ChapterDraft): Promise<void> {
    await this.bridge.invoke('nc:saveChapter', { ...chapter });
  }

  async readWorldbook(name: string): Promise<string | null> {
    const raw = await this.bridge.invoke('nc:readWorldbook', { name });
    return typeof raw === 'string' ? raw : null;
  }
}
