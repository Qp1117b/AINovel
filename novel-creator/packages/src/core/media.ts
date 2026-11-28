/**
 * core/media —— 多模态资产
 * 引擎只认“资产引用”，不关心是远程 URL、data URL 还是本地文件。
 * 媒体供应商差异放在 host/media.ts，节点与章节模型保持稳定。
 */

export type MediaKind = 'image' | 'audio' | 'video';

export type MediaRole =
  | 'illustration'
  | 'voiceover'
  | 'clip'
  | 'reference'
  | 'background'
  | 'standing'
  | 'cg'
  | 'bgm'
  | 'sfx'
  | 'voice';

export interface MediaAsset {
  id: string;
  kind: MediaKind;
  /** 可直接播放/显示的 URL；二进制响应会被宿主转成 data URL */
  url: string;
  mime: string;
  provider: string;
  model: string;
  prompt?: string;
  role?: MediaRole;
  width?: number;
  height?: number;
  duration?: number;
  createdAt: number;
  /** 异步任务型供应商的任务 ID，便于排查 */
  taskId?: string;
  metadata?: Record<string, unknown>;
}

export interface MediaUsageDraft {
  provider: string;
  model: string;
  units: number;
}

export function isMediaAsset(value: unknown, kind?: MediaKind): value is MediaAsset {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const rec = value as Record<string, unknown>;
  if (typeof rec['id'] !== 'string' || rec['id'] === '') return false;
  if (typeof rec['url'] !== 'string' || rec['url'] === '') return false;
  if (rec['kind'] !== 'image' && rec['kind'] !== 'audio' && rec['kind'] !== 'video') return false;
  if (kind !== undefined && rec['kind'] !== kind) return false;
  return typeof rec['provider'] === 'string' && typeof rec['model'] === 'string';
}
