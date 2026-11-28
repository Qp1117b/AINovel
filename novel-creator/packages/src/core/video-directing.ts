/**
 * core/video-directing —— 视频逐镜调度
 *
 * 镜头时长、景别、运镜按场景覆盖默认分镜。预览时间线与导出共用同一份
 * 调度数据，避免“预演一套、导出另一套”。
 */

import type { StoryboardShot } from './story-export.ts';

export type ShotSize = 'wide' | 'medium' | 'close' | 'detail';
export type CameraMove = 'static' | 'push' | 'pull' | 'pan_left' | 'pan_right';
export type ShotTransition = 'cut' | 'fade' | 'dissolve' | 'slide';

export const SHOT_SIZE_LABELS: Record<ShotSize, string> = {
  wide: '远景',
  medium: '中景',
  close: '近景',
  detail: '特写',
};

export const CAMERA_MOVE_LABELS: Record<CameraMove, string> = {
  static: '固定',
  push: '推镜',
  pull: '拉镜',
  pan_left: '左摇',
  pan_right: '右摇',
};

export const SHOT_TRANSITION_LABELS: Record<ShotTransition, string> = {
  cut: '硬切',
  fade: '淡入',
  dissolve: '叠化',
  slide: '滑动',
};

const SHOT_SIZES = Object.keys(SHOT_SIZE_LABELS) as ShotSize[];
const CAMERA_MOVES = Object.keys(CAMERA_MOVE_LABELS) as CameraMove[];
const SHOT_TRANSITIONS = Object.keys(SHOT_TRANSITION_LABELS) as ShotTransition[];

export interface ShotDirection {
  sceneId: string;
  duration: number;
  size: ShotSize;
  move: CameraMove;
  /** 进入本镜的转场；首镜由播放器直接起画，不参与叠加 */
  transition: ShotTransition;
}

export type ShotDirectionMap = Record<string, ShotDirection>;

export interface DirectedShot extends StoryboardShot {
  size: ShotSize;
  move: CameraMove;
  transition: ShotTransition;
}

export function videoShotDirectionsKey(chapterIndex: number): string {
  return `novel-studio.video-directions.v1.${chapterIndex}`;
}

function clampDuration(value: unknown, fallback: number): number {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(1, Math.min(60, Math.round(number)));
}

function asOneOf<T extends string>(value: unknown, options: T[], fallback: T): T {
  return typeof value === 'string' && options.includes(value as T) ? (value as T) : fallback;
}

/** 归一逐镜调度；只接受已知场景，非法值回退默认并夹取时长 */
export function normalizeShotDirections(
  raw: unknown,
  knownSceneIds?: string[],
): ShotDirectionMap {
  if (!raw || typeof raw !== 'object') return {};
  const entries = Array.isArray(raw) ? raw : Object.values(raw);
  const known = knownSceneIds ? new Set(knownSceneIds) : null;
  const map: ShotDirectionMap = {};
  for (const item of entries) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Partial<ShotDirection>;
    if (typeof record.sceneId !== 'string' || !record.sceneId) continue;
    if (known && !known.has(record.sceneId)) continue;
    map[record.sceneId] = {
      sceneId: record.sceneId,
      duration: clampDuration(record.duration, 8),
      size: asOneOf(record.size, SHOT_SIZES, 'medium'),
      move: asOneOf(record.move, CAMERA_MOVES, 'static'),
      transition: asOneOf(record.transition, SHOT_TRANSITIONS, 'cut'),
    };
  }
  return map;
}

/** 把调度叠加到默认分镜；未覆盖的镜头使用自动时长、中景固定与硬切 */
export function applyShotDirections(
  shots: StoryboardShot[],
  directions: ShotDirectionMap,
): DirectedShot[] {
  return shots.map((shot) => {
    const direction = directions[shot.sceneId];
    return {
      ...shot,
      duration: direction ? clampDuration(direction.duration, shot.duration) : shot.duration,
      size: direction?.size ?? 'medium',
      move: direction?.move ?? 'static',
      transition: direction?.transition ?? 'cut',
    };
  });
}
