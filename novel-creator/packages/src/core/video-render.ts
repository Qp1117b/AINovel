/**
 * core/video-render —— 从画幅、帧率与画质推导可交付的渲染规格
 *
 * 分镜表回答“拍什么”，这里回答“按什么参数压成片”：编码器、档次/级别、
 * 码率、色彩标记、音频与关键帧间隔。参考 H.264/HEVC 级别表与主流平台
 * 的上传码率上限，保证导出的 render.json 能直接喂给剪映/FFmpeg/达芬奇。
 */

import type { QualityLevel } from './format-settings.ts';

export const VIDEO_RENDER_SCHEMA = 'novel-creator/video-render@1';

export type VideoCodec = 'h264' | 'hevc';
export type VideoCodecChoice = 'auto' | VideoCodec;

/** 每秒每像素的目标码率系数（bits per pixel per frame），按画质档递增 */
const BITS_PER_PIXEL: Record<QualityLevel, number> = {
  draft: 0.045,
  standard: 0.075,
  high: 0.11,
  ultra: 0.15,
};

/** HEVC 同画质约省 35–40% 码率 */
const HEVC_EFFICIENCY = 0.62;

/** 主流平台 30fps 上传建议上限（Mbps），高帧率按比例放宽 */
const BITRATE_CEILING_MBPS: Array<{ minHeight: number; mbps: number }> = [
  { minHeight: 2160, mbps: 45 },
  { minHeight: 1440, mbps: 20 },
  { minHeight: 1080, mbps: 8 },
  { minHeight: 720, mbps: 4 },
  { minHeight: 0, mbps: 2.5 },
];

const AUDIO_BITRATE: Record<QualityLevel, number> = {
  draft: 128000,
  standard: 192000,
  high: 224000,
  ultra: 256000,
};

export interface VideoRenderInput {
  width: number;
  height: number;
  fps: number;
  quality: QualityLevel;
  codec?: VideoCodecChoice;
  hdr?: boolean;
  /** 成片总时长，用于估算体积；缺省不估算 */
  durationSeconds?: number;
  /** 电影黑边：按 2.39:1 做上下遮幅 */
  letterbox?: boolean;
  burnSubtitles?: boolean;
  subtitleSize?: number;
}

export interface VideoRenderSpec {
  schema: string;
  container: 'mp4';
  codec: VideoCodec;
  codecLabel: string;
  profile: string;
  level: string;
  width: number;
  height: number;
  fps: number;
  /** 显示画幅，如 16:9；letterbox 时为 2.39:1 */
  aspect: string;
  /** 实际编码像素（letterbox 时为遮幅后的有效画面） */
  activeHeight: number;
  pixelAspect: '1:1';
  bitrate: number;
  bitrateMbps: number;
  maxBitrate: number;
  color: {
    primaries: string;
    transfer: string;
    matrix: string;
    range: 'tv';
    bitDepth: 8 | 10;
    hdr: boolean;
  };
  gop: number;
  keyframeSeconds: number;
  bFrames: number;
  faststart: boolean;
  audio: {
    codec: 'aac';
    sampleRate: 48000;
    channels: 2;
    bitrate: number;
  };
  subtitles: {
    burnIn: boolean;
    fontSize: number;
    safeAreaBottomRatio: number;
  };
  estimatedBytes: number | null;
}

function h264Level(pixelRate: number): string {
  const base = 1920 * 1080 * 30;
  if (pixelRate <= base * 1.05) return '4.1';
  if (pixelRate <= 1920 * 1080 * 60 * 1.05) return '4.2';
  if (pixelRate <= 2560 * 1440 * 30 * 1.05) return '5.0';
  if (pixelRate <= 3840 * 2160 * 30 * 1.05) return '5.1';
  if (pixelRate <= 3840 * 2160 * 60 * 1.05) return '5.2';
  return '6.0';
}

function hevcLevel(pixelRate: number): string {
  if (pixelRate <= 1920 * 1080 * 30 * 1.05) return '4.0';
  if (pixelRate <= 1920 * 1080 * 60 * 1.05) return '4.1';
  if (pixelRate <= 3840 * 2160 * 30 * 1.05) return '5.0';
  if (pixelRate <= 3840 * 2160 * 60 * 1.05) return '5.1';
  return '6.0';
}

function ceilingBitrate(height: number, fps: number): number {
  const bucket = BITRATE_CEILING_MBPS.find((item) => height >= item.minHeight) ?? BITRATE_CEILING_MBPS.at(-1)!;
  const fpsFactor = fps > 30 ? Math.min(1.6, fps / 30) : 1;
  return Math.round(bucket.mbps * fpsFactor * 1_000_000);
}

function aspectLabel(width: number, height: number): string {
  const ratio = width / height;
  const common: Array<[string, number]> = [
    ['16:9', 16 / 9],
    ['2.39:1', 2.39],
    ['4:3', 4 / 3],
    ['1:1', 1],
    ['9:16', 9 / 16],
  ];
  const hit = common.find(([, value]) => Math.abs(value - ratio) < 0.02);
  if (hit) return hit[0];
  const divisor = gcd(width, height);
  return `${Math.round(width / divisor)}:${Math.round(height / divisor)}`;
}

function gcd(a: number, b: number): number {
  return b === 0 ? Math.max(1, Math.round(a)) : gcd(b, a % b);
}

/** 从形态参数推导渲染规格；未指定编码时按画质选，ultra 默认 HEVC */
export function resolveVideoRenderSpec(input: VideoRenderInput): VideoRenderSpec {
  const width = Math.max(320, Math.round(input.width));
  const height = Math.max(240, Math.round(input.height));
  const fps = Math.max(1, Math.round(input.fps));
  const quality = input.quality;
  const hdr = Boolean(input.hdr);

  const requested = input.codec ?? 'auto';
  const codec: VideoCodec = requested === 'auto' ? (quality === 'ultra' || hdr ? 'hevc' : 'h264') : requested;

  const activeHeight = input.letterbox ? Math.round(width / 2.39 / 2) * 2 : height;
  const pixelRate = width * activeHeight * fps;

  const rawBitrate = pixelRate * BITS_PER_PIXEL[quality] * (codec === 'hevc' ? HEVC_EFFICIENCY : 1) * (hdr ? 1.6 : 1);
  const cap = ceilingBitrate(height, fps);
  const bitrate = Math.round(Math.min(cap, Math.max(1_500_000, rawBitrate)) / 1000) * 1000;

  const bitDepth: 8 | 10 = hdr ? 10 : 8;
  const level = codec === 'hevc' ? hevcLevel(pixelRate) : h264Level(pixelRate);
  const estimatedBytes =
    input.durationSeconds && input.durationSeconds > 0
      ? Math.round(((bitrate + AUDIO_BITRATE[quality]) / 8) * input.durationSeconds)
      : null;

  return {
    schema: VIDEO_RENDER_SCHEMA,
    container: 'mp4',
    codec,
    codecLabel: codec === 'hevc' ? 'HEVC/H.265' : 'H.264',
    profile: codec === 'hevc' ? (hdr ? 'Main 10' : 'Main') : 'High',
    level,
    width,
    height,
    fps,
    aspect: input.letterbox ? '2.39:1' : aspectLabel(width, height),
    activeHeight,
    pixelAspect: '1:1',
    bitrate,
    bitrateMbps: Number((bitrate / 1_000_000).toFixed(2)),
    maxBitrate: cap,
    color: hdr
      ? {
          primaries: 'bt2020',
          transfer: 'smpte2084',
          matrix: 'bt2020nc',
          range: 'tv',
          bitDepth,
          hdr,
        }
      : {
          primaries: 'bt709',
          transfer: 'bt709',
          matrix: 'bt709',
          range: 'tv',
          bitDepth,
          hdr,
        },
    gop: fps * 2,
    keyframeSeconds: 2,
    bFrames: 2,
    faststart: true,
    audio: {
      codec: 'aac',
      sampleRate: 48000,
      channels: 2,
      bitrate: AUDIO_BITRATE[quality],
    },
    subtitles: {
      burnIn: input.burnSubtitles ?? true,
      fontSize: input.subtitleSize ?? 18,
      safeAreaBottomRatio: 0.08,
    },
    estimatedBytes,
  };
}

/** 预览与 README 共用的一行摘要，如 `H.264 High@4.1 · 6.2 Mbps · Rec.709 · 48kHz` */
export function describeVideoRender(spec: VideoRenderSpec): string {
  const color = spec.color.hdr ? 'Rec.2020 PQ' : 'Rec.709';
  const audio = `${spec.audio.sampleRate / 1000}kHz ${spec.audio.channels === 2 ? '立体声' : `${spec.audio.channels} 声道`}`;
  return `${spec.codecLabel} ${spec.profile}@${spec.level} · ${spec.bitrateMbps.toFixed(1)} Mbps · ${color} · ${audio}`;
}

/** 供 FFmpeg/剪映参数面板直接使用的命令行片段（不执行，仅生成） */
export function videoRenderFfmpegArgs(spec: VideoRenderSpec): string[] {
  const bitrate = `${Math.round(spec.bitrate / 1000)}k`;
  const args = [
    '-c:v', spec.codec === 'hevc' ? 'libx265' : 'libx264',
    '-profile:v', spec.codec === 'hevc' ? (spec.color.hdr ? 'main10' : 'main') : 'high',
    '-level', spec.level,
    '-pix_fmt', spec.color.bitDepth === 10 ? 'yuv420p10le' : 'yuv420p',
    '-b:v', bitrate,
    '-maxrate', `${Math.round(spec.maxBitrate / 1000)}k`,
    '-bufsize', `${Math.round((spec.maxBitrate * 2) / 1000)}k`,
    '-g', String(spec.gop),
    '-bf', String(spec.bFrames),
    '-colorspace', spec.color.matrix,
    '-color_primaries', spec.color.primaries,
    '-color_trc', spec.color.transfer,
    '-color_range', spec.color.range,
    '-c:a', 'aac',
    '-ar', String(spec.audio.sampleRate),
    '-ac', String(spec.audio.channels),
    '-b:a', `${Math.round(spec.audio.bitrate / 1000)}k`,
    '-movflags', '+faststart',
  ];
  return args;
}
