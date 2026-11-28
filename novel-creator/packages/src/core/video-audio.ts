/**
 * core/video-audio —— 视频音频轨计划
 *
 * 分镜表只回答“画什么”，音频轨回答“说什么、配什么”。这里把故事图里的
 * 原声/旁白、场景 BGM 与音效按镜头时间轴整理成一份可交给 TTS、剪辑或
 * FFmpeg 的音频清单；没有音频资产时明确告警，而不是假装已有旁白。
 */

import type { MediaAsset } from './media.ts';
import type { StoryGraph, StoryScene } from './story.ts';
import type { DirectedShot } from './video-directing.ts';

export const VIDEO_AUDIO_SCHEMA = 'novel-creator/video-audio@1' as const;

export interface VideoAudioRef {
  id: string;
  url: string;
  role: string;
}

export interface VideoAudioCue {
  index: number;
  sceneId: string;
  title: string;
  start: number;
  end: number;
  narration: string;
  voice: VideoAudioRef | null;
  bgm: VideoAudioRef | null;
  sfx: VideoAudioRef[];
}

export interface VideoAudioPlan {
  schema: typeof VIDEO_AUDIO_SCHEMA;
  duration: number;
  tracks: {
    voice: number;
    bgm: number;
    sfx: number;
    narrationChars: number;
  };
  cues: VideoAudioCue[];
  warnings: string[];
}

function refOf(asset: MediaAsset | undefined): VideoAudioRef | null {
  if (!asset) return null;
  return { id: asset.id, url: asset.url, role: asset.role ?? '' };
}

function audioAsset(assets: MediaAsset[], roles: string[]): MediaAsset | undefined {
  return assets.find((asset) => asset.kind === 'audio' && roles.includes(asset.role ?? ''));
}

/** 去掉独占一行的演出指令，保留可朗读的正文 */
export function cleanNarration(content: string): string {
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !/^\[[^\]\n]{1,40}\]$/.test(line))
    .join('\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function sceneOf(graph: StoryGraph, sceneId: string): StoryScene | undefined {
  return graph.scenes.find((scene) => scene.id === sceneId);
}

/**
 * 生成音频轨。时间轴与逐镜调度完全一致；首镜从 0 开始，转场不计入时长。
 * 场景没有 BGM 时回退到章级 BGM；音效只取当前场景挂载，避免跨场误响。
 */
export function buildVideoAudioPlan(
  graph: StoryGraph,
  shots: DirectedShot[],
  chapterMedia: MediaAsset[] = [],
): VideoAudioPlan {
  const chapterBgm = chapterMedia.find((asset) => asset.kind === 'audio' && asset.role === 'bgm');
  let cursor = 0;
  const cues = shots.map((shot) => {
    const scene = sceneOf(graph, shot.sceneId);
    const assets = [...(scene?.media ?? []), ...chapterMedia];
    const narration = cleanNarration(shot.text);
    const voice = shot.voice ?? audioAsset(assets, ['voice', 'voiceover']);
    const bgm = audioAsset(assets, ['bgm']) ?? chapterBgm;
    const sfx = assets.filter((asset) => asset.kind === 'audio' && asset.role === 'sfx');
    const start = cursor;
    const end = cursor + shot.duration;
    cursor = end;
    return {
      index: shot.index + 1,
      sceneId: shot.sceneId,
      title: shot.title,
      start,
      end,
      narration,
      voice: refOf(voice),
      bgm: refOf(bgm),
      sfx: sfx.map((asset) => refOf(asset)!),
    };
  });
  const warnings: string[] = [];
  cues.forEach((cue) => {
    if (cue.narration && !cue.voice) {
      warnings.push(`镜头 ${cue.index} 有旁白但没有原声，需 TTS 或显式静音`);
    }
  });
  if (cues.length > 0 && cues.every((cue) => !cue.bgm)) {
    warnings.push('全章没有 BGM，导出时保持无声或由剪辑器补配');
  }
  return {
    schema: VIDEO_AUDIO_SCHEMA,
    duration: cursor,
    tracks: {
      voice: cues.filter((cue) => cue.voice).length,
      bgm: cues.filter((cue) => cue.bgm).length,
      sfx: cues.reduce((sum, cue) => sum + cue.sfx.length, 0),
      narrationChars: cues.reduce((sum, cue) => sum + cue.narration.replace(/\s/g, '').length, 0),
    },
    cues,
    warnings,
  };
}
