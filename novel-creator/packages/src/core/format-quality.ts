/**
 * core/format-quality —— 六形态内容质量度量
 *
 * 和 format-audit 的分工：
 *   - audit 回答「要素齐不齐」（有没有插图、有没有选择、有没有结局）；
 *   - quality 回答「内容够不够像成品」（节奏、信息密度、覆盖、可达、变量是否真的在用）。
 *
 * 只用确定性规则，不调模型：指标可解释、可复现、可进回归。
 * 每个维度 0–100，按理想区间给分，越界按比例衰减，不做玄学加权。
 */

import type { MediaAsset } from './media.ts';
import {
  defaultFormatProfiles,
  formatQualityTarget,
  profileNumber,
  type FormatProfiles,
  type QualityLevel,
} from './format-settings.ts';
import { analyzeProse } from './prose-quality.ts';
import {
  CHAPTER_FORMATS,
  reachableSceneIds,
  validateStory,
  type ChapterFormat,
  type StoryGraph,
  type StoryScene,
} from './story.ts';

export type QualitySeverity = 'info' | 'warn' | 'error';

export interface QualityFinding {
  code: string;
  severity: QualitySeverity;
  message: string;
  hint?: string;
}

export interface QualityDimension {
  id: string;
  label: string;
  /** 0–100 */
  score: number;
  detail: string;
}

export type QualityGrade = 'A' | 'B' | 'C' | 'D';

export interface FormatQuality {
  format: ChapterFormat;
  name: string;
  quality: QualityLevel;
  score: number;
  grade: QualityGrade;
  dimensions: QualityDimension[];
  findings: QualityFinding[];
}

export const QUALITY_GRADE_LABELS: Record<QualityGrade, string> = {
  A: '可发布',
  B: '可用待打磨',
  C: '骨架初成',
  D: '未成型',
};

function clamp(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/** 越高越好，到 target 满分 */
function upTo(value: number, target: number): number {
  if (target <= 0) return 100;
  return clamp((value / target) * 100);
}

/** 落在 [min,max] 满分，往外线性衰减到 0 */
function ideal(value: number, min: number, max: number, falloff: number): number {
  if (value >= min && value <= max) return 100;
  const distance = value < min ? min - value : value - max;
  return clamp(100 - (distance / Math.max(0.0001, falloff)) * 100);
}

function ratio(part: number, total: number): number {
  return total > 0 ? part / total : 0;
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function textOf(scene: StoryScene): string {
  return scene.content ?? '';
}

function charCount(text: string): number {
  return text.replace(/\s/g, '').length;
}

function assetsOf(scene: StoryScene, chapterMedia: MediaAsset[]): MediaAsset[] {
  return [...(scene.media ?? []), ...chapterMedia];
}

function roleOf(asset: MediaAsset): string {
  return String(asset.role ?? '');
}

function hasImage(scene: StoryScene, chapterMedia: MediaAsset[], roles: string[]): boolean {
  return assetsOf(scene, chapterMedia).some(
    (asset) => asset.kind === 'image' && roles.includes(roleOf(asset)),
  );
}

function hasKind(scene: StoryScene, chapterMedia: MediaAsset[], kind: MediaAsset['kind']): boolean {
  return assetsOf(scene, chapterMedia).some((asset) => asset.kind === kind);
}

function gradeOf(score: number): QualityGrade {
  if (score >= 85) return 'A';
  if (score >= 70) return 'B';
  if (score >= 55) return 'C';
  return 'D';
}

function average(dimensions: QualityDimension[]): number {
  if (dimensions.length === 0) return 0;
  return clamp(dimensions.reduce((sum, item) => sum + item.score, 0) / dimensions.length);
}

function finding(
  code: string,
  severity: QualitySeverity,
  message: string,
  hint?: string,
): QualityFinding {
  return hint ? { code, severity, message, hint } : { code, severity, message };
}

/** 声明了但从未在条件/效果里出现的变量 */
function unusedVariables(graph: StoryGraph): string[] {
  const declared = (graph.variables ?? []).map((variable) => variable.id);
  if (declared.length === 0) return [];
  const used = new Set<string>();
  for (const edge of graph.edges) {
    for (const effect of edge.effects ?? []) used.add(effect.variable);
    const condition = edge.condition ?? '';
    for (const id of declared) {
      if (new RegExp(`(^|[^\\w])${id}([^\\w]|$)`).test(condition)) used.add(id);
    }
  }
  return declared.filter((id) => !used.has(id));
}

function unreachableScenes(graph: StoryGraph): StoryScene[] {
  if (graph.scenes.length === 0) return [];
  const reachable = reachableSceneIds(graph);
  return graph.scenes.filter((scene) => !reachable.has(scene.id));
}

function endingScenes(graph: StoryGraph): StoryScene[] {
  return graph.scenes.filter((scene) => !graph.edges.some((edge) => edge.from === scene.id));
}

function maxChoicesPerScene(graph: StoryGraph): number {
  const counts = new Map<string, number>();
  for (const edge of graph.edges) {
    if (edge.kind !== 'choice') continue;
    counts.set(edge.from, (counts.get(edge.from) ?? 0) + 1);
  }
  return counts.size === 0 ? 0 : Math.max(...counts.values());
}

export function analyzeFormatQuality(
  graph: StoryGraph,
  chapterMedia: MediaAsset[] = [],
  profiles: FormatProfiles = defaultFormatProfiles(),
): Record<ChapterFormat, FormatQuality> {
  const scenes = graph.scenes;
  const sceneCount = scenes.length;
  const media = [...chapterMedia, ...scenes.flatMap((scene) => scene.media ?? [])];
  const totalChars = scenes.reduce((sum, scene) => sum + charCount(textOf(scene)), 0);
  const prose = analyzeProse(scenes.map(textOf).join('\n'));
  const choices = graph.edges.filter((edge) => edge.kind === 'choice');
  const endings = endingScenes(graph);
  const reachable = reachableSceneIds(graph);
  const unreachable = unreachableScenes(graph);
  const structureErrors = validateStory(graph).filter((issue) => issue.severity === 'error').length;
  const unused = unusedVariables(graph);
  const declaredVariables = graph.variables?.length ?? 0;
  const choiceOverload = maxChoicesPerScene(graph);
  const secondsPerShot = profileNumber(profiles.video, 'secondsPerShot', 8);
  const subtitleMaxChars = profileNumber(profiles.video, 'subtitleMaxChars', 36);
  const durationSeconds = Math.max(1, sceneCount * secondsPerShot);
  const charsPerSecond = totalChars / durationSeconds;

  const make = (format: ChapterFormat, dimensions: QualityDimension[], findings: QualityFinding[]): FormatQuality => {
    const spec = CHAPTER_FORMATS.find((item) => item.id === format);
    const score = average(dimensions);
    return {
      format,
      name: spec?.short ?? format,
      quality: profiles[format].quality,
      score,
      grade: gradeOf(score),
      dimensions,
      findings,
    };
  };

  const textTarget = formatQualityTarget('text', profiles.text.quality);
  const textDimensions: QualityDimension[] = [
    { id: 'volume', label: '篇幅', score: upTo(totalChars, textTarget.bodyChars), detail: `${totalChars} / ${textTarget.bodyChars} 字` },
    {
      id: 'rhythm',
      label: '节奏',
      score: ideal(prose.avgSentenceChars, 16, 42, 26),
      detail: `${prose.avgSentenceChars} 字/句 · 超长句 ${percent(prose.longSentenceRatio)}`,
    },
    {
      id: 'dialogue',
      label: '对白比',
      score: ideal(prose.dialogueRatio, 0.12, 0.45, 0.25),
      detail: percent(prose.dialogueRatio),
    },
    {
      id: 'variation',
      label: '句子活性',
      score: clamp(100 - prose.duplicateSentenceRatio * 320),
      detail: `重复 ${percent(prose.duplicateSentenceRatio)}`,
    },
  ];
  const textFindings: QualityFinding[] = [];
  if (totalChars === 0) textFindings.push(finding('text.empty', 'error', '整章没有正文'));
  if (prose.avgSentenceChars > 55) textFindings.push(finding('text.long-sentence', 'warn', '平均句长偏长，读起来会喘不过气', '把 45 字以上的句子拆成两句'));
  if (prose.dialogueRatio === 0 && totalChars > 200) textFindings.push(finding('text.no-dialogue', 'info', '通篇没有对白', '至少给一个场景加入人物对话，读者才有“在场感”'));
  if (prose.duplicateSentenceRatio > 0.1) textFindings.push(finding('text.repeat', 'warn', '存在成句重复', '检查是否是模板化句式复用'));

  const illustratedTarget = formatQualityTarget('illustrated', profiles.illustrated.quality);
  const illustratedScenes = scenes.filter((scene) => hasImage(scene, chapterMedia, ['illustration', 'cg'])).length;
  const layoutScenes = scenes.filter((scene) => Boolean(scene.layout)).length;
  const captionedScenes = scenes.filter((scene) =>
    assetsOf(scene, chapterMedia).some((asset) => asset.kind === 'image' && Boolean(asset.prompt || asset.metadata?.['alt'])),
  ).length;
  const illustratedDimensions: QualityDimension[] = [
    { id: 'figures', label: '插图覆盖', score: upTo(ratio(illustratedScenes, sceneCount), illustratedTarget.mediaCoverage), detail: `${illustratedScenes}/${sceneCount} 场景有图` },
    { id: 'layout', label: '版式提示', score: upTo(ratio(layoutScenes, sceneCount), 0.8), detail: `${layoutScenes}/${sceneCount} 场景指定版式` },
    { id: 'caption', label: '图注线索', score: upTo(ratio(captionedScenes, sceneCount), 0.6), detail: `${captionedScenes}/${sceneCount} 张图有提示词/替代文本` },
    {
      id: 'rhythm',
      label: '文字节奏',
      score: clamp((ideal(prose.avgSentenceChars, 16, 42, 26) + clamp(100 - prose.duplicateSentenceRatio * 320)) / 2),
      detail: `${prose.avgSentenceChars} 字/句 · 重复 ${percent(prose.duplicateSentenceRatio)}`,
    },
  ];
  const illustratedFindings: QualityFinding[] = [];
  if (illustratedScenes === 0) illustratedFindings.push(finding('illustrated.no-figure', 'error', '没有任何插图', '至少给开场与高潮各配一张图'));
  if (layoutScenes === 0) illustratedFindings.push(finding('illustrated.no-layout', 'info', '没有指定版式，渲染只能走默认单栏', '给关键场景标 image-top / image-full / split'));
  if (captionedScenes === 0 && illustratedScenes > 0) illustratedFindings.push(finding('illustrated.no-caption', 'warn', '插图没有提示词或替代文本', '补 prompt 才能重绘，也才有无障碍文本'));

  const density = ratio(choices.length, sceneCount);
  const interactiveDimensions: QualityDimension[] = [
    { id: 'structure', label: '结构健康', score: clamp(100 - structureErrors * 25), detail: structureErrors === 0 ? '无断边/重复' : `${structureErrors} 个结构错误` },
    { id: 'density', label: '分支密度', score: ideal(density, 0.3, 1.2, 0.5), detail: `${choices.length} 选择 / ${sceneCount} 场景` },
    { id: 'reachability', label: '可达性', score: upTo(ratio(reachable.size, sceneCount), 1), detail: `${reachable.size}/${sceneCount} 场景可达` },
    {
      id: 'variables',
      label: '变量参与',
      score: declaredVariables === 0 ? 55 : clamp(100 - ratio(unused.length, declaredVariables) * 100),
      detail: declaredVariables === 0 ? '未声明变量' : `${declaredVariables - unused.length}/${declaredVariables} 个变量被使用`,
    },
    { id: 'endings', label: '结局铺开', score: upTo(endings.length, 2), detail: `${endings.length} 个结局场景` },
  ];
  const interactiveFindings: QualityFinding[] = [];
  if (choices.length === 0) interactiveFindings.push(finding('interactive.no-choice', 'error', '没有任何选择边，互动不成立'));
  if (unreachable.length > 0) interactiveFindings.push(finding('interactive.unreachable', 'error', `${unreachable.length} 个场景从入口走不到`, unreachable.slice(0, 3).map((scene) => scene.title || scene.id).join('、')));
  if (choiceOverload > 5) interactiveFindings.push(finding('interactive.overload', 'warn', `单个场景最多 ${choiceOverload} 个选项`, '超过 5 个会让读者选择疲劳，考虑分组或条件解锁'));
  if (unused.length > 0) interactiveFindings.push(finding('interactive.unused-vars', 'info', `${unused.length} 个变量声明后没被使用`, unused.join('、')));

  const galgameTarget = formatQualityTarget('galgame', profiles.galgame.quality);
  const backgroundScenes = scenes.filter((scene) => hasImage(scene, chapterMedia, ['background', 'illustration'])).length;
  const standingScenes = scenes.filter((scene) => hasImage(scene, chapterMedia, ['standing'])).length;
  const voiceCount = media.filter((asset) => asset.kind === 'audio' && ['voice', 'voiceover'].includes(roleOf(asset))).length;
  const cgCount = media.filter((asset) => asset.kind === 'image' && ['cg', 'special'].includes(roleOf(asset))).length;
  const galgameDimensions: QualityDimension[] = [
    { id: 'dialogue', label: '对白密度', score: ideal(prose.dialogueRatio, 0.3, 0.75, 0.35), detail: percent(prose.dialogueRatio) },
    { id: 'line', label: '单句长度', score: ideal(prose.avgSentenceChars, 8, 26, 18), detail: `${prose.avgSentenceChars} 字/句` },
    { id: 'background', label: '背景覆盖', score: upTo(ratio(backgroundScenes, sceneCount), galgameTarget.mediaCoverage), detail: `${backgroundScenes}/${sceneCount}` },
    { id: 'standing', label: '立绘覆盖', score: upTo(ratio(standingScenes, sceneCount), 0.5), detail: `${standingScenes}/${sceneCount}` },
    { id: 'voice', label: '语音覆盖', score: upTo(ratio(voiceCount, Math.max(1, Math.ceil(sceneCount * 0.5))), 1), detail: `${voiceCount} 条语音` },
    { id: 'cg', label: 'CG 节点', score: upTo(cgCount, 1), detail: `${cgCount} 张 CG` },
  ];
  const galgameFindings: QualityFinding[] = [];
  if (prose.dialogueRatio < 0.2) galgameFindings.push(finding('galgame.low-dialogue', 'warn', `对白只占 ${percent(prose.dialogueRatio)}`, 'Galgame 以对白推进，旁白应让位'));
  if (backgroundScenes === 0) galgameFindings.push(finding('galgame.no-bg', 'error', '没有背景图，舞台是空的'));
  if (voiceCount === 0) galgameFindings.push(finding('galgame.no-voice', 'info', '没有语音', '可以先只给主线场景配音'));
  if (cgCount === 0) galgameFindings.push(finding('galgame.no-cg', 'info', '没有 CG 节点', '关键剧情点配一张 CG 才有记忆点'));

  const videoTarget = formatQualityTarget('video', profiles.video.quality);
  const visualScenes = scenes.filter((scene) => hasImage(scene, chapterMedia, ['illustration', 'background', 'cg', 'clip']) || hasKind(scene, chapterMedia, 'video')).length;
  const audioScenes = scenes.filter((scene) => hasKind(scene, chapterMedia, 'audio')).length;
  const longShots = scenes.filter((scene) => charCount(textOf(scene)) > secondsPerShot * 9).length;
  const videoDimensions: QualityDimension[] = [
    { id: 'shots', label: '镜头量', score: upTo(sceneCount, videoTarget.shots), detail: `${sceneCount} 镜 · 目标 ${videoTarget.shots}` },
    { id: 'visuals', label: '画面覆盖', score: upTo(ratio(visualScenes, sceneCount), videoTarget.mediaCoverage), detail: `${visualScenes}/${sceneCount}` },
    { id: 'pace', label: '字幕语速', score: ideal(charsPerSecond, 3, 8, 5), detail: `${charsPerSecond.toFixed(1)} 字/秒` },
    { id: 'density', label: '单镜负载', score: upTo(ratio(longShots, Math.max(1, sceneCount)) === 0 ? 1 : 1 - ratio(longShots, sceneCount), 1), detail: `${longShots} 镜超 ${secondsPerShot * 9} 字` },
    { id: 'audio', label: '声音覆盖', score: upTo(ratio(audioScenes, sceneCount), 0.6), detail: `${audioScenes}/${sceneCount} 镜有声` },
  ];
  const videoFindings: QualityFinding[] = [];
  if (sceneCount < videoTarget.shots) videoFindings.push(finding('video.few-shots', 'warn', `只有 ${sceneCount} 镜，短于目标 ${videoTarget.shots}`, '按每 8 秒一个镜头拆'));
  if (charsPerSecond > 10) videoFindings.push(finding('video.fast', 'error', `语速 ${charsPerSecond.toFixed(1)} 字/秒，字幕读不完`));
  if (longShots > 0) videoFindings.push(finding('video.overload', 'warn', `${longShots} 个镜头台词超过 ${secondsPerShot * 9} 字`, '拆镜或缩短旁白'));
  if (subtitleMaxChars > 0 && charsPerSecond * secondsPerShot > subtitleMaxChars * 1.2) videoFindings.push(finding('video.subtitle-overflow', 'info', '单镜台词可能超过一条字幕上限', `当前上限 ${subtitleMaxChars} 字，考虑加 cue`));

  const gameTarget = formatQualityTarget('game', profiles.game.quality);
  const densityPerScene = totalChars / Math.max(1, sceneCount);
  const gameDimensions: QualityDimension[] = [
    { id: 'scenes', label: '场景规模', score: upTo(sceneCount, gameTarget.shots), detail: `${sceneCount} 场景 · 目标 ${gameTarget.shots}` },
    { id: 'density', label: '内容密度', score: ideal(densityPerScene, 60, 400, 120), detail: `${Math.round(densityPerScene)} 字/场景` },
    { id: 'choices', label: '可玩性', score: ideal(density, 0.3, 1.2, 0.5), detail: `${choices.length} 选择` },
    {
      id: 'variables',
      label: '状态系统',
      score: declaredVariables === 0 ? 50 : clamp(100 - ratio(unused.length, declaredVariables) * 100),
      detail: declaredVariables === 0 ? '未声明变量' : `${declaredVariables - unused.length}/${declaredVariables} 被使用`,
    },
    { id: 'reachability', label: '可达性', score: upTo(ratio(reachable.size, sceneCount), 1), detail: `${reachable.size}/${sceneCount}` },
    { id: 'endings', label: '结局闭环', score: upTo(endings.length, 2), detail: `${endings.length} 个结局` },
  ];
  const gameFindings: QualityFinding[] = [];
  if (choices.length === 0) gameFindings.push(finding('game.no-choice', 'error', '没有选择，游戏不成立'));
  if (unreachable.length > 0) gameFindings.push(finding('game.unreachable', 'error', `${unreachable.length} 个场景不可达`));
  if (declaredVariables > 0 && unused.length > 0) gameFindings.push(finding('game.unused-vars', 'warn', `${unused.length} 个变量未参与判定`, unused.join('、')));
  if (densityPerScene < 40 && sceneCount > 0) gameFindings.push(finding('game.thin', 'warn', '单个场景内容过薄', '低于 40 字的场景通常撑不起一次交互'));

  return {
    text: make('text', textDimensions, textFindings),
    illustrated: make('illustrated', illustratedDimensions, illustratedFindings),
    interactive: make('interactive', interactiveDimensions, interactiveFindings),
    galgame: make('galgame', galgameDimensions, galgameFindings),
    video: make('video', videoDimensions, videoFindings),
    game: make('game', gameDimensions, gameFindings),
  };
}

export function qualitySummary(report: FormatQuality): string {
  const top = report.findings.find((item) => item.severity === 'error') ?? report.findings[0];
  return `${report.score} 分 · ${report.grade}${top ? ` · ${top.message}` : ' · 无突出问题'}`;
}
