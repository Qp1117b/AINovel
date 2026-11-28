/**
 * host/openai —— OpenAI 兼容宿主
 * 只依赖 fetch：浏览器、Node 22、Electron 都能用。
 * baseUrl 指向 API 根（如 https://api.deepseek.com/v1），chatPath 可覆盖非标准路由
 * （例如 Pollinations 的 /openai）；不把供应商差异散进 UI。
 */

import { CancelledError, EngineError } from '../core/errors.ts';
import type { ChapterDraft, GenerateTextRequest, GenerateTextResult, HostPort, RequestInputRequest } from '../core/host-port.ts';
import { estimateTokens } from '../core/tokens.ts';

export interface OpenAICompatModel {
  id: string;
  name?: string;
  contextLength?: number;
}

export interface OpenAICompatOptions {
  id?: string;
  /** API 根地址；末尾斜杠会被忽略 */
  baseUrl: string;
  /** 默认模型；单次请求可通过 GenerateTextRequest.model 覆盖 */
  model: string;
  /** 逻辑角色 → 具体模型；让节点写 draft/review，换供应商只改这里 */
  modelRoles?: Record<string, string>;
  apiKey?: string;
  /** 记账/成本用的供应商标识，默认 openai-compatible */
  provider?: string;
  /** 默认 /chat/completions；Pollinations 传 /openai */
  chatPath?: string;
  /** 模型列表路径，默认 /models */
  modelsPath?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  headers?: Record<string, string>;
  /** io.chapter 节点的落盘回调；不传则只暂存在内存 */
  onSaveChapter?: (chapter: ChapterDraft) => void | Promise<void>;
  /** 单章工作流没有 UI 输入框时的兜底；不传则声明不支持用户输入 */
  requestInput?: (req: RequestInputRequest) => unknown | Promise<unknown>;
  /** 注入 fetch 便于测试；默认全局 fetch */
  fetchImpl?: typeof fetch;
}

interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

const DEFAULT_TIMEOUT = 120_000;

function joinUrl(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  if (path === '') return base;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

function readContent(payload: unknown): string {
  if (typeof payload !== 'object' || payload === null) return '';
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return '';
  const first = choices[0] as { message?: { content?: unknown }; text?: unknown };
  const content = first.message?.content ?? first.text;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        typeof part === 'string'
          ? part
          : typeof part === 'object' && part !== null && typeof (part as { text?: unknown }).text === 'string'
            ? (part as { text: string }).text
            : '',
      )
      .join('');
  }
  return '';
}

function readUsage(
  payload: unknown,
  fallback: { input: string; output: string; provider: string; model: string },
): GenerateTextResult['usage'] {
  const usage = typeof payload === 'object' && payload !== null ? (payload as { usage?: unknown }).usage : undefined;
  const rec =
    typeof usage === 'object' && usage !== null
      ? (usage as { prompt_tokens?: unknown; completion_tokens?: unknown })
      : {};
  const input =
    typeof rec.prompt_tokens === 'number' && rec.prompt_tokens >= 0
      ? rec.prompt_tokens
      : estimateTokens(fallback.input);
  const output =
    typeof rec.completion_tokens === 'number' && rec.completion_tokens >= 0
      ? rec.completion_tokens
      : estimateTokens(fallback.output);
  return { inputTokens: input, outputTokens: output, provider: fallback.provider, model: fallback.model };
}

export class OpenAICompatHost implements HostPort {
  readonly id: string;
  private readonly options: OpenAICompatOptions;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OpenAICompatOptions) {
    if (!options.baseUrl.trim()) throw new EngineError('validation', 'OpenAICompatHost 缺少 baseUrl');
    if (!options.model.trim()) throw new EngineError('validation', 'OpenAICompatHost 缺少 model');
    this.options = options;
    this.id = options.id ?? 'openai-compatible';
    const impl = options.fetchImpl ?? globalThis.fetch;
    if (typeof impl !== 'function') throw new EngineError('host', '当前环境没有 fetch，无法使用 OpenAI 兼容宿主');
    this.fetchImpl = impl.bind(globalThis);
  }

  capabilities() {
    return {
      text: true,
      image: false,
      audio: false,
      video: false,
      userInput: typeof this.options.requestInput === 'function',
      worldbook: false,
      streaming: false,
    };
  }

  async requestInput(req: RequestInputRequest): Promise<unknown> {
    if (typeof this.options.requestInput !== 'function') {
      throw new EngineError('host', '当前宿主不支持用户输入');
    }
    return this.options.requestInput(req);
  }

  /** 章节节点只需要一个落盘出口；长篇编排由 LongFormService 再写仓储。 */
  async saveChapter(chapter: ChapterDraft): Promise<void> {
    await this.options.onSaveChapter?.(chapter);
  }

  async generateText(req: GenerateTextRequest): Promise<GenerateTextResult> {
    const roleModel = req.modelRole ? this.options.modelRoles?.[req.modelRole] : undefined;
    const requested = req.model?.trim();
    // mock-1 是早期模板的占位符，不能盖掉资源面板选的真实模型。
    const model = roleModel ?? (requested && requested !== 'mock-1' ? requested : this.options.model);
    const provider = this.options.provider ?? 'openai-compatible';
    const messages: ChatMessage[] = [];
    if (req.system) messages.push({ role: 'system', content: req.system });
    messages.push({ role: 'user', content: req.prompt });

    const body: Record<string, unknown> = { model, messages, stream: false };
    const temperature = req.temperature ?? this.options.temperature;
    if (temperature !== undefined) body['temperature'] = temperature;
    const maxTokens = req.maxTokens ?? this.options.maxTokens;
    if (maxTokens !== undefined && maxTokens > 0) body['max_tokens'] = maxTokens;

    const url = joinUrl(this.options.baseUrl, this.options.chatPath ?? '/chat/completions');
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.options.timeoutMs ?? DEFAULT_TIMEOUT);
    const onAbort = (): void => controller.abort();
    req.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const response = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.options.apiKey ? { authorization: `Bearer ${this.options.apiKey}` } : {}),
          ...this.options.headers,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await response.text();
      if (!response.ok) {
        const detail = text.trim().slice(0, 240);
        throw new EngineError(
          'host',
          `${provider}/${model} HTTP ${response.status}${detail ? `：${detail}` : ''}`,
        );
      }

      let payload: unknown;
      try {
        payload = JSON.parse(text);
      } catch {
        throw new EngineError('host', `${provider}/${model} 返回的不是 JSON：${text.slice(0, 120)}`);
      }
      const content = readContent(payload);
      if (!content.trim()) throw new EngineError('host', `${provider}/${model} 返回空正文`);

      const actualModel =
        typeof (payload as { model?: unknown }).model === 'string'
          ? ((payload as { model: string }).model ?? model)
          : model;
      const finishReason =
        typeof (payload as { choices?: Array<{ finish_reason?: unknown }> }).choices?.[0]?.finish_reason === 'string'
          ? ((payload as { choices?: Array<{ finish_reason?: string }> }).choices?.[0]?.finish_reason ?? undefined)
          : undefined;

      req.onToken?.(content);
      const usage = readUsage(payload, {
        input: `${req.system ?? ''}\n${req.prompt}`,
        output: content,
        provider,
        model: actualModel,
      });
      return { text: content, usage, ...(finishReason ? { finishReason } : {}) };
    } catch (e) {
      if (e instanceof EngineError) {
        if (timedOut) throw new EngineError('timeout', `${provider}/${model} 请求超时`);
        throw e;
      }
      if (controller.signal.aborted && !timedOut && req.signal?.aborted) throw new CancelledError();
      if (timedOut) throw new EngineError('timeout', `${provider}/${model} 请求超时`);
      throw new EngineError('host', e instanceof Error ? e.message : String(e), null, e);
    } finally {
      clearTimeout(timer);
      req.signal?.removeEventListener('abort', onAbort);
    }
  }

  /** 拉模型列表；兼容 OpenAI {data:[{id}]} 与 Pollinations [{name}] */
  async listModels(): Promise<OpenAICompatModel[]> {
    const url = joinUrl(this.options.baseUrl, this.options.modelsPath ?? '/models');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(this.options.timeoutMs ?? DEFAULT_TIMEOUT, 30_000));
    try {
      const response = await this.fetchImpl(url, {
        headers: {
          ...(this.options.apiKey ? { authorization: `Bearer ${this.options.apiKey}` } : {}),
          ...this.options.headers,
        },
        signal: controller.signal,
      });
      const text = await response.text();
      if (!response.ok) throw new EngineError('host', `模型列表 HTTP ${response.status}`);
      const payload: unknown = JSON.parse(text);
      const rows = Array.isArray(payload)
        ? payload
        : typeof payload === 'object' && payload !== null && Array.isArray((payload as { data?: unknown }).data)
          ? (payload as { data: unknown[] }).data
          : [];
      return rows
        .map((row): OpenAICompatModel | null => {
          if (typeof row === 'string') return { id: row };
          if (typeof row !== 'object' || row === null) return null;
          const rec = row as { id?: unknown; name?: unknown; context_length?: unknown; contextLength?: unknown };
          const id = typeof rec.id === 'string' ? rec.id : typeof rec.name === 'string' ? rec.name : '';
          if (!id) return null;
          const name = typeof rec.name === 'string' ? rec.name : undefined;
          const contextLength =
            typeof rec.context_length === 'number'
              ? rec.context_length
              : typeof rec.contextLength === 'number'
                ? rec.contextLength
                : undefined;
          return {
            id,
            ...(name ? { name } : {}),
            ...(contextLength !== undefined ? { contextLength } : {}),
          };
        })
        .filter((row): row is OpenAICompatModel => row !== null);
    } catch (e) {
      if (e instanceof EngineError) throw e;
      throw new EngineError('host', e instanceof Error ? e.message : String(e), null, e);
    } finally {
      clearTimeout(timer);
    }
  }
}
