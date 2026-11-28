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

export interface GalgameStageScene {
  sceneId: string;
  background?: MediaAsset;
  cg?: MediaAsset;
  figures: MediaAsset[];
  bgm?: MediaAsset;
  voice?: MediaAsset;
  lines: GalgameLine[];
}

export interface GalgameCgEntry {
  asset: MediaAsset;
  sceneId: string;
  caption: string;
}

export interface GalgameStagePlan {
  scenes: GalgameStageScene[];
  cgGallery: GalgameCgEntry[];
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
    return {
      sceneId: scene.id,
      ...(background ? { background } : {}),
      ...(cg ? { cg } : {}),
      figures: assets.filter((asset) => asset.kind === 'image' && asset.role === 'standing').slice(0, 2),
      ...(bgm ? { bgm } : {}),
      ...(voice ? { voice } : {}),
      lines: parseGalgameLines(scene.content),
    };
  });
  return { scenes, cgGallery };
}
