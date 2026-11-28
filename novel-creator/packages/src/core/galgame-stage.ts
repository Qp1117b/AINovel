/**
 * core/galgame-stage —— Galgame 舞台计划
 *
 * 把故事图 + 媒体整理成“每个场景演什么”：背景、CG、立绘、BGM、语音、台词行。
 * 预览与 WebGAL 导出共用同一套选择规则，避免 CG 被当成普通背景。
 */

import type { MediaAsset } from './media.ts';
import type { StoryGraph, StoryScene } from './story.ts';

export interface GalgameLine {
  speaker: string;
  text: string;
  /** true = 旁白，不是角色台词 */
  narrative: boolean;
}

export type GalgameDirectiveType =
  | 'background'
  | 'cg'
  | 'figures'
  | 'hide'
  | 'bgm'
  | 'voice'
  | 'se'
  | 'wait'
  | 'flash'
  | 'shake'
  | 'black';

export interface GalgameDirective {
  type: GalgameDirectiveType;
  /** 立绘序号（1 起）或原始参数 */
  figures?: number[];
  /** 等待毫秒 */
  ms?: number;
  /** 音效选择：序号、文件名或 id */
  value?: string;
  raw: string;
}

export interface GalgameBeat {
  index: number;
  kind: 'directive' | 'line';
  raw: string;
  directive?: GalgameDirective;
  line?: GalgameLine;
}

export interface GalgameStageScene {
  sceneId: string;
  background?: MediaAsset;
  cg?: MediaAsset;
  figures: MediaAsset[];
  bgm?: MediaAsset;
  voice?: MediaAsset;
  sfx: MediaAsset[];
  lines: GalgameLine[];
  beats: GalgameBeat[];
}

export interface GalgameCgEntry {
  asset: MediaAsset;
  sceneId: string;
  caption: string;
}

export interface GalgameEnding {
  sceneId: string;
  title: string;
  label: string;
}

export interface GalgameStagePlan {
  scenes: GalgameStageScene[];
  cgGallery: GalgameCgEntry[];
  endings: GalgameEnding[];
  warnings: string[];
}

const NARRATOR = '旁白';
const SPEAKER = /^([A-Za-z\u4e00-\u9fa5][^\s：:，。！？、；「」『』“”"'（）()]{0,9})[：:]\s*(.+)$/;

function stripOuterQuotes(text: string): string {
  return text
    .replace(/^「([\s\S]*)」$/, '$1')
    .replace(/^『([\s\S]*)』$/, '$1')
    .replace(/^“([\s\S]*)”$/, '$1')
    .replace(/^"([\s\S]*)"$/, '$1')
    .trim();
}

/** 按行解析“角色：台词”，没有角色前缀的行保留为旁白 */
export function parseGalgameLines(content: string): GalgameLine[] {
  const blocks = content.split(/\n+/).map((part) => part.trim()).filter(Boolean);
  return blocks.map((line) => {
    const match = SPEAKER.exec(line);
    if (!match || /^[a-z]+:\/\//i.test(line)) {
      return { speaker: NARRATOR, text: stripOuterQuotes(line), narrative: true };
    }
    return { speaker: match[1]!.trim(), text: stripOuterQuotes(match[2]!), narrative: false };
  });
}

const BRACKET = /^\[([^\]\n]{1,40})\]$/;

function parseDirective(raw: string): GalgameDirective | null {
  const inside = BRACKET.exec(raw)?.[1]?.trim();
  if (!inside) return null;
  const [headRaw, ...rest] = inside.split(/[:：]/).map((part) => part.trim());
  const head = (headRaw ?? '').toLowerCase();
  const value = rest.join(':').trim();
  if (head === 'bg' || head === '背景') return { type: 'background', raw };
  if (head === 'cg') return { type: 'cg', raw };
  if (head === 'bgm' || head === '音乐') return { type: 'bgm', raw };
  if (head === 'voice' || head === '语音') return { type: 'voice', raw };
  if (head === 'se' || head === '音效') return { type: 'se', value, raw };
  if (head === 'hide' || head === '隐藏立绘' || head === '清空立绘') return { type: 'hide', raw };
  if (head === 'flash' || head === '闪白') return { type: 'flash', raw };
  if (head === 'shake' || head === '震动') return { type: 'shake', raw };
  if (head === 'black' || head === '黑屏') return { type: 'black', raw };
  if (head === 'figure' || head === '立绘') {
    const figures = (value === '' ? '1,2' : value)
      .split(/[,，\s]+/)
      .map((part) => Number.parseInt(part, 10))
      .filter((index) => Number.isInteger(index) && index >= 1 && index <= 2);
    return { type: 'figures', figures: figures.length > 0 ? figures : [1], raw };
  }
  if (head === 'wait' || head === '等待') {
    const parsed = Number.parseInt(value === '' ? '600' : value, 10);
    const ms = Number.isFinite(parsed) ? Math.min(5000, Math.max(0, parsed)) : 600;
    return { type: 'wait', ms, raw };
  }
  return null;
}

/** 把正文拆成“台词 / 演出指令”序列；未知方括号保留为旁白并记一条警告 */
export function parseGalgameBeats(content: string): { beats: GalgameBeat[]; warnings: string[] } {
  const blocks = content.split(/\n+/).map((part) => part.trim()).filter(Boolean);
  const beats: GalgameBeat[] = [];
  const warnings: string[] = [];
  for (const raw of blocks) {
    const directive = parseDirective(raw);
    if (directive) {
      beats.push({ index: beats.length + 1, kind: 'directive', raw, directive });
      continue;
    }
    if (BRACKET.test(raw)) {
      warnings.push(`未知演出指令 ${raw}，按旁白处理`);
    }
    const line = parseGalgameLines(raw)[0]!;
    beats.push({ index: beats.length + 1, kind: 'line', raw, line });
  }
  return { beats, warnings };
}

function sceneAssets(scene: StoryScene, chapterMedia: MediaAsset[]): MediaAsset[] {
  return [...(scene.media ?? []), ...chapterMedia];
}

function imageOf(assets: MediaAsset[], roles: string[]): MediaAsset | undefined {
  return assets.find((asset) => asset.kind === 'image' && roles.includes(asset.role ?? ''));
}

function audioOf(assets: MediaAsset[], roles: string[]): MediaAsset | undefined {
  return assets.find((asset) => asset.kind === 'audio' && roles.includes(asset.role ?? ''));
}

export function buildGalgameStagePlan(graph: StoryGraph, chapterMedia: MediaAsset[] = []): GalgameStagePlan {
  const cgGallery: GalgameCgEntry[] = [];
  const warnings: string[] = [];
  const chapterBgm = chapterMedia.find((asset) => asset.kind === 'audio' && asset.role === 'bgm');
  const chapterVoice = chapterMedia.find(
    (asset) => asset.kind === 'audio' && ['voice', 'voiceover'].includes(asset.role ?? ''),
  );
  const scenes = graph.scenes.map((scene) => {
    const assets = sceneAssets(scene, chapterMedia);
    const background = imageOf(assets, ['background', 'illustration']);
    // CG 只认场景挂载，避免章级 CG 在每个场景重复出现
    const cg = (scene.media ?? []).find((asset) => asset.kind === 'image' && asset.role === 'cg');
    if (cg) {
      cgGallery.push({
        asset: cg,
        sceneId: scene.id,
        caption: cg.prompt ?? cg.url,
      });
    }
    const bgm = audioOf(assets, ['bgm']) ?? chapterBgm;
    const voice = audioOf(assets, ['voice', 'voiceover']) ?? chapterVoice;
    const parsed = parseGalgameBeats(scene.content);
    warnings.push(...parsed.warnings.map((warning) => `${scene.id}: ${warning}`));
    return {
      sceneId: scene.id,
      ...(background ? { background } : {}),
      ...(cg ? { cg } : {}),
      figures: assets.filter((asset) => asset.kind === 'image' && asset.role === 'standing').slice(0, 2),
      ...(bgm ? { bgm } : {}),
      ...(voice ? { voice } : {}),
      sfx: assets.filter((asset) => asset.kind === 'audio' && asset.role === 'sfx'),
      lines: parsed.beats.flatMap((beat) => (beat.line ? [beat.line] : [])),
      beats: parsed.beats,
    };
  });
  const endings = graph.scenes
    .filter((scene) => !graph.edges.some((edge) => edge.from === scene.id))
    .map((scene, index) => ({
      sceneId: scene.id,
      title: scene.title,
      label: `结局 ${index + 1}`,
    }));
  return { scenes, cgGallery, endings, warnings };
}
