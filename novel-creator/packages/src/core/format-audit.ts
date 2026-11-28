import type { MediaAsset } from './media.ts';
import {
  defaultFormatProfiles,
  formatQualityTarget,
  type FormatProfiles,
  type FormatQualityTarget,
  type QualityLevel,
} from './format-settings.ts';
import { CHAPTER_FORMATS, mainlineScenes, validateStory, type ChapterFormat, type StoryGraph, type StoryScene } from './story.ts';

export type AuditCheckStatus = 'pass' | 'warn' | 'fail';
export type AuditStatus = 'ready' | 'partial' | 'empty';

export interface FormatAuditCheck {
  id: string;
  label: string;
  status: AuditCheckStatus;
  detail: string;
  weight: number;
}

export interface FormatAudit {
  format: ChapterFormat;
  name: string;
  score: number;
  status: AuditStatus;
  quality: QualityLevel;
  target: FormatQualityTarget;
  checks: FormatAuditCheck[];
}

const AUDIT_STATUS_LABELS: Record<AuditStatus, string> = {
  ready: '可发布',
  partial: '待补齐',
  empty: '未成型',
};

export function auditStatusLabel(status: AuditStatus): string {
  return AUDIT_STATUS_LABELS[status];
}

function assetsOf(scene: StoryScene, chapterMedia: MediaAsset[] = []): MediaAsset[] {
  return [...(scene.media ?? []), ...chapterMedia];
}

function allAssets(scenes: StoryScene[], chapterMedia: MediaAsset[] = []): MediaAsset[] {
  const seen = new Set<string>();
  const result: MediaAsset[] = [];
  for (const scene of scenes) {
    for (const asset of assetsOf(scene, chapterMedia)) {
      if (seen.has(asset.id)) continue;
      seen.add(asset.id);
      result.push(asset);
    }
  }
  return result;
}

function countRole(assets: MediaAsset[], role: string): number {
  return assets.filter((asset) => asset.role === role).length;
}

function cover(scenes: StoryScene[], chapterMedia: MediaAsset[] | undefined, test: (assets: MediaAsset[]) => boolean): number {
  return scenes.filter((scene) => test(assetsOf(scene, chapterMedia ?? []))).length;
}

function check(
  id: string,
  label: string,
  status: AuditCheckStatus,
  detail: string,
  weight = 1,
): FormatAuditCheck {
  return { id, label, status, detail, weight };
}

function coverageCheck(
  id: string,
  label: string,
  covered: number,
  total: number,
  weight: number,
  noun: string,
  expected = 1,
): FormatAuditCheck {
  if (total === 0) return check(id, label, 'fail', '还没有场景', weight);
  const target = `${Math.ceil(total * expected)}/${total} ${noun}`;
  const ratio = covered / total;
  if (ratio >= expected) return check(id, label, 'pass', `${covered}/${total} ${noun} · 目标 ${target}`, weight);
  if (covered > 0) return check(id, label, 'warn', `${covered}/${total} ${noun} · 目标 ${target}`, weight);
  return check(id, label, 'fail', `0/${total} ${noun} · 目标 ${target}`, weight);
}

function shortText(text: string, limit = 180): number {
  return text.replace(/\s/g, '').length;
}

function scoreOf(
  format: ChapterFormat,
  checks: FormatAuditCheck[],
  quality: QualityLevel,
  target: FormatQualityTarget,
): FormatAudit {
  const total = checks.reduce((sum, item) => sum + item.weight, 0);
  const earned = checks.reduce(
    (sum, item) => sum + item.weight * (item.status === 'pass' ? 1 : item.status === 'warn' ? 0.55 : 0),
    0,
  );
  const score = Math.round((earned / Math.max(1, total)) * 100);
  const criticalFail = checks.some((item) => item.weight >= 3 && item.status === 'fail');
  const spec = CHAPTER_FORMATS.find((item) => item.id === format);
  return {
    format,
    name: spec?.short ?? format,
    score,
    status: criticalFail ? 'empty' : score >= 80 ? 'ready' : score >= 45 ? 'partial' : 'empty',
    quality,
    target,
    checks,
  };
}

export function auditChapterFormats(
  graph: StoryGraph,
  chapterMedia: MediaAsset[] = [],
  profiles: FormatProfiles = defaultFormatProfiles(),
): Record<ChapterFormat, FormatAudit> {
  const scenes = graph.scenes;
  const media = allAssets(scenes, chapterMedia);
  const choices = graph.edges.filter((edge) => edge.kind === 'choice');
  const endings = scenes.filter((scene) => !graph.edges.some((edge) => edge.from === scene.id));
  const structured = validateStory(graph).filter((issue) => issue.severity === 'error');
  const totalChars = scenes.reduce((sum, scene) => sum + shortText(scene.content), 0);
  const mainline = mainlineScenes(graph);
  const targets = {
    text: formatQualityTarget('text', profiles.text.quality),
    illustrated: formatQualityTarget('illustrated', profiles.illustrated.quality),
    interactive: formatQualityTarget('interactive', profiles.interactive.quality),
    galgame: formatQualityTarget('galgame', profiles.galgame.quality),
    video: formatQualityTarget('video', profiles.video.quality),
    game: formatQualityTarget('game', profiles.game.quality),
  };

  const textChecks: FormatAuditCheck[] = [
    check('scenes', '章节骨骼', scenes.length > 0 ? 'pass' : 'fail', `${scenes.length} 个场景`, 2),
    check(
      'body',
      '正文体量',
      totalChars >= targets.text.bodyChars ? 'pass' : totalChars > 0 ? 'warn' : 'fail',
      `${totalChars} 字 · 目标 ≥ ${targets.text.bodyChars}`,
      3,
    ),
    coverageCheck('titles', '标题与正文完整', scenes.filter((scene) => scene.title.trim() && scene.content.trim()).length, scenes.length, 2, '场景完整'),
    check('mainline', '主线可读', mainline.length >= 2 ? 'pass' : mainline.length === 1 ? 'warn' : 'fail', `${mainline.length} 个主线场景`, 1),
  ];

  const illustrationScenes = scenes.filter((scene) =>
    assetsOf(scene, chapterMedia).some((asset) => asset.kind === 'image' && ['illustration', 'cg'].includes(asset.role ?? 'illustration')),
  ).length;
  const promptScenes = scenes.filter((scene) =>
    assetsOf(scene, chapterMedia).some((asset) => asset.kind === 'image' && Boolean(asset.prompt || asset.model)),
  ).length;
  const illustratedChecks: FormatAuditCheck[] = [
    check('scenes', '章节骨骼', scenes.length > 0 ? 'pass' : 'fail', `${scenes.length} 个场景`, 1),
    coverageCheck(
      'images',
      '插图覆盖',
      illustrationScenes,
      scenes.length,
      3,
      '场景有插图',
      targets.illustrated.mediaCoverage,
    ),
    coverageCheck(
      'captions',
      '图注信息',
      promptScenes,
      scenes.length,
      1,
      '场景有图注线索',
      targets.illustrated.mediaCoverage,
    ),
    check('media', '媒体资产', media.length > 0 ? 'pass' : 'fail', `${media.length} 个资产`, 1),
  ];

  const conditionalEdges = graph.edges.filter((edge) => Boolean(edge.condition)).length;
  const interactiveChecks: FormatAuditCheck[] = [
    check('structure', '故事图结构', structured.length === 0 ? 'pass' : 'fail', structured.length === 0 ? '无断边/重复/不可达' : `${structured.length} 个结构错误`, 2),
    check('choices', '选择出口', choices.length > 0 ? 'pass' : 'fail', `${choices.length} 条选择边`, 3),
    check('variables', '状态变量', (graph.variables?.length ?? 0) > 0 ? 'pass' : 'warn', `${graph.variables?.length ?? 0} 个变量`, 1),
    check('endings', '可到达结局', endings.length > 0 ? 'pass' : 'fail', `${endings.length} 个结局场景`, 2),
    check('conditions', '条件分支', conditionalEdges > 0 ? 'pass' : 'warn', `${conditionalEdges} 条条件边`, 1),
  ];

  const backgroundScenes = cover(scenes, chapterMedia, (assets) =>
    assets.some((asset) => asset.kind === 'image' && ['background', 'cg'].includes(asset.role ?? '')),
  );
  const standingScenes = cover(scenes, chapterMedia, (assets) =>
    assets.some((asset) => asset.kind === 'image' && asset.role === 'standing'),
  );
  const bgmCount = countRole(media, 'bgm');
  const voiceCount = media.filter((asset) => asset.kind === 'audio' && ['voice', 'voiceover'].includes(asset.role ?? '')).length;
  const galgameChecks: FormatAuditCheck[] = [
    coverageCheck(
      'backgrounds',
      '背景覆盖',
      backgroundScenes,
      scenes.length,
      3,
      '场景有背景',
      targets.galgame.mediaCoverage,
    ),
    coverageCheck(
      'standings',
      '立绘覆盖',
      standingScenes,
      scenes.length,
      2,
      '场景有立绘',
      Math.max(0.4, targets.galgame.mediaCoverage - 0.2),
    ),
    check('bgm', 'BGM', bgmCount > 0 ? 'pass' : 'warn', `${bgmCount} 条 BGM`, 1),
    check('voice', '语音', voiceCount > 0 ? 'pass' : 'warn', `${voiceCount} 条语音`, 2),
    check(
      'body',
      '对白体量',
      totalChars >= targets.galgame.bodyChars ? 'pass' : totalChars > 0 ? 'warn' : 'fail',
      `${totalChars} 字 · 目标 ≥ ${targets.galgame.bodyChars}`,
      2,
    ),
    check('choices', '剧情分支', choices.length > 0 ? 'pass' : 'warn', `${choices.length} 条选择边`, 1),
  ];

  const visualShots = scenes.filter((scene) =>
    assetsOf(scene, chapterMedia).some((asset) => asset.kind === 'video' || (asset.kind === 'image' && ['illustration', 'background', 'cg', 'clip'].includes(asset.role ?? 'illustration'))),
  ).length;
  const subtitleScenes = scenes.filter((scene) => shortText(scene.content) > 0).length;
  const videoChecks: FormatAuditCheck[] = [
    check(
      'shots',
      '分镜数量',
      scenes.length >= targets.video.shots ? 'pass' : scenes.length > 0 ? 'warn' : 'fail',
      `${scenes.length} 个镜头 · 目标 ≥ ${targets.video.shots}`,
      2,
    ),
    coverageCheck(
      'visuals',
      '镜头画面',
      visualShots,
      scenes.length,
      3,
      '镜头有图/片段',
      targets.video.mediaCoverage,
    ),
    coverageCheck('subtitles', '字幕文本', subtitleScenes, scenes.length, 2, '镜头有字幕'),
    check(
      'duration',
      '片长',
      totalChars >= targets.video.bodyChars ? 'pass' : totalChars > 0 ? 'warn' : 'fail',
      `${totalChars} 字旁白 · 目标 ≥ ${targets.video.bodyChars}`,
      2,
    ),
    check('audio', '声音设计', bgmCount + voiceCount > 0 ? 'pass' : 'warn', `${bgmCount} BGM / ${voiceCount} 语音`, 1),
  ];

  const gameMediaScenes = cover(scenes, chapterMedia, (assets) => assets.length > 0);
  const gameChecks: FormatAuditCheck[] = [
    check(
      'scenes',
      '场景规模',
      scenes.length >= targets.game.shots ? 'pass' : scenes.length > 0 ? 'warn' : 'fail',
      `${scenes.length} 个场景 · 目标 ≥ ${targets.game.shots}`,
      2,
    ),
    check('choices', '可玩选择', choices.length > 0 ? 'pass' : 'fail', `${choices.length} 条选择边`, 3),
    check('variables', '状态系统', (graph.variables?.length ?? 0) > 0 ? 'pass' : 'warn', `${graph.variables?.length ?? 0} 个变量`, 1),
    coverageCheck(
      'media',
      '场景资产',
      gameMediaScenes,
      scenes.length,
      2,
      '场景有资产',
      targets.game.mediaCoverage,
    ),
    check('endings', '结局闭环', endings.length > 0 ? 'pass' : 'fail', `${endings.length} 个结局`, 1),
    check('structure', '故事图结构', structured.length === 0 ? 'pass' : 'fail', structured.length === 0 ? '无结构错误' : `${structured.length} 个错误`, 1),
  ];

  return {
    text: scoreOf('text', textChecks, profiles.text.quality, targets.text),
    illustrated: scoreOf('illustrated', illustratedChecks, profiles.illustrated.quality, targets.illustrated),
    interactive: scoreOf('interactive', interactiveChecks, profiles.interactive.quality, targets.interactive),
    galgame: scoreOf('galgame', galgameChecks, profiles.galgame.quality, targets.galgame),
    video: scoreOf('video', videoChecks, profiles.video.quality, targets.video),
    game: scoreOf('game', gameChecks, profiles.game.quality, targets.game),
  };
}
