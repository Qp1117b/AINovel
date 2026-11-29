/**
 * core/format-settings —— 六形态的章级输出规格
 *
 * 每个章节可以给六种形态分别设置画质、精细度、渲染尺寸和形态专属参数：
 *   文本：字号/行高/版心/缩进/字体
 *   富文本：图片比例/裁切/排版/图注
 *   互动：变量面板/条件提示/回退/选项布局
 *   Galgame：字号速度/对话框透明度/BGM/语音/立绘
 *   视频：帧率/单镜时长/字幕字号/硬字幕
 *   游戏：引擎/目标平台/交互类型/美术风格/vertical slice 时长
 */

import type { ChapterFormat } from './story.ts';

export const QUALITY_LEVELS = ['draft', 'standard', 'high', 'ultra'] as const;
export type QualityLevel = (typeof QUALITY_LEVELS)[number];

export const GATE_STATUSES = ['ready', 'partial', 'empty'] as const;
export type FormatGateStatus = (typeof GATE_STATUSES)[number];

export interface FormatGatePolicy {
  /** 发布所需最低综合分，0–100 */
  minScore: number;
  /** 允许发布的状态；空数组会回退为 ready */
  allowedStatuses: FormatGateStatus[];
}

export const DEFAULT_FORMAT_GATE_POLICY: FormatGatePolicy = {
  minScore: 80,
  allowedStatuses: ['ready'],
};

export function defaultFormatGatePolicy(): FormatGatePolicy {
  return {
    minScore: DEFAULT_FORMAT_GATE_POLICY.minScore,
    allowedStatuses: [...DEFAULT_FORMAT_GATE_POLICY.allowedStatuses],
  };
}


export const QUALITY_LABELS: Record<QualityLevel, string> = {
  draft: '草稿',
  standard: '标准',
  high: '高',
  ultra: '极致',
};

export type FormatValue = number | string | boolean;

export interface FormatFieldOption {
  value: string;
  label: string;
}

export interface FormatFieldSpec {
  key: string;
  label: string;
  type: 'range' | 'number' | 'select' | 'toggle';
  default: FormatValue;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: FormatFieldOption[];
  hint?: string;
}

export interface FormatGroupSpec {
  title: string;
  fields: FormatFieldSpec[];
}

export interface FormatProfileSpec {
  id: ChapterFormat;
  name: string;
  summary: string;
  groups: FormatGroupSpec[];
}

export interface FormatProfile {
  quality: QualityLevel;
  /** 0–100，越高越强调细节与一致性成本 */
  detail: number;
  /** 输出画布/渲染宽度 */
  width: number;
  height: number;
  /** 本章该形态的发布门禁 */
  gate: FormatGatePolicy;
  /** 形态专属参数 */
  values: Record<string, FormatValue>;
}

export type FormatProfiles = Record<ChapterFormat, FormatProfile>;

const FONT_OPTIONS: FormatFieldOption[] = [
  { value: 'serif', label: '宋体 / 衬线' },
  { value: 'sans', label: '黑体 / 无衬线' },
  { value: 'kai', label: '楷体' },
];

const FPS_OPTIONS: FormatFieldOption[] = [
  { value: '24', label: '24 fps · 电影' },
  { value: '25', label: '25 fps · PAL' },
  { value: '30', label: '30 fps · 常规' },
  { value: '60', label: '60 fps · 高帧' },
];

const COMMON_DEFAULTS: Record<ChapterFormat, { width: number; height: number; detail: number }> = {
  text: { width: 1600, height: 2400, detail: 60 },
  illustrated: { width: 1920, height: 1080, detail: 80 },
  interactive: { width: 1600, height: 900, detail: 70 },
  galgame: { width: 1920, height: 1080, detail: 85 },
  video: { width: 1920, height: 1080, detail: 85 },
  game: { width: 2560, height: 1440, detail: 90 },
};

export const FORMAT_PROFILE_SPECS: Record<ChapterFormat, FormatProfileSpec> = {
  text: {
    id: 'text',
    name: '文本小说',
    summary: '版心、字体与行距决定阅读密度；导出画布用于 TXT/HTML/PDF。',
    groups: [
      {
        title: '排版',
        fields: [
          { key: 'fontSize', label: '正文字号', type: 'range', default: 15, min: 10, max: 24, step: 1, unit: 'px' },
          { key: 'lineHeight', label: '行高', type: 'range', default: 1.95, min: 1.4, max: 2.4, step: 0.05, unit: '×' },
          { key: 'pageWidth', label: '版心宽度', type: 'range', default: 760, min: 480, max: 960, step: 20, unit: 'px' },
          { key: 'paragraphIndent', label: '首行缩进', type: 'range', default: 2, min: 0, max: 4, step: 1, unit: '字' },
          { key: 'fontFamily', label: '正文字体', type: 'select', default: 'serif', options: FONT_OPTIONS },
          {
            key: 'align',
            label: '对齐',
            type: 'select',
            default: 'justify',
            options: [
              { value: 'justify', label: '两端对齐' },
              { value: 'left', label: '左对齐' },
            ],
          },
          {
            key: 'typoPreset',
            label: '排版预设',
            type: 'select',
            default: 'web',
            options: [
              { value: 'web', label: '网页阅读' },
              { value: 'print', label: '印刷排版' },
              { value: 'epub', label: '电子书' },
            ],
            hint: '预设决定段距、标题级差、图注位置与页边距',
          },
          { key: 'dropCap', label: '首字下沉', type: 'toggle', default: false },
        ],
      },
    ],
  },
  illustrated: {
    id: 'illustrated',
    name: '富文本小说',
    summary: '图片比例、裁切与图文编排决定富文本的阅读节奏。',
    groups: [
      {
        title: '图文编排',
        fields: [
          {
            key: 'imageAspect',
            label: '插图比例',
            type: 'select',
            default: '16 / 9',
            options: [
              { value: '16 / 9', label: '16:9 横图' },
              { value: '4 / 3', label: '4:3' },
              { value: '3 / 2', label: '3:2' },
              { value: '1 / 1', label: '1:1 方图' },
            ],
          },
          {
            key: 'imageFit',
            label: '图片裁切',
            type: 'select',
            default: 'cover',
            options: [
              { value: 'cover', label: '填满裁切' },
              { value: 'contain', label: '完整显示' },
            ],
          },
          {
            key: 'layout',
            label: '图文排版',
            type: 'select',
            default: 'alternate',
            options: [
              { value: 'alternate', label: '左右交错' },
              { value: 'stacked', label: '上图下文' },
            ],
          },
          { key: 'showCaption', label: '显示图注', type: 'toggle', default: true },
          {
            key: 'embedImages',
            label: '导出内嵌插图',
            type: 'toggle',
            default: false,
            hint: '开启后导出 EPUB 会尝试下载图片并打进包里，离线可读；跨域/超时会退回远程引用',
          },
          {
            key: 'figureLayout',
            label: '图版式',
            type: 'select',
            default: 'alternate',
            options: [
              { value: 'alternate', label: '左右交错' },
              { value: 'block', label: '上图下文' },
              { value: 'full', label: '通栏大图' },
            ],
          },
          {
            key: 'typoPreset',
            label: '排版预设',
            type: 'select',
            default: 'web',
            options: [
              { value: 'web', label: '网页阅读' },
              { value: 'print', label: '印刷排版' },
              { value: 'epub', label: '电子书' },
            ],
          },
          { key: 'captionDetail', label: '图注信息', type: 'select', default: 'provider', options: [
            { value: 'none', label: '只要标题' },
            { value: 'provider', label: '标题 + 模型' },
            { value: 'prompt', label: '标题 + 提示词' },
          ] },
        ],
      },
    ],
  },
  interactive: {
    id: 'interactive',
    name: '互动小说',
    summary: '选项布局、变量可见性与回退能力决定可玩性和叙事透明度。',
    groups: [
      {
        title: '可玩性',
        fields: [
          { key: 'showVariables', label: '显示变量面板', type: 'toggle', default: true },
          { key: 'showConditions', label: '显示条件文本', type: 'toggle', default: true },
          { key: 'allowBack', label: '允许回退', type: 'toggle', default: true },
          {
            key: 'choiceLayout',
            label: '选项布局',
            type: 'select',
            default: 'stacked',
            options: [
              { value: 'stacked', label: '纵向列表' },
              { value: 'grid', label: '双列网格' },
            ],
          },
        ],
      },
    ],
  },
  galgame: {
    id: 'galgame',
    name: '多媒体小说（Galgame）',
    summary: '舞台分辨率、文字速度、音量与对话框透明度共同决定演出质感。',
    groups: [
      {
        title: '演出',
        fields: [
          { key: 'textSpeed', label: '打字速度', type: 'range', default: 28, min: 10, max: 80, step: 2, unit: 'ms/字' },
          { key: 'dialogueOpacity', label: '对话框透明度', type: 'range', default: 0.88, min: 0.5, max: 0.98, step: 0.02, unit: '' },
          { key: 'bgmVolume', label: 'BGM 音量', type: 'range', default: 0.65, min: 0, max: 1, step: 0.05, unit: '' },
          { key: 'voiceVolume', label: '语音音量', type: 'range', default: 0.9, min: 0, max: 1, step: 0.05, unit: '' },
          { key: 'showStanding', label: '显示角色立绘', type: 'toggle', default: true },
        ],
      },
    ],
  },
  video: {
    id: 'video',
    name: '视频',
    summary: '帧率、单镜时长、字幕样式和画幅决定分镜预演与最终成片规格。',
    groups: [
      {
        title: '镜头与字幕',
        fields: [
          { key: 'fps', label: '帧率', type: 'select', default: '30', options: FPS_OPTIONS },
          { key: 'secondsPerShot', label: '单镜时长', type: 'range', default: 8, min: 3, max: 20, step: 1, unit: 's' },
          { key: 'subtitleSize', label: '字幕字号', type: 'range', default: 18, min: 10, max: 28, step: 1, unit: 'px' },
          { key: 'subtitleMaxChars', label: '单条字幕上限', type: 'range', default: 36, min: 20, max: 60, step: 2, unit: '字' },
          { key: 'burnSubtitles', label: '烧录字幕', type: 'toggle', default: true },
          { key: 'letterbox', label: '电影黑边', type: 'toggle', default: false },
          {
            key: 'codec',
            label: '编码器',
            type: 'select',
            default: 'auto',
            options: [
              { value: 'auto', label: '跟随画质（超清走 HEVC）' },
              { value: 'h264', label: 'H.264 兼容优先' },
              { value: 'hevc', label: 'HEVC 体积优先' },
            ],
          },
          { key: 'hdr10', label: 'HDR10 输出', type: 'toggle', default: false },
        ],
      },
    ],
  },
  game: {
    id: 'game',
    name: '游戏',
    summary: 'Godot 目标平台、交互类型与 vertical slice 规格；AAA 资产管线长期接 Blender。',
    groups: [
      {
        title: '游戏规格',
        fields: [
          {
            key: 'target',
            label: '目标平台',
            type: 'select',
            default: 'pc',
            options: [
              { value: 'pc', label: 'PC / 主机' },
              { value: 'mobile', label: '移动端' },
              { value: 'web', label: 'Web' },
            ],
          },
          {
            key: 'interaction',
            label: '交互类型',
            type: 'select',
            default: 'explore',
            options: [
              { value: 'dialog', label: '对话驱动' },
              { value: 'explore', label: '叙事探索' },
              { value: 'action', label: '动作叙事' },
            ],
          },
          {
            key: 'artStyle',
            label: '美术风格',
            type: 'select',
            default: 'stylized-realism',
            options: [
              { value: 'stylized-realism', label: '写实二次元' },
              { value: 'anime', label: '动画风' },
              { value: 'cinematic', label: '电影写实' },
            ],
          },
          { key: 'verticalSliceMinutes', label: 'Vertical slice', type: 'range', default: 15, min: 5, max: 60, step: 5, unit: '分钟' },
        ],
      },
    ],
  },
};

function cloneValue(value: FormatValue): FormatValue {
  return typeof value === 'object' ? value : value;
}

function fieldDefault(field: FormatFieldSpec): FormatValue {
  return cloneValue(field.default);
}

export function defaultFormatProfile(format: ChapterFormat): FormatProfile {
  const spec = FORMAT_PROFILE_SPECS[format];
  const common = COMMON_DEFAULTS[format];
  const values: Record<string, FormatValue> = {};
  for (const group of spec.groups) {
    for (const field of group.fields) values[field.key] = fieldDefault(field);
  }
  return {
    quality: 'standard',
    detail: common.detail,
    width: common.width,
    height: common.height,
    gate: defaultFormatGatePolicy(),
    values,
  };
}

export function defaultFormatProfiles(): FormatProfiles {
  return {
    text: defaultFormatProfile('text'),
    illustrated: defaultFormatProfile('illustrated'),
    interactive: defaultFormatProfile('interactive'),
    galgame: defaultFormatProfile('galgame'),
    video: defaultFormatProfile('video'),
    game: defaultFormatProfile('game'),
  };
}

function clampNumber(value: unknown, fallback: number, min: number, max: number, step?: number): number {
  const number = typeof value === 'number' && Number.isFinite(value) ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  const bounded = Math.min(max, Math.max(min, number));
  if (!step) return bounded;
  const stepped = Math.round(bounded / step) * step;
  return Number(stepped.toFixed(4));
}

function normalizeField(field: FormatFieldSpec, raw: unknown): FormatValue {
  if (field.type === 'toggle') return typeof raw === 'boolean' ? raw : field.default;
  if (field.type === 'select') {
    const values = field.options?.map((option) => option.value) ?? [];
    return typeof raw === 'string' && values.includes(raw) ? raw : field.default;
  }
  return clampNumber(raw, Number(field.default), field.min ?? 0, field.max ?? 100, field.step);
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function normalizeFormatGatePolicy(
  value: unknown,
  fallback: FormatGatePolicy = defaultFormatGatePolicy(),
): FormatGatePolicy {
  const source = recordOf(value);
  if (!source) {
    return {
      minScore: fallback.minScore,
      allowedStatuses: [...fallback.allowedStatuses],
    };
  }
  const minScore = clampNumber(source['minScore'], fallback.minScore, 0, 100, 1);
  const rawStatuses = Array.isArray(source['allowedStatuses']) ? source['allowedStatuses'] : fallback.allowedStatuses;
  const statuses = rawStatuses.filter(
    (status): status is FormatGateStatus =>
      typeof status === 'string' && GATE_STATUSES.includes(status as FormatGateStatus),
  );
  return {
    minScore,
    allowedStatuses: statuses.length > 0 ? [...new Set(statuses)] : ['ready'],
  };
}

export function normalizeFormatProfile(format: ChapterFormat, value: unknown): FormatProfile {
  const base = defaultFormatProfile(format);
  const source = recordOf(value);
  if (!source) return base;
  const quality = QUALITY_LEVELS.includes(source['quality'] as QualityLevel)
    ? (source['quality'] as QualityLevel)
    : base.quality;
  const detail = clampNumber(source['detail'], base.detail, 0, 100, 1);
  const width = clampNumber(source['width'], base.width, 320, 7680, 1);
  const height = clampNumber(source['height'], base.height, 240, 4320, 1);
  const rawValues = recordOf(source['values']) ?? {};
  const values: Record<string, FormatValue> = {};
  for (const group of FORMAT_PROFILE_SPECS[format].groups) {
    for (const field of group.fields) values[field.key] = normalizeField(field, rawValues[field.key]);
  }
  return { quality, detail, width, height, gate: normalizeFormatGatePolicy(source['gate'], base.gate), values };
}

export function normalizeFormatProfiles(value: unknown): FormatProfiles {
  const source = recordOf(value);
  return {
    text: normalizeFormatProfile('text', source?.['text']),
    illustrated: normalizeFormatProfile('illustrated', source?.['illustrated']),
    interactive: normalizeFormatProfile('interactive', source?.['interactive']),
    galgame: normalizeFormatProfile('galgame', source?.['galgame']),
    video: normalizeFormatProfile('video', source?.['video']),
    game: normalizeFormatProfile('game', source?.['game']),
  };
}

export function profileNumber(profile: FormatProfile, key: string, fallback: number): number {
  const value = profile.values[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function profileText(profile: FormatProfile, key: string, fallback: string): string {
  const value = profile.values[key];
  return typeof value === 'string' ? value : fallback;
}

export function profileBool(profile: FormatProfile, key: string, fallback: boolean): boolean {
  const value = profile.values[key];
  return typeof value === 'boolean' ? value : fallback;
}

export function describeProfile(profile: FormatProfile): string {
  return `${QUALITY_LABELS[profile.quality]} · 精细 ${profile.detail} · ${profile.width}×${profile.height} · 门禁 ≥${profile.gate.minScore}`;
}

/** 质量档位对“内容是否够格”的最低要求，不是渲染参数。 */
export interface FormatQualityTarget {
  bodyChars: number;
  mediaCoverage: number;
  shots: number;
  detail: number;
  width: number;
  height: number;
}

const BODY_BASE: Record<ChapterFormat, number> = {
  text: 180,
  illustrated: 200,
  interactive: 260,
  galgame: 240,
  video: 280,
  game: 320,
};

const QUALITY_MULTIPLIER: Record<QualityLevel, number> = {
  draft: 0.65,
  standard: 1,
  high: 1.45,
  ultra: 2,
};

const QUALITY_COVERAGE: Record<QualityLevel, number> = {
  draft: 0.5,
  standard: 0.75,
  high: 0.9,
  ultra: 1,
};

const QUALITY_SHOTS: Record<QualityLevel, number> = {
  draft: 2,
  standard: 3,
  high: 4,
  ultra: 6,
};

const QUALITY_GATE_MIN: Record<QualityLevel, number> = {
  draft: 60,
  standard: 80,
  high: 88,
  ultra: 92,
};

const QUALITY_DIMENSIONS: Record<ChapterFormat, Record<QualityLevel, { width: number; height: number }>> = {
  text: {
    draft: { width: 1200, height: 1800 },
    standard: { width: 1600, height: 2400 },
    high: { width: 2000, height: 3000 },
    ultra: { width: 2400, height: 3600 },
  },
  illustrated: {
    draft: { width: 1280, height: 720 },
    standard: { width: 1920, height: 1080 },
    high: { width: 2560, height: 1440 },
    ultra: { width: 3840, height: 2160 },
  },
  interactive: {
    draft: { width: 1280, height: 720 },
    standard: { width: 1600, height: 900 },
    high: { width: 1920, height: 1080 },
    ultra: { width: 2560, height: 1440 },
  },
  galgame: {
    draft: { width: 1280, height: 720 },
    standard: { width: 1920, height: 1080 },
    high: { width: 2560, height: 1440 },
    ultra: { width: 3840, height: 2160 },
  },
  video: {
    draft: { width: 1280, height: 720 },
    standard: { width: 1920, height: 1080 },
    high: { width: 2560, height: 1440 },
    ultra: { width: 3840, height: 2160 },
  },
  game: {
    draft: { width: 1920, height: 1080 },
    standard: { width: 2560, height: 1440 },
    high: { width: 3200, height: 1800 },
    ultra: { width: 3840, height: 2160 },
  },
};

export function formatQualityTarget(format: ChapterFormat, quality: QualityLevel): FormatQualityTarget {
  const dimensions = QUALITY_DIMENSIONS[format][quality];
  const baseDetail = COMMON_DEFAULTS[format].detail;
  return {
    bodyChars: Math.round(BODY_BASE[format] * QUALITY_MULTIPLIER[quality]),
    mediaCoverage: QUALITY_COVERAGE[quality],
    shots: QUALITY_SHOTS[quality],
    detail:
      quality === 'draft'
        ? Math.max(20, baseDetail - 30)
        : quality === 'standard'
          ? baseDetail
          : quality === 'high'
            ? Math.min(100, baseDetail + 8)
            : 100,
    ...dimensions,
  };
}

/**
 * 切换画质档位时同步一整套“初始属性”：精细度、画布尺寸和该形态最关键的
 * 演出参数。用户之后仍可逐项改；这里只负责给出一致起点。
 */
export function applyQualityPreset(
  format: ChapterFormat,
  profile: FormatProfile,
  quality: QualityLevel,
): FormatProfile {
  const target = formatQualityTarget(format, quality);
  const values = { ...profile.values };
  if (format === 'text') {
    values['fontSize'] = quality === 'draft' ? 13 : quality === 'standard' ? 15 : quality === 'high' ? 16 : 18;
    values['lineHeight'] = quality === 'draft' ? 1.8 : quality === 'standard' ? 1.95 : quality === 'high' ? 2.1 : 2.25;
    values['pageWidth'] = quality === 'draft' ? 680 : quality === 'standard' ? 760 : quality === 'high' ? 820 : 880;
  } else if (format === 'illustrated') {
    values['captionDetail'] =
      quality === 'draft' ? 'provider' : quality === 'standard' ? 'provider' : 'prompt';
    values['showCaption'] = true;
  } else if (format === 'interactive') {
    values['showConditions'] = quality !== 'draft';
    values['choiceLayout'] = quality === 'high' || quality === 'ultra' ? 'grid' : 'stacked';
  } else if (format === 'galgame') {
    values['textSpeed'] = quality === 'draft' ? 34 : quality === 'standard' ? 28 : quality === 'high' ? 24 : 20;
    values['dialogueOpacity'] =
      quality === 'draft' ? 0.8 : quality === 'standard' ? 0.88 : quality === 'high' ? 0.92 : 0.95;
    values['showStanding'] = true;
  } else if (format === 'video') {
    values['fps'] = quality === 'draft' ? '24' : quality === 'standard' ? '30' : '60';
    values['secondsPerShot'] =
      quality === 'draft' ? 12 : quality === 'standard' ? 8 : quality === 'high' ? 6 : 5;
    values['subtitleSize'] =
      quality === 'draft' ? 16 : quality === 'standard' ? 18 : quality === 'high' ? 20 : 22;
    values['burnSubtitles'] = quality !== 'draft';
    values['codec'] = 'auto';
    values['hdr10'] = quality === 'ultra';
  } else if (format === 'game') {
    values['verticalSliceMinutes'] =
      quality === 'draft' ? 10 : quality === 'standard' ? 15 : quality === 'high' ? 20 : 30;
  }
  return {
    quality,
    detail: target.detail,
    width: target.width,
    height: target.height,
    gate: {
      minScore: QUALITY_GATE_MIN[quality],
      allowedStatuses: [...profile.gate.allowedStatuses],
    },
    values,
  };
}

