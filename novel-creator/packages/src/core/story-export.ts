/**
 * core/story-export —— 六形态的派生数据
 *
 * 这里不做渲染，只把 StoryGraph 投影成各运行时需要的结构：
 *   视频 → 分镜表；游戏 → Godot 可导入的 manifest。
 * 纯文本直接 linearizeStory()，有图/互动/Galgame 用 mainlineScenes() + StoryPlayer。
 */

import type { MediaAsset } from './media.ts';
import {
  mainlineScenes,
  type StoryEdge,
  type StoryEffect,
  type StoryGraph,
  type StoryScene,
  type StoryVariable,
} from './story.ts';

const IMAGE_ROLES = new Set(['illustration', 'background', 'cg']);
const VIDEO_ROLES = new Set(['clip']);

export interface StoryboardShot {
  id: string;
  index: number;
  sceneId: string;
  title: string;
  text: string;
  /** 秒；按正文长度估算，供预演时间线使用 */
  duration: number;
  image?: MediaAsset;
  clip?: MediaAsset;
  voice?: MediaAsset;
}

export interface GameChoice {
  id: string;
  label: string;
  to: string;
  condition?: string;
  effects?: StoryEffect[];
}

export interface GameScene {
  id: string;
  title: string;
  content: string;
  media: MediaAsset[];
  choices: GameChoice[];
  ending: boolean;
}

export interface GameManifest {
  schema: 'novel-creator/godot@1';
  engine: 'godot-4';
  chapter: string;
  entry: string;
  variables: StoryVariable[];
  scenes: GameScene[];
  settings: {
    quality: string;
    detail: number;
    width: number;
    height: number;
    target: string;
    interaction: string;
    artStyle: string;
    verticalSliceMinutes: number;
  };
  stats: {
    scenes: number;
    choices: number;
    variables: number;
    media: number;
  };
}

export interface StoryboardOptions {
  /** 强制单镜时长；不传则按正文长度估算 */
  secondsPerShot?: number;
}

export interface GameManifestOptions {
  quality?: string;
  detail?: number;
  width?: number;
  height?: number;
  target?: string;
  interaction?: string;
  artStyle?: string;
  verticalSliceMinutes?: number;
}

function imageFor(scene: StoryScene): MediaAsset | undefined {
  return scene.media?.find((asset) => asset.kind === 'image' && IMAGE_ROLES.has(asset.role ?? 'illustration'));
}

function clipFor(scene: StoryScene): MediaAsset | undefined {
  return scene.media?.find((asset) => asset.kind === 'video' && VIDEO_ROLES.has(asset.role ?? 'clip'));
}

function voiceFor(scene: StoryScene): MediaAsset | undefined {
  return scene.media?.find((asset) => asset.kind === 'audio' && (asset.role === 'voice' || asset.role === 'voiceover'));
}

/** 按正文长度估时长：中文约每 55 字 4 秒，限制 4–14 秒 */
export function sceneDuration(content: string): number {
  const length = content.replace(/\s/g, '').length;
  return Math.max(4, Math.min(14, 4 + Math.ceil(length / 55) * 2));
}

/** 视频分镜：只展开主线，不把所有分支拼在一起 */
export function buildStoryboard(graph: StoryGraph, options: StoryboardOptions = {}): StoryboardShot[] {
  const forced = options.secondsPerShot;
  return mainlineScenes(graph).map((scene, index) => {
    const shot: StoryboardShot = {
      id: `shot_${index + 1}`,
      index,
      sceneId: scene.id,
      title: scene.title,
      text: scene.content,
      duration:
        typeof forced === 'number' && Number.isFinite(forced)
          ? Math.max(1, Math.min(60, Math.round(forced)))
          : sceneDuration(scene.content),
    };
    const image = imageFor(scene);
    const clip = clipFor(scene);
    const voice = voiceFor(scene);
    if (image) shot.image = image;
    if (clip) shot.clip = clip;
    if (voice) shot.voice = voice;
    return shot;
  });
}

function choiceOf(edge: StoryEdge): GameChoice {
  return {
    id: edge.id,
    label: edge.label ?? (edge.kind === 'auto' ? '继续' : ''),
    to: edge.to,
    ...(edge.condition ? { condition: edge.condition } : {}),
    ...(edge.effects && edge.effects.length > 0 ? { effects: edge.effects } : {}),
  };
}

/**
 * 游戏数据桥：StoryGraph → Godot 导入清单。
 * 不是运行时，也不是 .tscn；Godot 侧按 manifest 建场景、对话和选项。
 */
export function buildGameManifest(
  graph: StoryGraph,
  chapterTitle: string,
  options: GameManifestOptions = {},
): GameManifest {
  const scenes: GameScene[] = graph.scenes.map((scene) => {
    const choices = graph.edges.filter((edge) => edge.from === scene.id).map(choiceOf);
    return {
      id: scene.id,
      title: scene.title,
      content: scene.content,
      media: scene.media ?? [],
      choices,
      ending: choices.length === 0,
    };
  });
  return {
    schema: 'novel-creator/godot@1',
    engine: 'godot-4',
    chapter: chapterTitle,
    entry: graph.entry,
    variables: graph.variables ?? [],
    scenes,
    settings: {
      quality: options.quality ?? 'standard',
      detail: options.detail ?? 90,
      width: options.width ?? 2560,
      height: options.height ?? 1440,
      target: options.target ?? 'pc',
      interaction: options.interaction ?? 'explore',
      artStyle: options.artStyle ?? 'stylized-realism',
      verticalSliceMinutes: options.verticalSliceMinutes ?? 15,
    },
    stats: {
      scenes: scenes.length,
      choices: graph.edges.length,
      variables: graph.variables?.length ?? 0,
      media: scenes.reduce((total, scene) => total + scene.media.length, 0),
    },
  };
}
