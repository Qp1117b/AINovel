/**
 * 工作台资源设置：文本 / 图像 / 音频 / 视频供应商与计费。
 * 只存本机 localStorage；不写进项目配置，避免 API Key 跟着文档走。
 */

import type { PriceRule } from '@engine/core';
import type { MediaKind } from '@engine/core';
import type { MediaProviderConfig } from '@engine/host-media';
import { MEDIA_DEFAULTS, MEDIA_PRESETS, mediaPreset, type MediaProtocol } from '@engine/media';

export type ResourceKind = 'mock' | 'openai';
export type PresetId =
  | 'mock'
  | 'pollinations'
  | 'openrouter'
  | 'deepseek'
  | 'moonshot'
  | 'zhipu'
  | 'siliconflow'
  | 'minimax'
  | 'ollama'
  | 'custom';

export interface MediaSettings {
  enabled: boolean;
  presetId: string;
  name: string;
  protocol: MediaProtocol;
  baseUrl: string;
  path: string;
  queryPath: string;
  filePath: string;
  model: string;
  apiKey: string;
  /** 浏览器直连被 CORS 拦时走本地 /api/media */
  viaProxy: boolean;
  size: string;
  width: number;
  height: number;
  ratio: string;
  duration: number;
  resolution: string;
  voiceId: string;
  format: string;
  /** 每次生成的估价（人民币） */
  perCall: number;
}

export interface ResourceConfig {
  presetId: PresetId;
  name: string;
  kind: ResourceKind;
  baseUrl: string;
  chatPath: string;
  modelsPath: string;
  model: string;
  /** 逻辑角色 → 具体模型；节点写 draft/review/extract，换模型不用改图 */
  modelRoles: Record<string, string>;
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
  image: MediaSettings;
  audio: MediaSettings;
  video: MediaSettings;
}

export interface ResourcePreset {
  id: PresetId;
  name: string;
  note: string;
  config: ResourceConfig;
}

export function mediaSettingsFromPreset(
  kind: MediaKind,
  presetId: string,
  enabled = false,
): MediaSettings {
  const preset = mediaPreset(kind, presetId);
  const merged = { ...MEDIA_DEFAULTS, ...preset.defaults };
  return {
    enabled,
    presetId: preset.id,
    name: preset.name,
    protocol: preset.protocol,
    baseUrl: preset.baseUrl,
    path: preset.path,
    queryPath: preset.queryPath ?? '',
    filePath: preset.filePath ?? '',
    model: preset.defaultModel,
    apiKey: '',
    viaProxy: true,
    size: merged.size,
    width: merged.width,
    height: merged.height,
    ratio: merged.ratio,
    duration: merged.duration,
    resolution: merged.resolution,
    voiceId: merged.voiceId,
    format: merged.format,
    perCall: 0,
  };
}

const defaultMedia: Pick<ResourceConfig, 'image' | 'audio' | 'video'> = {
  image: mediaSettingsFromPreset('image', 'pollinations-image', true),
  audio: mediaSettingsFromPreset('audio', 'minimax-tts', false),
  video: mediaSettingsFromPreset('video', 'seedance', false),
};

const base: Omit<ResourceConfig, 'presetId' | 'name' | 'kind' | 'baseUrl' | 'chatPath' | 'modelsPath' | 'model' | 'provider'> = {
  apiKey: '',
  modelRoles: {},
  temperature: 0.8,
  maxTokens: 700,
  inputPerMTok: 0,
  outputPerMTok: 0,
  budgetCny: 5,
  extractEntities: true,
  checkConsistency: true,
  ...defaultMedia,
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
    id: 'moonshot',
    name: 'Moonshot / Kimi',
    note: '月之暗面 OpenAI 兼容端点；长上下文与中文叙事见长，模型 ID 以控制台为准。',
    config: {
      ...base,
      presetId: 'moonshot',
      name: 'Moonshot / Kimi',
      kind: 'openai',
      baseUrl: 'https://api.moonshot.cn/v1',
      chatPath: '/chat/completions',
      modelsPath: '/models',
      model: 'kimi-k2.5',
      provider: 'moonshot',
    },
  },
  {
    id: 'zhipu',
    name: '智谱 GLM',
    note: '智谱开放平台 OpenAI 兼容端点；GLM 系列适合中文长文与结构化输出。',
    config: {
      ...base,
      presetId: 'zhipu',
      name: '智谱 GLM',
      kind: 'openai',
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      chatPath: '/chat/completions',
      modelsPath: '/models',
      model: 'glm-4.6',
      provider: 'zhipu',
    },
  },
  {
    id: 'siliconflow',
    name: 'SiliconFlow',
    note: '硅基流动聚合开源模型；一个 Key 可切 DeepSeek、Qwen、Kimi 等，模型 ID 用斜杠全名。',
    config: {
      ...base,
      presetId: 'siliconflow',
      name: 'SiliconFlow',
      kind: 'openai',
      baseUrl: 'https://api.siliconflow.cn/v1',
      chatPath: '/chat/completions',
      modelsPath: '/models',
      model: 'deepseek-ai/DeepSeek-V3',
      provider: 'siliconflow',
    },
  },
  {
    id: 'minimax',
    name: 'MiniMax 文本',
    note: 'MiniMax 开放平台也提供 OpenAI 兼容文本端点；与下方 MiniMax 图像/音频/视频共用账号。',
    config: {
      ...base,
      presetId: 'minimax',
      name: 'MiniMax 文本',
      kind: 'openai',
      baseUrl: 'https://api.minimax.cn/v1',
      chatPath: '/chat/completions',
      modelsPath: '/models',
      model: 'MiniMax-M2.1',
      provider: 'minimax',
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

const STORAGE_KEY = 'novel-studio.resource.v3';
const LEGACY_KEY = 'novel-studio.resource.v2';

export function presetById(id: PresetId): ResourcePreset {
  return PRESETS.find((preset) => preset.id === id) ?? PRESETS[0]!;
}

function normalizeMedia(value: unknown, kind: MediaKind): MediaSettings {
  const fallback = mediaSettingsFromPreset(kind, kind === 'image' ? 'pollinations-image' : kind === 'audio' ? 'minimax-tts' : 'seedance', kind === 'image');
  if (!value || typeof value !== 'object') return fallback;
  const rec = value as Partial<MediaSettings>;
  const preset = mediaPreset(kind, typeof rec.presetId === 'string' ? rec.presetId : fallback.presetId);
  return {
    ...fallback,
    ...rec,
    enabled: rec.enabled === true,
    presetId: preset.id,
    name: typeof rec.name === 'string' ? rec.name : preset.name,
    protocol: preset.protocol,
    baseUrl: typeof rec.baseUrl === 'string' ? rec.baseUrl : preset.baseUrl,
    path: typeof rec.path === 'string' ? rec.path : preset.path,
    queryPath: typeof rec.queryPath === 'string' ? rec.queryPath : (preset.queryPath ?? ''),
    filePath: typeof rec.filePath === 'string' ? rec.filePath : (preset.filePath ?? ''),
    model: typeof rec.model === 'string' && rec.model !== '' ? rec.model : preset.defaultModel,
    apiKey: typeof rec.apiKey === 'string' ? rec.apiKey : '',
    viaProxy: rec.viaProxy !== false,
    size: typeof rec.size === 'string' ? rec.size : fallback.size,
    width: Math.round(clampNumber(rec.width, 64, 8192, fallback.width)),
    height: Math.round(clampNumber(rec.height, 64, 8192, fallback.height)),
    ratio: typeof rec.ratio === 'string' ? rec.ratio : fallback.ratio,
    duration: clampNumber(rec.duration, 1, 30, fallback.duration),
    resolution: typeof rec.resolution === 'string' ? rec.resolution : fallback.resolution,
    voiceId: typeof rec.voiceId === 'string' ? rec.voiceId : fallback.voiceId,
    format: typeof rec.format === 'string' ? rec.format : fallback.format,
    perCall: clampNumber(rec.perCall, 0, 10000, fallback.perCall),
  };
}

export function loadResource(): ResourceConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_KEY);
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
      modelRoles:
        typeof rec.modelRoles === 'object' && rec.modelRoles !== null && !Array.isArray(rec.modelRoles)
          ? Object.fromEntries(
              Object.entries(rec.modelRoles).filter(
                (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== '',
              ),
            )
          : {},
      budgetCny: clampNumber(rec.budgetCny, 0, 10000, 5),
      extractEntities: rec.extractEntities !== false,
      checkConsistency: rec.checkConsistency !== false,
      image: normalizeMedia(rec.image, 'image'),
      audio: normalizeMedia(rec.audio, 'audio'),
      video: normalizeMedia(rec.video, 'video'),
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

function sanitizeMedia(config: MediaSettings, kind: MediaKind): MediaSettings {
  const preset = mediaPreset(kind, config.presetId);
  return {
    ...config,
    presetId: preset.id,
    name: config.name.trim() || preset.name,
    baseUrl: config.baseUrl.trim(),
    path: config.path.trim(),
    queryPath: config.queryPath.trim(),
    filePath: config.filePath.trim(),
    model: config.model.trim(),
    apiKey: config.apiKey.trim(),
    size: config.size.trim(),
    width: Math.round(clampNumber(config.width, 64, 8192, 1024)),
    height: Math.round(clampNumber(config.height, 64, 8192, 1024)),
    ratio: config.ratio.trim() || '16:9',
    duration: clampNumber(config.duration, 1, 30, 5),
    resolution: config.resolution.trim() || '720p',
    voiceId: config.voiceId.trim(),
    format: config.format.trim() || 'mp3',
    perCall: clampNumber(config.perCall, 0, 10000, 0),
  };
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
    image: sanitizeMedia(config.image, 'image'),
    audio: sanitizeMedia(config.audio, 'audio'),
    video: sanitizeMedia(config.video, 'video'),
  };
}

export function resourceSignature(config: ResourceConfig): string {
  return [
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
    JSON.stringify({ image: config.image, audio: config.audio, video: config.video }),
  ].join('|');
}

export function toPriceRules(config: ResourceConfig): PriceRule[] {
  const rules: PriceRule[] = [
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
  for (const kind of ['image', 'audio', 'video'] as const) {
    const media = config[kind];
    if (!media.enabled || media.perCall <= 0) continue;
    rules.push({
      provider: media.presetId,
      model: media.model.trim() || '*',
      inputPerMTok: 0,
      outputPerMTok: 0,
      perCall: media.perCall,
    });
    rules.push({
      provider: media.presetId,
      model: '*',
      inputPerMTok: 0,
      outputPerMTok: 0,
      perCall: media.perCall,
    });
  }
  return rules;
}

export function toMediaProviders(config: ResourceConfig): Partial<Record<MediaKind, MediaProviderConfig>> {
  const providers: Partial<Record<MediaKind, MediaProviderConfig>> = {};
  for (const kind of ['image', 'audio', 'video'] as const) {
    const media = config[kind];
    if (!media.enabled || !media.baseUrl.trim()) continue;
    providers[kind] = {
      id: media.presetId,
      kind,
      protocol: media.protocol,
      baseUrl: media.baseUrl,
      path: media.path,
      model: media.model,
      apiKey: media.apiKey,
      viaProxy: media.viaProxy,
      ...(media.queryPath ? { queryPath: media.queryPath } : {}),
      ...(media.filePath ? { filePath: media.filePath } : {}),
    };
  }
  return providers;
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

export function mediaSummary(config: ResourceConfig): string {
  const enabled = (['image', 'audio', 'video'] as const).filter((kind) => config[kind].enabled);
  if (enabled.length === 0) return '多模态未启用';
  return enabled
    .map((kind) => `${kind === 'image' ? '图' : kind === 'audio' ? '音' : '视频'} ${config[kind].model || '默认'}`)
    .join(' · ');
}

export function mediaCatalogFor(kind: MediaKind) {
  return MEDIA_PRESETS[kind];
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}
