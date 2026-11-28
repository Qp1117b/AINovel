/**
 * media/catalog —— 多模态供应商与模型目录
 *
 * 目标：供应商差异只存在于这张表与 host/media 的协议适配器里。
 * 节点、章节、UI 都只看到 image/audio/video 三种能力，不硬编码厂商。
 */

import type { MediaKind } from '../core/media.ts';

export type MediaProtocol =
  | 'openai-image'
  | 'ark-image'
  | 'pollinations-image'
  | 'openai-speech'
  | 'minimax-speech'
  | 'ark-video'
  | 'minimax-video';

export interface MediaDefaults {
  size: string;
  width: number;
  height: number;
  ratio: string;
  duration: number;
  resolution: string;
  voiceId: string;
  format: string;
}

export interface MediaProviderPreset {
  id: string;
  name: string;
  kind: MediaKind;
  protocol: MediaProtocol;
  baseUrl: string;
  path: string;
  queryPath?: string;
  filePath?: string;
  defaultModel: string;
  models: string[];
  voices?: string[];
  note: string;
  requiresKey: boolean;
  defaults: Partial<MediaDefaults>;
}

const defaults: MediaDefaults = {
  size: '1024x1024',
  width: 1024,
  height: 1024,
  ratio: '16:9',
  duration: 5,
  resolution: '720p',
  voiceId: 'female-shaonv',
  format: 'mp3',
};

export const MEDIA_DEFAULTS = defaults;

export const MEDIA_PRESETS: Record<MediaKind, MediaProviderPreset[]> = {
  image: [
    {
      id: 'ark-seedream',
      name: '火山方舟 · Seedream',
      kind: 'image',
      protocol: 'ark-image',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      path: '/images/generations',
      defaultModel: 'doubao-seedream-5-0-pro-260628',
      models: ['doubao-seedream-5-0-pro-260628', 'doubao-seedream-5-0-260128', 'doubao-seedream-4-5-251128'],
      note: 'Seedream 5.0 / 4.5，支持文生图与参考图；返回 URL 有效期约 24 小时。',
      requiresKey: true,
      defaults: { size: '2K', width: 2048, height: 2048 },
    },
    {
      id: 'openai-image',
      name: 'OpenAI Images',
      kind: 'image',
      protocol: 'openai-image',
      baseUrl: 'https://api.openai.com/v1',
      path: '/images/generations',
      defaultModel: 'gpt-image-1',
      models: ['gpt-image-1', 'gpt-image-1-mini', 'dall-e-3'],
      note: 'OpenAI 图像接口；默认请求 b64_json，避免临时 URL 过期。',
      requiresKey: true,
      defaults: { size: '1024x1024', width: 1024, height: 1024 },
    },
    {
      id: 'pollinations-image',
      name: 'Pollinations 图像',
      kind: 'image',
      protocol: 'pollinations-image',
      baseUrl: 'https://image.pollinations.ai',
      path: '/prompt',
      defaultModel: 'flux',
      models: ['flux', 'turbo'],
      note: '公共池匿名额度不稳定，可能返回 402/429；在 API Key 填 Pollinations token 可提高成功率。',
      requiresKey: false,
      defaults: { width: 1024, height: 1024, size: '1024x1024' },
    },
  ],
  audio: [
    {
      id: 'minimax-tts',
      name: 'MiniMax Speech',
      kind: 'audio',
      protocol: 'minimax-speech',
      baseUrl: 'https://api.minimax.cn',
      path: '/v1/t2a_v2',
      defaultModel: 'speech-2.8-hd',
      models: ['speech-2.8-hd', 'speech-2.8-turbo', 'speech-2.6-hd', 'speech-2.6-turbo', 'speech-02-hd'],
      voices: ['female-shaonv', 'female-yujie', 'female-tianmei', 'male-qn-qingse', 'audiobook_female_1', 'presenter_male'],
      note: '同步 TTS，返回 hex 音频；适合章节旁白、角色台词。音色可填系统音色或复刻音色 ID。',
      requiresKey: true,
      defaults: { voiceId: 'female-shaonv', format: 'mp3' },
    },
    {
      id: 'openai-tts',
      name: 'OpenAI Speech',
      kind: 'audio',
      protocol: 'openai-speech',
      baseUrl: 'https://api.openai.com/v1',
      path: '/audio/speech',
      defaultModel: 'gpt-4o-mini-tts',
      models: ['gpt-4o-mini-tts', 'tts-1', 'tts-1-hd'],
      voices: ['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'],
      note: 'OpenAI 兼容 /audio/speech，返回二进制音频；工作台会转成 data URL 播放。',
      requiresKey: true,
      defaults: { voiceId: 'alloy', format: 'mp3' },
    },
  ],
  video: [
    {
      id: 'seedance',
      name: '火山方舟 · Seedance',
      kind: 'video',
      protocol: 'ark-video',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      path: '/contents/generations/tasks',
      queryPath: '/contents/generations/tasks/{id}',
      defaultModel: 'doubao-seedance-2-5-260628',
      models: ['doubao-seedance-2-5-260628', 'doubao-seedance-1-5-pro-251215', 'doubao-seedance-1-0-pro-250528'],
      note: '异步任务：提交后轮询；Seedance 2.5 支持有声视频。图生视频把参考图接到 image 端口。',
      requiresKey: true,
      defaults: { duration: 5, ratio: '16:9', resolution: '720p' },
    },
    {
      id: 'minimax-hailuo',
      name: 'MiniMax Hailuo 2.3',
      kind: 'video',
      protocol: 'minimax-video',
      baseUrl: 'https://api.minimax.cn',
      path: '/v1/video_generation',
      queryPath: '/v1/query/video_generation',
      filePath: '/v1/files/retrieve',
      defaultModel: 'MiniMax-Hailuo-2.3',
      models: ['MiniMax-Hailuo-2.3', 'MiniMax-Hailuo-02', 'MiniMax-Hailuo-03'],
      note: 'Hailuo 2.3 文生/图生视频；提交返回 task_id，轮询成功后取下载地址。模型名可按账号实际可用 ID 修改。',
      requiresKey: true,
      defaults: { duration: 6, ratio: '16:9', resolution: '1080P' },
    },
  ],
};

export function mediaPreset(kind: MediaKind, id: string): MediaProviderPreset {
  const list = MEDIA_PRESETS[kind];
  return list.find((item) => item.id === id) ?? list[0]!;
}
