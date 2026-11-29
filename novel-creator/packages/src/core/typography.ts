/**
 * core/typography —— 富文本/文本形态的排版规格
 *
 * 主流水线用同一份正文，排版是它的“渲染层”：字号、行距、缩进、版心、
 * 首字下沉、图版式、图注位置。产物可以是网页 CSS，也可以是印刷页参数，
 * 还可以被 EPUB 构建器直接复用。
 *
 * 这里只做确定性的规格推导与 CSS 生成，不读 DOM、不依赖浏览器。
 */

import { profileBool, profileNumber, profileText, type FormatProfile } from './format-settings.ts';

export const TYPOGRAPHY_SCHEMA = 'novel-creator/typography@1';

export const TYPOGRAPHY_PRESETS = ['web', 'print', 'epub'] as const;
export type TypographyPreset = (typeof TYPOGRAPHY_PRESETS)[number];

export const TYPOGRAPHY_PRESET_LABELS: Record<TypographyPreset, string> = {
  web: '网页阅读',
  print: '印刷排版',
  epub: '电子书',
};

export const TYPOGRAPHY_FONT_STACKS: Record<string, string> = {
  serif: "'Noto Serif SC', 'Songti SC', 'Source Han Serif SC', Georgia, serif",
  sans: "'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', system-ui, sans-serif",
  kai: "'Kaiti SC', 'STKaiti', 'KaiTi', 'Noto Serif SC', serif",
};

export const TYPOGRAPHY_FONT_LABELS: Record<string, string> = {
  serif: '宋体',
  sans: '黑体',
  kai: '楷体',
};

export type TypographyFigureLayout = 'block' | 'alternate' | 'full';
export type TypographyCaptionStyle = 'none' | 'below' | 'overlay';

export interface TypographySpec {
  schema: typeof TYPOGRAPHY_SCHEMA;
  preset: TypographyPreset;
  fontFamily: string;
  fontStack: string;
  fontSizePx: number;
  lineHeight: number;
  indentChars: number;
  paragraphGapEm: number;
  align: 'justify' | 'left';
  /** 版心宽度（CSS px）；EPUB 里只作为最大宽度参考 */
  measurePx: number;
  /** 预设允许的单行字数上限；print/epub 会把版心压到该上限内 */
  maxCharsPerLine: number;
  /** 按全角字宽估算的单行字数，用于判断“一行太长” */
  charsPerLine: number;
  headingScale: number;
  dropCap: boolean;
  figureLayout: TypographyFigureLayout;
  captionStyle: TypographyCaptionStyle;
  /** 印刷页边距（mm），只影响 @page */
  pageMarginMm: number;
}

interface PresetDefaults {
  paragraphGapEm: number;
  headingScale: number;
  pageMarginMm: number;
  captionStyle: TypographyCaptionStyle;
  figureLayout: TypographyFigureLayout;
  maxCharsPerLine: number;
}

const PRESET_DEFAULTS: Record<TypographyPreset, PresetDefaults> = {
  web: { paragraphGapEm: 0.35, headingScale: 2, pageMarginMm: 0, captionStyle: 'overlay', figureLayout: 'alternate', maxCharsPerLine: 46 },
  print: { paragraphGapEm: 0, headingScale: 1.7, pageMarginMm: 18, captionStyle: 'below', figureLayout: 'block', maxCharsPerLine: 40 },
  epub: { paragraphGapEm: 0.2, headingScale: 1.6, pageMarginMm: 0, captionStyle: 'below', figureLayout: 'block', maxCharsPerLine: 38 },
};

function presetOf(value: string): TypographyPreset {
  return (TYPOGRAPHY_PRESETS as readonly string[]).includes(value) ? (value as TypographyPreset) : 'web';
}

/**
 * 从章节形态规格推导排版。形态规格里的字号/行高/版心/缩进/字体/对齐是主输入，
 * preset 只决定“这类媒介的默认味道”（段距、标题级差、图注位置、页边距）。
 */
export function resolveTypography(profile: FormatProfile, presetOverride?: string): TypographySpec {
  const preset = presetOf(presetOverride ?? profileText(profile, 'typoPreset', 'web'));
  const defaults = PRESET_DEFAULTS[preset];
  const rawFont = profileText(profile, 'fontFamily', 'serif');
  const fontFamily = TYPOGRAPHY_FONT_STACKS[rawFont] ? rawFont : 'serif';
  const fontSizePx = profileNumber(profile, 'fontSize', 15);
  const requestedMeasure = profileNumber(profile, 'pageWidth', preset === 'print' ? 660 : 760);
  // 印刷与电子书有“单行字数上限”：版心再宽也会被压到上限，避免长行丢行。
  const cappedMeasure =
    preset === 'web' ? requestedMeasure : Math.min(requestedMeasure, Math.round(fontSizePx * defaults.maxCharsPerLine));
  const measurePx = cappedMeasure;
  const indentChars = profileNumber(profile, 'paragraphIndent', 2);
  const rawFigure = profileText(profile, 'figureLayout', '');
  const legacyLayout = profileText(profile, 'layout', '');
  const figureLayout: TypographyFigureLayout =
    rawFigure === 'full'
      ? 'full'
      : rawFigure === 'block'
        ? 'block'
        : rawFigure === 'alternate'
          ? legacyLayout === 'stacked'
            ? 'block'
            : 'alternate'
          : legacyLayout === 'stacked'
            ? 'block'
            : defaults.figureLayout;
  const captionDetail = profileText(profile, 'captionDetail', 'provider');
  const captionStyle: TypographyCaptionStyle =
    captionDetail === 'none' ? 'none' : preset === 'web' ? 'overlay' : 'below';
  return {
    schema: TYPOGRAPHY_SCHEMA,
    preset,
    fontFamily,
    fontStack: TYPOGRAPHY_FONT_STACKS[fontFamily]!,
    fontSizePx,
    lineHeight: profileNumber(profile, 'lineHeight', 1.95),
    indentChars,
    paragraphGapEm: defaults.paragraphGapEm,
    align: profileText(profile, 'align', 'justify') === 'left' ? 'left' : 'justify',
    measurePx,
    maxCharsPerLine: defaults.maxCharsPerLine,
    charsPerLine: Math.round(measurePx / Math.max(1, fontSizePx)),
    headingScale: defaults.headingScale,
    dropCap: profileBool(profile, 'dropCap', false),
    figureLayout,
    captionStyle,
    pageMarginMm: defaults.pageMarginMm,
  };
}

export interface TypographyFinding {
  code: string;
  level: 'warn' | 'info';
  message: string;
}

/** 排版自查：不评判文笔，只挑“读起来会累”的硬参数。 */
export function typographyFindings(spec: TypographySpec): TypographyFinding[] {
  const findings: TypographyFinding[] = [];
  if (spec.lineHeight < 1.5) {
    findings.push({ code: 'typo.tight-leading', level: 'warn', message: `行高 ${spec.lineHeight}× 偏紧，中文长段落建议 ≥1.7×` });
  }
  if (spec.lineHeight > 2.35) {
    findings.push({ code: 'typo.loose-leading', level: 'info', message: `行高 ${spec.lineHeight}× 偏松，行间会散` });
  }
  if (spec.fontSizePx < 13) {
    findings.push({ code: 'typo.small-type', level: 'warn', message: `正文字号 ${spec.fontSizePx}px 偏小，移动端与印刷都吃力` });
  }
  if (spec.charsPerLine > 52) {
    findings.push({ code: 'typo.wide-measure', level: 'warn', message: `单行约 ${spec.charsPerLine} 字，超过 52 字会难以换行定位` });
  } else if (spec.charsPerLine > 46) {
    findings.push({ code: 'typo.wide-measure', level: 'info', message: `单行约 ${spec.charsPerLine} 字，略宽于 45 字，长读稍累` });
  }
  if (spec.charsPerLine < 18) {
    findings.push({ code: 'typo.narrow-measure', level: 'info', message: `单行约 ${spec.charsPerLine} 字，断行过碎` });
  }
  if (spec.align === 'justify' && spec.indentChars === 0) {
    findings.push({ code: 'typo.no-indent', level: 'info', message: '两端对齐但没有首行缩进，段与段会粘在一起' });
  }
  return findings;
}

export function typographyScore(spec: TypographySpec): number {
  const warnings = typographyFindings(spec).filter((item) => item.level === 'warn').length;
  return Math.max(0, 100 - warnings * 18);
}

function figureCss(spec: TypographySpec): string {
  const base = `
figure{margin:0 0 1.1em}
figure img{display:block;width:100%;height:auto}
.figure{break-inside:avoid}
figcaption{margin-top:6px;color:#6b6256;font-size:calc(var(--typo-size) * .72);line-height:1.5;text-align:left;text-indent:0}`;
  if (spec.figureLayout === 'full') {
    return `${base}
.scene{display:block}
.scene .figure{margin:0 calc(50% - 50vw) 1.4em;width:100vw;max-width:100vw}`;
  }
  if (spec.figureLayout === 'alternate') {
    return `${base}
.scene{display:grid;grid-template-columns:minmax(0,1.08fr) minmax(0,1fr);gap:2em;align-items:center}
.scene.alt{grid-template-columns:minmax(0,1fr) minmax(0,1.08fr)}
.scene.alt .figure{order:2}
.scene.stacked{grid-template-columns:minmax(0,1fr)}
.scene.stacked .figure{order:0}
@media(max-width:820px){.scene,.scene.alt{grid-template-columns:minmax(0,1fr)}.scene.alt .figure{order:0}}`;
  }
  return `${base}
.scene.stacked{display:block}`;
}

/**
 * 生成阅读样式。变量前缀统一为 --typo-*，方便宿主页面主题覆写，
 * 也方便 EPUB 的 style.css 与网页版共用一套观感。
 */
export function typographyCss(spec: TypographySpec): string {
  const dropCap = spec.dropCap
    ? `
.scene > p:first-of-type::first-letter{float:left;margin:.04em .1em 0 0;font-size:3.2em;line-height:.9;font-weight:600}`
    : '';
  const caption = spec.captionStyle === 'overlay'
    ? `
.figure{position:relative;overflow:hidden;border-radius:10px}
.figure figcaption{position:absolute;left:0;right:0;bottom:0;margin:0;padding:26px 14px 10px;background:linear-gradient(transparent,rgba(20,15,10,.78));color:#f0e7d6}`
    : '';
  const print = spec.preset === 'print'
    ? `
@media print{html,body{background:#fff}.page{width:auto;margin:0;padding:0;border:0;box-shadow:none}@page{size:160mm 240mm;margin:${spec.pageMarginMm}mm 14mm}}`
    : '';
  return `:root{--typo-font:${spec.fontStack};--typo-size:${spec.fontSizePx}px;--typo-leading:${spec.lineHeight};--typo-indent:${spec.indentChars}em;--typo-gap:${spec.paragraphGapEm}em;--typo-measure:${spec.measurePx}px;--typo-heading:${spec.headingScale};--typo-align:${spec.align}}
.page{max-width:var(--typo-measure)}
p{margin:0 0 var(--typo-gap);font-size:var(--typo-size);line-height:var(--typo-leading);text-indent:var(--typo-indent);text-align:var(--typo-align);overflow-wrap:break-word;orphans:2;widows:2}
h1{font-size:calc(var(--typo-size) * var(--typo-heading));line-height:1.25}
h2{font-size:calc(var(--typo-size) * 1.16);line-height:1.35}
${figureCss(spec)}${caption}${dropCap}${print}`;
}

export function describeTypography(spec: TypographySpec): string {
  const font = TYPOGRAPHY_FONT_LABELS[spec.fontFamily] ?? spec.fontFamily;
  const caption = spec.captionStyle === 'none' ? '无图注' : spec.captionStyle === 'overlay' ? '图注压图' : '图注在图下';
  const cap = spec.preset === 'web' ? '' : `（上限 ${spec.maxCharsPerLine} 字）`;
  return `${TYPOGRAPHY_PRESET_LABELS[spec.preset]} · ${font} ${spec.fontSizePx}px / 行高 ${spec.lineHeight} / 版心 ${spec.measurePx}px${cap}（约 ${spec.charsPerLine} 字）· 缩进 ${spec.indentChars} 字 · ${caption}${spec.dropCap ? ' · 首字下沉' : ''}`;
}

