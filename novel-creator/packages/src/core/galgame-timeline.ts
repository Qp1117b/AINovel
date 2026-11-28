/**
 * core/galgame-timeline —— 把演出指令展开成逐句舞台状态
 *
 * 舞台计划只给出场景级素材；真正播放时要按拍执行 [bg]/[cg]/[立绘]/
 * [隐藏立绘]/[语音]/[音效]/[等待]/[闪白]/[震动]/[黑屏]。这里把指令折叠成
 * “第 N 句台词时舞台是什么样”，预览与将来的自研运行时共用同一份结果。
 */

import type { MediaAsset } from './media.ts';
import type { GalgameBeat, GalgameDirective, GalgameStageScene } from './galgame-stage.ts';

export interface GalgameTimelineEntry {
  index: number;
  beatIndex: number;
  speaker: string;
  text: string;
  narrative: boolean;
  /** true = 显示场景背景 */
  background: boolean;
  /** true = 显示场景事件 CG */
  cg: boolean;
  /** 当前可见立绘，1 起；空数组 = 隐藏 */
  figures: number[];
  /** 本句是否应播放场景语音 */
  voice: boolean;
  /** 本句是否应保持 BGM */
  bgm: boolean;
  /** 进入本句前触发的一次性音效 */
  sfx: MediaAsset[];
  /** 进入本句前的等待毫秒 */
  waitMs: number;
  flash: boolean;
  shake: boolean;
  black: boolean;
  raw: string;
}

export interface GalgameTimeline {
  sceneId: string;
  entries: GalgameTimelineEntry[];
  warnings: string[];
}

interface StageState {
  background: boolean;
  cg: boolean;
  figures: number[];
  bgm: boolean;
}

/** 按序号、id、prompt 或 URL 尾匹配场景音效；导出与预览共用 */
export function resolveGalgameSfx(sfx: MediaAsset[], value: string): MediaAsset | undefined {
  const token = value.trim().replace(/^['"]|['"]$/g, '').toLowerCase();
  if (!token) return sfx[0];
  const index = Number.parseInt(token, 10);
  if (Number.isInteger(index) && index >= 1 && index <= sfx.length) return sfx[index - 1];
  return sfx.find((asset) => {
    const id = asset.id.toLowerCase();
    const prompt = (asset.prompt ?? '').toLowerCase();
    const url = asset.url.toLowerCase();
    return id === token || id.includes(token) || prompt.includes(token) || url.endsWith(token);
  });
}

function directiveSfx(
  directive: GalgameDirective,
  scene: GalgameStageScene,
  warnings: string[],
): MediaAsset | undefined {
  if (directive.type !== 'se') return undefined;
  const asset = resolveGalgameSfx(scene.sfx, directive.value ?? '');
  if (!asset) {
    warnings.push(`场景 ${scene.sceneId}: ${directive.raw} 没有匹配的音效素材`);
  }
  return asset;
}

/** 把场景演出折叠成逐句状态；未知/无素材的音效只告警，不中断台词 */
export function buildGalgameTimeline(scene: GalgameStageScene): GalgameTimeline {
  const warnings: string[] = [];
  const state: StageState = {
    background: Boolean(scene.background),
    cg: false,
    figures: scene.figures.map((_, index) => index + 1),
    bgm: Boolean(scene.bgm),
  };
  let pendingVoice = Boolean(scene.voice);
  let pendingSfx: MediaAsset[] = [];
  let pendingWait = 0;
  const transient = { flash: false, shake: false, black: false };
  const entries: GalgameTimelineEntry[] = [];

  const applyDirective = (directive: GalgameDirective): void => {
    switch (directive.type) {
      case 'background':
        state.background = true;
        state.cg = false;
        break;
      case 'cg':
        state.cg = true;
        break;
      case 'figures':
        state.figures = directive.figures && directive.figures.length > 0 ? [...directive.figures] : [1];
        break;
      case 'hide':
        state.figures = [];
        break;
      case 'voice':
        pendingVoice = true;
        break;
      case 'bgm':
        state.bgm = true;
        break;
      case 'se': {
        const asset = directiveSfx(directive, scene, warnings);
        if (asset) pendingSfx.push(asset);
        break;
      }
      case 'wait':
        pendingWait = Math.min(10000, pendingWait + (directive.ms ?? 0));
        break;
      case 'flash':
        transient.flash = true;
        break;
      case 'shake':
        transient.shake = true;
        break;
      case 'black':
        transient.black = true;
        break;
      default:
        break;
    }
  };

  for (const beat of scene.beats) {
    if (beat.kind === 'directive' && beat.directive) {
      applyDirective(beat.directive);
      continue;
    }
    if (!beat.line) continue;
    entries.push({
      index: entries.length,
      beatIndex: beat.index,
      speaker: beat.line.speaker,
      text: beat.line.text,
      narrative: beat.line.narrative,
      background: state.background,
      cg: state.cg,
      figures: [...state.figures],
      voice: pendingVoice,
      bgm: state.bgm,
      sfx: pendingSfx,
      waitMs: pendingWait,
      flash: transient.flash,
      shake: transient.shake,
      black: transient.black,
      raw: beat.raw,
    });
    pendingVoice = false;
    pendingSfx = [];
    pendingWait = 0;
    transient.flash = false;
    transient.shake = false;
    transient.black = false;
  }

  return { sceneId: scene.sceneId, entries, warnings };
}

/** 找到当前句在时间轴上的位置；越界时夹到首/尾，旧数据不会白屏 */
export function resolveTimelineIndex(timeline: GalgameTimeline, index: number): number {
  if (timeline.entries.length === 0) return 0;
  return Math.max(0, Math.min(timeline.entries.length - 1, Math.trunc(index)));
}

export function timelineEntry(timeline: GalgameTimeline, index: number): GalgameTimelineEntry | null {
  if (timeline.entries.length === 0) return null;
  return timeline.entries[resolveTimelineIndex(timeline, index)] ?? null;
}

/** 仅供显示：把 beat 列表里的台词压成一行，用于调试或摘要 */
export function timelineBeatSummary(beats: GalgameBeat[]): string {
  return beats
    .map((beat) => (beat.line ? beat.line.text : beat.raw))
    .join(' / ')
    .slice(0, 160);
}
