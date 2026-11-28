// ║  API 调用管理器                                                ║
// ║  统一的 LLM/图像/音频 API 调用管理                              ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module services/api-caller
 */

import type { APIResourceData } from '../resource/types';

export interface APICallOptions {
  timeout?: number;
  retries?: number;
  retryDelay?: number;
  maxConcurrency?: number;
  onProgress?: (progress: APIProgress) => void;
}

export interface APIProgress {
  stage: 'pending' | 'calling' | 'retrying' | 'completed' | 'error';
  attempt: number;
  maxAttempts: number;
  message?: string;
}

export interface APICallResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  attempts: number;
  duration: number;
}

export interface LLMCallOptions extends APICallOptions {
  model?: string;
  maxTokens?: number;
  temperature?: number;
  topP?: number;
  stop?: string[];
  stream?: boolean;
}

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMResponse {
  content: string;
  model: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  finishReason?: 'stop' | 'length' | 'content_filter' | 'error';
}

/**
 * API 调用管理器
 */
class APICallManager {
  private defaultTimeout = 60000;
  private defaultRetries = 3;
  private defaultRetryDelay = 1000;

  /**
   * 调用 LLM API
   */
  async callLLM(
    api: APIResourceData,
    messages: LLMMessage[],
    options: LLMCallOptions = {}
  ): Promise<APICallResult<LLMResponse>> {
    const startTime = Date.now();
    const timeout = options.timeout || this.defaultTimeout;
    const retries = options.retries ?? this.defaultRetries;
    const retryDelay = options.retryDelay || this.defaultRetryDelay;

    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= retries + 1; attempt++) {
      options.onProgress?.({
        stage: attempt > 1 ? 'retrying' : 'calling',
        attempt,
        maxAttempts: retries + 1,
        message: attempt > 1 ? `重试 ${attempt - 1}/${retries}` : '调用中...'
      });

      try {
        const result = await this.executeLLMCall(api, messages, options, timeout);
        
        options.onProgress?.({
          stage: 'completed',
          attempt,
          maxAttempts: retries + 1,
          message: '完成'
        });

        return {
          success: true,
          data: result,
          attempts: attempt,
          duration: Date.now() - startTime
        };

      } catch (e) {
        lastError = e instanceof Error ? e : new Error(String(e));
        
        options.onProgress?.({
          stage: 'error',
          attempt,
          maxAttempts: retries + 1,
          message: lastError.message
        });

        if (attempt <= retries) {
          await this.sleep(retryDelay * attempt);
        }
      }
    }

    return {
      success: false,
      error: lastError?.message || 'Unknown error',
      attempts: retries + 1,
      duration: Date.now() - startTime
    };
  }

  /**
   * 执行 LLM 调用
   */
  private async executeLLMCall(
    api: APIResourceData,
    messages: LLMMessage[],
    options: LLMCallOptions,
    timeout: number
  ): Promise<LLMResponse> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json'
      };

      // 根据 provider 添加认证头
      if (api.provider === 'openai') {
        headers['Authorization'] = `Bearer ${api.apiKey}`;
      } else if (api.provider === 'anthropic') {
        headers['x-api-key'] = api.apiKey || '';
        headers['anthropic-version'] = '2023-06-01';
      }

      const body: Record<string, unknown> = {
        model: options.model || api.model,
        messages: messages.map(m => ({ role: m.role, content: m.content })),
        max_tokens: options.maxTokens || api.maxTokens || 4096,
        temperature: options.temperature ?? api.temperature ?? 0.7
      };

      if (options.topP !== undefined) {
        body.top_p = options.topP;
      }

      if (options.stop) {
        body.stop_sequences = options.stop;
      }

      const response = await fetch(api.endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`HTTP ${response.status}: ${errorText}`);
      }

      const data = await response.json();

      // 解析不同 provider 的响应格式
      if (api.provider === 'openai') {
        return {
          content: data.choices?.[0]?.message?.content || '',
          model: data.model || api.model || 'unknown',
          usage: data.usage ? {
            promptTokens: data.usage.prompt_tokens || 0,
            completionTokens: data.usage.completion_tokens || 0,
            totalTokens: data.usage.total_tokens || 0
          } : undefined,
          finishReason: data.choices?.[0]?.finish_reason
        };
      } else if (api.provider === 'anthropic') {
        return {
          content: data.content?.[0]?.text || '',
          model: data.model || api.model || 'unknown',
          usage: data.usage ? {
            promptTokens: data.usage.input_tokens || 0,
            completionTokens: data.usage.output_tokens || 0,
            totalTokens: (data.usage.input_tokens || 0) + (data.usage.output_tokens || 0)
          } : undefined,
          finishReason: data.stop_reason
        };
      }

      // 默认解析
      return {
        content: data.choices?.[0]?.message?.content || data.content?.[0]?.text || '',
        model: api.model || 'unknown'
      };

    } finally {
      clearTimeout(timeoutId);
    }
  }

  /**
   * 调用图像生成 API
   */
  async callImageGen(
    api: APIResourceData,
    prompt: string,
    options: APICallOptions = {}
  ): Promise<APICallResult<{ imageUrl?: string; base64?: string }>> {
    const startTime = Date.now();
    const timeout = options.timeout || this.defaultTimeout;
    const retries = options.retries ?? this.defaultRetries;
    const retryDelay = options.retryDelay || this.defaultRetryDelay;

    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= retries + 1; attempt++) {
      options.onProgress?.({
        stage: attempt > 1 ? 'retrying' : 'calling',
        attempt,
        maxAttempts: retries + 1
      });

      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeout);

        const headers: Record<string, string> = {
          'Content-Type': 'application/json'
        };

        if (api.provider === 'openai') {
          headers['Authorization'] = `Bearer ${api.apiKey}`;
        }

        const response = await fetch(api.endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: api.model || 'dall-e-3',
            prompt,
            n: 1,
            size: '1024x1024'
          }),
          signal: controller.signal
        });

        clearTimeout(timeoutId);

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        const data = await response.json();

        options.onProgress?.({
          stage: 'completed',
          attempt,
          maxAttempts: retries + 1
        });

        return {
          success: true,
          data: {
            imageUrl: data.data?.[0]?.url,
            base64: data.data?.[0]?.base64
          },
          attempts: attempt,
          duration: Date.now() - startTime
        };

      } catch (e) {
        lastError = e instanceof Error ? e : new Error(String(e));
        
        if (attempt <= retries) {
          await this.sleep(retryDelay * attempt);
        }
      }
    }

    return {
      success: false,
      error: lastError?.message,
      attempts: retries + 1,
      duration: Date.now() - startTime
    };
  }

  /**
   * 调用音频生成 API
   */
  async callAudioGen(
    api: APIResourceData,
    text: string,
    options: APICallOptions = {}
  ): Promise<APICallResult<{ audioUrl?: string; base64?: string }>> {
    const startTime = Date.now();
    const timeout = (options.timeout || this.defaultTimeout) * 2; // 音频生成通常更慢

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeout);

      const headers: Record<string, string> = {
        'Content-Type': 'application/json'
      };

      if (api.provider === 'openai') {
        headers['Authorization'] = `Bearer ${api.apiKey}`;
      }

      const response = await fetch(api.endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: api.model || 'tts-1',
          input: text,
          voice: 'alloy'
        }),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();

      return {
        success: true,
        data: {
          audioUrl: data.audio_url,
          base64: data.audio_base64
        },
        attempts: 1,
        duration: Date.now() - startTime
      };

    } catch (e) {
      return {
        success: false,
        error: e instanceof Error ? e.message : 'Unknown error',
        attempts: 1,
        duration: Date.now() - startTime
      };
    }
  }

  /**
   * 批量调用 LLM
   */
  async batchLLM(
    api: APIResourceData,
    requests: { messages: LLMMessage[]; id: string }[],
    options: LLMCallOptions = {}
  ): Promise<Map<string, APICallResult<LLMResponse>>> {
    const results = new Map<string, APICallResult<LLMResponse>>();
    const maxConcurrency = options.maxConcurrency || 4;

    // 分批处理
    for (let i = 0; i < requests.length; i += maxConcurrency) {
      const batch = requests.slice(i, i + maxConcurrency);
      const promises = batch.map(async (req) => {
        const result = await this.callLLM(api, req.messages, options);
        return { id: req.id, result };
      });

      const batchResults = await Promise.all(promises);
      for (const { id, result } of batchResults) {
        results.set(id, result);
      }
    }

    return results;
  }

  /**
   * 设置默认超时
   */
  setDefaultTimeout(timeout: number): void {
    this.defaultTimeout = timeout;
  }

  /**
   * 设置默认重试次数
   */
  setDefaultRetries(retries: number): void {
    this.defaultRetries = retries;
  }

  /**
   * 睡眠
   */
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

// 单例
export const apiCallManager = new APICallManager();

// 便捷函数
export async function callLLM(
  api: APIResourceData,
  messages: LLMMessage[],
  options?: LLMCallOptions
): Promise<APICallResult<LLMResponse>> {
  return apiCallManager.callLLM(api, messages, options);
}

export async function callImageGen(
  api: APIResourceData,
  prompt: string,
  options?: APICallOptions
): Promise<APICallResult<{ imageUrl?: string; base64?: string }>> {
  return apiCallManager.callImageGen(api, prompt, options);
}

export async function callAudioGen(
  api: APIResourceData,
  text: string,
  options?: APICallOptions
): Promise<APICallResult<{ audioUrl?: string; base64?: string }>> {
  return apiCallManager.callAudioGen(api, text, options);
}
