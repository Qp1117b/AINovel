/**
 * 工作台资源设置：供应方 / 端点 / 模型 / 计费。
 * 只存本机 localStorage；不写进项目配置，避免 API Key 跟着文档走。
 */

import type { PriceRule } from '@engine/core';

export type ResourceKind = 'mock' | 'openai';
export type PresetId = 'mock' | 'pollinations' | 'openrouter' | 'deepseek' | 'ollama' | 'custom';

export interface ResourceConfig {
  presetId: PresetId;
  name: string;
  kind: ResourceKind;
  baseUrl: string;
  chatPath: string;
  modelsPath: string;
  model: string;
  provider: string;
  apiKey: string;
  temperature: number;
  maxTokens: number;
  inputPerMTok: number;
  outputPerMTok: number;
  budgetCny: number;
  /** 长篇落库后自动抽取实体 */
  extractEntities: boolean;
  /** 长篇落库后做一致性审校 */
  checkConsistency: boolean;
}

export interface ResourcePreset {
  id: PresetId;
  name: string;
  note: string;
  config: ResourceConfig;
}

const base: Omit<ResourceConfig, 'presetId' | 'name' | 'kind' | 'baseUrl' | 'chatPath' | 'modelsPath' | 'model' | 'provider'> = {
  apiKey: '',
  temperature: 0.8,
  maxTokens: 700,
  inputPerMTok: 0,
  outputPerMTok: 0,
  budgetCny: 5,
  extractEntities: true,
  checkConsistency: true,
};

export const PRESETS: ResourcePreset[] = [
  {
    id: 'mock',
    name: 'Mock 本地',
    note: '确定性模拟，适合跑 UI 与回归测试，不产生费用。',
    config: {
      ...base,
      presetId: 'mock',
      name: 'Mock 本地',
      kind: 'mock',
      baseUrl: '',
      chatPath: '',
      modelsPath: '',
      model: 'mock-1',
      provider: 'mock',
    },
  },
  {
    id: 'pollinations',
    name: 'Pollinations 免费',
    note: '无需 Key，经工作台同源反代访问；匿名档约 45 秒 1 次回复，默认关闭抽取/审校，适合冒烟，不适合连写。',
    config: {
      ...base,
      presetId: 'pollinations',
      name: 'Pollinations 免费',
      kind: 'openai',
      baseUrl: '/api/llm',
      chatPath: '/openai',
      modelsPath: '/models',
      model: 'openai',
      provider: 'pollinations',
      extractEntities: false,
      checkConsistency: false,
    },
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    note: '聚合多家模型，带 :free 后缀的免费模型需要注册 Key；可用下方按钮拉模型列表。',
    config: {
      ...base,
      presetId: 'openrouter',
      name: 'OpenRouter',
      kind: 'openai',
      baseUrl: 'https://openrouter.ai/api/v1',
      chatPath: '/chat/completions',
      modelsPath: '/models',
      model: 'nvidia/nemotron-3.5-lightning:free',
      provider: 'openrouter',
    },
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    note: '国内直连，OpenAI 兼容；计费按官网单价填，不填则成本显示未定价。',
    config: {
      ...base,
      presetId: 'deepseek',
      name: 'DeepSeek',
      kind: 'openai',
      baseUrl: 'https://api.deepseek.com/v1',
      chatPath: '/chat/completions',
      modelsPath: '/models',
      model: 'deepseek-chat',
      provider: 'deepseek',
    },
  },
  {
    id: 'ollama',
    name: 'Ollama 本地',
    note: '本机 11434 端口；模型名填已 pull 的模型（如 qwen2.5:7b），零成本、无网络依赖。',
    config: {
      ...base,
      presetId: 'ollama',
      name: 'Ollama 本地',
      kind: 'openai',
      baseUrl: 'http://localhost:11434/v1',
      chatPath: '/chat/completions',
      modelsPath: '/models',
      model: 'qwen2.5:7b',
      provider: 'ollama',
    },
  },
  {
    id: 'custom',
    name: '自定义兼容端点',
    note: '任何 OpenAI Chat Completions 兼容服务；chatPath 可填 /v1/chat/completions 或供应商专用路由。',
    config: {
      ...base,
      presetId: 'custom',
      name: '自定义',
      kind: 'openai',
      baseUrl: '',
      chatPath: '/chat/completions',
      modelsPath: '/models',
      model: '',
      provider: 'openai-compatible',
    },
  },
];

export const DEFAULT_RESOURCE: ResourceConfig = PRESETS[0]!.config;

const STORAGE_KEY = 'novel-studio.resource.v2';

export function presetById(id: PresetId): ResourcePreset {
  return PRESETS.find((preset) => preset.id === id) ?? PRESETS[0]!;
}

export function loadResource(): ResourceConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_RESOURCE };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return { ...DEFAULT_RESOURCE };
    const rec = parsed as Partial<ResourceConfig>;
    if (rec.kind !== 'mock' && rec.kind !== 'openai') return { ...DEFAULT_RESOURCE };
    const preset = presetById(rec.presetId ?? 'custom');
    const next: ResourceConfig = {
      ...preset.config,
      ...rec,
      presetId: rec.presetId ?? 'custom',
      apiKey: typeof rec.apiKey === 'string' ? rec.apiKey : '',
      temperature: clampNumber(rec.temperature, 0, 2, 0.8),
      maxTokens: Math.round(clampNumber(rec.maxTokens, 16, 32768, 700)),
      inputPerMTok: clampNumber(rec.inputPerMTok, 0, 10000, 0),
      outputPerMTok: clampNumber(rec.outputPerMTok, 0, 10000, 0),
      budgetCny: clampNumber(rec.budgetCny, 0, 10000, 5),
      extractEntities: rec.extractEntities !== false,
      checkConsistency: rec.checkConsistency !== false,
    };
    // 旧版 Pollinations 预设存的是绝对地址，浏览器直连会被 Turnstile 拦；迁到同源反代。
    if (next.presetId === 'pollinations' && /pollinations\.ai/.test(next.baseUrl)) {
      next.baseUrl = '/api/llm';
      next.chatPath = '/openai';
      next.modelsPath = '/models';
    }
    return next;
  } catch {
    return { ...DEFAULT_RESOURCE };
  }
}

export function saveResource(config: ResourceConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // 隐私模式/存储满时忽略：设置仍在当前会话生效
  }
}

export function sanitizeResource(config: ResourceConfig): ResourceConfig {
  return {
    ...config,
    name: config.name.trim() || '自定义',
    baseUrl: config.baseUrl.trim(),
    chatPath: config.chatPath.trim(),
    modelsPath: config.modelsPath.trim(),
    model: config.model.trim(),
    provider: config.provider.trim() || (config.kind === 'mock' ? 'mock' : 'openai-compatible'),
    apiKey: config.apiKey.trim(),
    temperature: clampNumber(config.temperature, 0, 2, 0.8),
    maxTokens: Math.round(clampNumber(config.maxTokens, 16, 32768, 700)),
    inputPerMTok: clampNumber(config.inputPerMTok, 0, 10000, 0),
    outputPerMTok: clampNumber(config.outputPerMTok, 0, 10000, 0),
    budgetCny: clampNumber(config.budgetCny, 0, 10000, 5),
    extractEntities: config.extractEntities !== false,
    checkConsistency: config.checkConsistency !== false,
  };
}

export function resourceSignature(config: ResourceConfig): string {  return [
    config.kind,
    config.baseUrl,
    config.chatPath,
    config.model,
    config.provider,
    config.apiKey,
    config.temperature,
    config.maxTokens,
    config.extractEntities,
    config.checkConsistency,
  ].join('|');
}

export function toPriceRules(config: ResourceConfig): PriceRule[] {
  return [
    {
      provider: config.provider,
      model: config.model,
      inputPerMTok: config.inputPerMTok,
      outputPerMTok: config.outputPerMTok,
    },
    {
      provider: config.provider,
      model: '*',
      inputPerMTok: config.inputPerMTok,
      outputPerMTok: config.outputPerMTok,
    },
  ];
}

export function endpointLabel(config: ResourceConfig): string {
  if (config.kind === 'mock') return '本地模拟';
  if (config.baseUrl.startsWith('/')) return '同源反代';
  try {
    const url = new URL(config.baseUrl);
    return url.host;
  } catch {
    return config.baseUrl || '未填写端点';
  }
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}
