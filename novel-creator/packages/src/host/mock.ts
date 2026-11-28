/**
 * host/mock —— 确定性 Mock 宿主
 * 用途：让引擎在没有任何外部依赖时端到端跑通，并作为所有单测的基线。
 * 能力：可控延迟、流式、故障注入（第 N 次失败）、用户输入应答、章节落盘收集。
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
import { hashOf } from '../core/hash.ts';
import { estimateTokens } from './tokens.ts';

export interface MockFailure {
  /** 只对包含该片段的 prompt 生效；不填则对所有请求生效 */
  match?: string;
  /** 剩余失败次数 */
  times: number;
  message?: string;
}

export interface MockHostOptions {
  latencyMs?: number;
  /** 每个节点调用前的额外延迟 */
  inputLatencyMs?: number;
  streaming?: boolean;
  chunkSize?: number;
  inputAnswers?: Record<string, string>;
  fail?: MockFailure;
  failSaveChapter?: boolean;
  provider?: string;
  /** 自定义应答：返回 undefined 时回落到默认模拟正文 */
  respond?: (request: GenerateTextRequest) => string | undefined;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (ms <= 0) {
      resolve();
      return;
    }
    if (signal?.aborted) {
      reject(new CancelledError('宿主调用已取消'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort(): void {
      clearTimeout(timer);
      reject(new CancelledError('宿主调用已取消'));
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

interface ResolvedOptions {
  latencyMs: number;
  inputLatencyMs: number;
  streaming: boolean;
  chunkSize: number;
  inputAnswers: Record<string, string>;
  failSaveChapter: boolean;
  provider: string;
  fail: MockFailure | null;
  respond: ((request: GenerateTextRequest) => string | undefined) | null;
}

export class MockHost implements HostPort {
  readonly id = 'mock';
  readonly chapters: ChapterDraft[] = [];
  calls = 0;
  inflight = 0;
  peakInflight = 0;

  private readonly options: ResolvedOptions;
  private failRemaining = 0;

  constructor(options: MockHostOptions = {}) {
    this.options = {
      latencyMs: options.latencyMs ?? 0,
      inputLatencyMs: options.inputLatencyMs ?? 0,
      streaming: options.streaming ?? false,
      chunkSize: options.chunkSize ?? 12,
      inputAnswers: options.inputAnswers ?? {},
      failSaveChapter: options.failSaveChapter ?? false,
      provider: options.provider ?? 'mock',
      fail: options.fail ?? null,
      respond: options.respond ?? null,
    };
    this.failRemaining = this.options.fail ? this.options.fail.times : 0;
  }

  capabilities(): HostCapabilities {
    return { text: true, image: false, audio: false, video: false, userInput: true, worldbook: false, streaming: this.options.streaming };
  }

  async generateText(req: GenerateTextRequest): Promise<GenerateTextResult> {
    this.calls += 1;
    this.inflight += 1;
    this.peakInflight = Math.max(this.peakInflight, this.inflight);

    try {
      await delay(this.options.latencyMs, req.signal);

      if (req.signal?.aborted) throw new CancelledError('宿主调用已取消');

      const fail = this.options.fail;
      if (fail && this.failRemaining > 0 && (!fail.match || req.prompt.includes(fail.match))) {
        this.failRemaining -= 1;
        throw new EngineError('host', fail.message ?? '模拟宿主故障', null);
      }

      const seed = hashOf(req.prompt);
      const text =
        this.options.respond?.(req) ??
        `【模拟正文·${seed.slice(0, 6)}】\n${req.prompt.slice(0, 60)}……（由 MockHost 生成，用于验证引擎链路）`;

      if (this.options.streaming && req.onToken) {
        for (let i = 0; i < text.length; i += this.options.chunkSize) {
          if (req.signal?.aborted) throw new CancelledError('宿主调用已取消');
          req.onToken(text.slice(i, i + this.options.chunkSize));
        }
      }

      return {
        text,
        usage: {
          inputTokens: estimateTokens(req.prompt + (req.system ?? '')),
          outputTokens: estimateTokens(text),
          provider: this.options.provider,
          model: req.model,
        },
        finishReason: 'stop',
      };
    } finally {
      this.inflight -= 1;
    }
  }

  async requestInput(req: RequestInputRequest): Promise<unknown> {
    await delay(this.options.inputLatencyMs, req.signal);
    return this.options.inputAnswers[req.prompt] ?? '主角在雨夜捡到一封没有署名的信';
  }

  async saveChapter(chapter: ChapterDraft): Promise<void> {
    if (this.options.failSaveChapter) {
      throw new EngineError('host', '模拟章节落盘失败', null);
    }
    this.chapters.push({ ...chapter });
  }

  async readWorldbook(): Promise<string | null> {
    return null;
  }
}
