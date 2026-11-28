/**
 * core/host-port —— 宿主能力契约
 * core 只认这个接口：不碰 DOM、不碰 SillyTavern、不碰 fetch。
 */

import type { MediaAsset, MediaKind, MediaUsageDraft } from './media.ts';

export interface HostCapabilities {
  text: boolean;
  image: boolean;
  audio: boolean;
  video: boolean;
  userInput: boolean;
  worldbook: boolean;
  streaming: boolean;
}

export interface GenerateTextRequest {
  prompt: string;
  model: string;
  /** 逻辑模型角色（draft/review/vision…）；由宿主映射到具体部署，优先于 model */
  modelRole?: string;
  system?: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  onToken?: (delta: string) => void;
}

export interface GenerateTextResult {
  text: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
    provider: string;
    model: string;
  };
  finishReason?: string;
}

export interface RequestInputRequest {
  prompt: string;
  mode: 'text' | 'select' | 'confirm';
  options: string[];
  signal?: AbortSignal;
}

export interface ChapterDraft {
  index: number;
  title: string;
  content: string;
  media?: MediaAsset[];
}

export interface GenerateMediaRequest {
  kind: MediaKind;
  prompt: string;
  /** 留空时使用宿主默认模型 */
  model?: string;
  negativePrompt?: string;
  size?: string;
  width?: number;
  height?: number;
  ratio?: string;
  duration?: number;
  resolution?: string;
  seed?: number;
  /** 图生视频/图生图的首帧或参考图 */
  imageUrl?: string;
  voiceId?: string;
  speed?: number;
  emotion?: string;
  format?: string;
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
}

export interface GenerateMediaResult {
  asset: MediaAsset;
  usage: MediaUsageDraft;
}

export interface HostPort {
  readonly id: string;
  capabilities(): HostCapabilities;
  generateText(req: GenerateTextRequest): Promise<GenerateTextResult>;
  generateMedia?(req: GenerateMediaRequest): Promise<GenerateMediaResult>;
  requestInput?(req: RequestInputRequest): Promise<unknown>;
  saveChapter?(chapter: ChapterDraft): Promise<void>;
  readWorldbook?(name: string): Promise<string | null>;
}
