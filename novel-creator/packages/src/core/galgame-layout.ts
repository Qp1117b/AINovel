/**
 * core/galgame-layout —— Galgame 舞台布局契约
 *
 * 舞台尺寸、文本体量、选项数量共同决定对话框高度、字号、行高与选项轨道。
 * 预览把结果写成 CSS 变量，CSS 只负责消费；导出继续读同一份 FormatProfile。
 */

import type { FormatProfile } from './format-settings.ts';

export interface GalgameLayoutInput {
  chars: number;
  lines: number;
  choices: number;
  figures: number;
}

export type GalgameDensity = 'airy' | 'standard' | 'dense';

export interface GalgameLayoutPlan {
  density: GalgameDensity;
  fontPx: number;
  lineHeight: number;
  dialogueMaxHeightPct: number;
  dialogueInsetPx: number;
  dialoguePaddingPx: number;
  choiceMinPx: number;
  gapPx: number;
  figureMaxHeightPct: number;
  cssVars: Record<string, string>;
}

const FONT_BY_QUALITY: Record<string, number> = {
  draft: 11.5,
  standard: 12.5,
  high: 13.5,
  ultra: 14.5,
};

const LINE_HEIGHT_BY_QUALITY: Record<string, number> = {
  draft: 1.6,
  standard: 1.72,
  high: 1.8,
  ultra: 1.9,
};

/** 内容越密，对话框越高、字号略收；选项越多，单列越窄，但始终由 flex 填满整行 */
export function buildGalgameLayout(profile: FormatProfile, input: GalgameLayoutInput): GalgameLayoutPlan {
  const chars = Math.max(0, input.chars);
  const lines = Math.max(0, input.lines);
  const choices = Math.max(0, input.choices);
  const figures = Math.max(0, input.figures);

  const density: GalgameDensity = lines > 10 || chars > 480 ? 'dense' : lines > 4 || chars > 180 ? 'standard' : 'airy';
  let fontPx = FONT_BY_QUALITY[profile.quality] ?? FONT_BY_QUALITY.standard!;
  if (density === 'dense') fontPx = Math.max(11, fontPx - 1);
  if (figures >= 2) fontPx = Math.max(11, fontPx - 0.5);

  const lineHeight = (LINE_HEIGHT_BY_QUALITY[profile.quality] ?? LINE_HEIGHT_BY_QUALITY.standard!) - (density === 'dense' ? 0.06 : 0);
  const dialogueMaxHeightPct =
    lines <= 3 ? 42 : lines <= 6 ? 50 : lines <= 10 ? 58 : lines <= 16 ? 64 : 70;
  const dialogueInsetPx = density === 'dense' ? 16 : 22;
  const dialoguePaddingPx = density === 'dense' ? 12 : 14;
  const choiceMinPx = choices <= 1 ? 999 : choices <= 2 ? 240 : choices <= 4 ? 170 : 132;
  const gapPx = choices > 4 ? 5 : 7;
  const figureMaxHeightPct = density === 'dense' ? 36 : 42;

  return {
    density,
    fontPx: Number(fontPx.toFixed(1)),
    lineHeight: Number(lineHeight.toFixed(2)),
    dialogueMaxHeightPct,
    dialogueInsetPx,
    dialoguePaddingPx,
    choiceMinPx,
    gapPx,
    figureMaxHeightPct,
    cssVars: {
      '--gal-inset': `${dialogueInsetPx}px`,
      '--gal-pad': `${dialoguePaddingPx}px`,
      '--gal-font-size': `${fontPx}px`,
      '--gal-line-height': `${lineHeight}`,
      '--gal-dialogue-max': `${dialogueMaxHeightPct}%`,
      '--gal-choice-min': `${choiceMinPx}px`,
      '--gal-gap': `${gapPx}px`,
      '--gal-figure-max': `${figureMaxHeightPct}%`,
    },
  };
}
