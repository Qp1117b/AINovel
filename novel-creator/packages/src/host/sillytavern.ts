/**
 * host/sillytavern —— 酒馆宿主适配器
 *
 * 这一层只做“契约转换 + 能力探测”，不直接摸 TavernHelper 的全局对象。
 * 接线工作交给 apps/userscript：它把 TavernHelper 的具体签名映射成 runText。
 * 这样适配器可以在没有酒馆的机器上被测到。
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

export interface TavernTextRunOptions {
  prompt: string;
  system?: string;
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
  onToken?: (delta: string) => void;
}

export interface TavernTextRunResult {
  text: string;
  inputTokens?: number;
  outputTokens?: number;
}

export interface SillyTavernHostOptions {
  runText: (options: TavernTextRunOptions) => Promise<TavernTextRunResult>;
  getLorebookEntries?: (name: string) => Promise<unknown[]> | unknown[];
  requestInput?: (request: RequestInputRequest) => Promise<unknown>;
  saveChapter?: (chapter: ChapterDraft) => Promise<void>;
  /** 底层是否支持流式回调 */
  streaming?: boolean;
  provider?: string;
  model?: string;
}

export class SillyTavernHost implements HostPort {
  readonly id = 'sillytavern';
  private readonly options: SillyTavernHostOptions;

  constructor(options: SillyTavernHostOptions) {
    if (typeof options.runText !== 'function') {
      throw new EngineError('host', 'SillyTavernHost 需要一个 runText 函数');
    }
    this.options = options;
  }

  capabilities(): HostCapabilities {
    return {
      text: true,
      image: false,
      audio: false,
      video: false,
      userInput: typeof this.options.requestInput === 'function',
      worldbook: typeof this.options.getLorebookEntries === 'function',
      streaming: this.options.streaming === true,
    };
  }

  async generateText(req: GenerateTextRequest): Promise<GenerateTextResult> {
    const runOptions: TavernTextRunOptions = { prompt: req.prompt };
    if (req.signal !== undefined) runOptions.signal = req.signal;
    if (req.system !== undefined) runOptions.system = req.system;
    if (req.maxTokens !== undefined) runOptions.maxTokens = req.maxTokens;
    if (req.temperature !== undefined) runOptions.temperature = req.temperature;
    if (req.onToken !== undefined && this.capabilities().streaming) runOptions.onToken = req.onToken;

    const result = await this.options.runText(runOptions);

    if (req.signal?.aborted) throw new CancelledError('酒馆生成已取消');
    if (!result || typeof result.text !== 'string') {
      throw new EngineError('host', 'runText 返回结构异常：缺少 text 字符串');
    }

    const provider = this.options.provider ?? 'sillytavern';
    const model = this.options.model ?? req.model ?? 'default';

    return {
      text: result.text,
      usage: {
        inputTokens: result.inputTokens ?? estimateTokens(`${req.system ?? ''}${req.prompt}`),
        outputTokens: result.outputTokens ?? estimateTokens(result.text),
        provider,
        model,
      },
      finishReason: 'stop',
    };
  }

  async requestInput(request: RequestInputRequest): Promise<unknown> {
    const fn = this.options.requestInput;
    if (!fn) throw new EngineError('host', '当前酒馆环境没有接入用户输入通道');
    return fn(request);
  }

  async saveChapter(chapter: ChapterDraft): Promise<void> {
    const fn = this.options.saveChapter;
    if (!fn) throw new EngineError('host', '当前酒馆环境没有接入章节存储');
    await fn(chapter);
  }

  async readWorldbook(name: string): Promise<string | null> {
    const fn = this.options.getLorebookEntries;
    if (!fn) return null;
    const entries = await fn(name);
    const serialized = JSON.stringify(entries);
    return serialized.length > 200_000 ? serialized.slice(0, 200_000) : serialized;
  }
}
