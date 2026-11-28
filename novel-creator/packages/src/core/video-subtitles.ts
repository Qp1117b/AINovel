/**
 * core/video-subtitles —— 把分镜正文切成可读字幕
 *
 * 分镜文案常是一整段多句旁白；直接压成一条 SRT 会让字幕停留过久、单行过长。
 * 这里按标点与换行切块，再按字数比例分配镜头内时间，预览与导出共用。
 */

import type { DirectedShot } from './video-directing.ts';

export const VIDEO_SUBTITLE_MAX_CHARS = 36;
export const VIDEO_SUBTITLE_MAX_LINE_CHARS = 18;

export interface VideoSubtitleCue {
  index: number;
  shotIndex: number;
  sceneId: string;
  title: string;
  start: number;
  end: number;
  text: string;
  lines: string[];
}

function hardSlice(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const chunks: string[] = [];
  for (let start = 0; start < text.length; start += maxChars) {
    chunks.push(text.slice(start, start + maxChars));
  }
  return chunks;
}

function splitLongPart(part: string, maxChars: number): string[] {
  if (part.length <= maxChars) return [part];
  const pieces = part
    .split(/(?<=[，,、：:。！？!?；;…])/u)
    .map((piece) => piece.trim())
    .filter(Boolean);
  if (pieces.length <= 1) return hardSlice(part, maxChars);
  const chunks: string[] = [];
  let current = '';
  for (const piece of pieces) {
    if (piece.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      chunks.push(...hardSlice(piece, maxChars));
      continue;
    }
    if (current.length + piece.length > maxChars && current) {
      chunks.push(current);
      current = piece;
    } else {
      current += piece;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/** 按换行/句末标点切字幕块；单块不超过 maxChars */
export function splitSubtitleText(text: string, maxChars = VIDEO_SUBTITLE_MAX_CHARS): string[] {
  const normalized = text.replace(/\r/g, '').trim();
  if (!normalized) return [];
  return normalized
    .split(/\n+/)
    .flatMap((paragraph) => splitLongPart(paragraph.trim(), maxChars))
    .map((chunk) => chunk.trim())
    .filter(Boolean);
}

/** 单块字幕最多两行，避免遮住主体画面；换行不把标点留在行首 */
export function wrapSubtitleLines(text: string, maxLineChars = VIDEO_SUBTITLE_MAX_LINE_CHARS): string[] {
  if (text.length <= maxLineChars) return [text];
  const punctuation = /[，,、：:。！？!?；;…\s]/u;
  const middle = Math.ceil(text.length / 2);
  const minSplit = Math.max(1, text.length - maxLineChars);
  const maxSplit = Math.min(maxLineChars, text.length - 1);
  let splitAt = -1;
  for (let candidate = minSplit; candidate <= maxSplit; candidate += 1) {
    if (!punctuation.test(text[candidate - 1] ?? '')) continue;
    if (splitAt < 0 || Math.abs(candidate - middle) < Math.abs(splitAt - middle)) splitAt = candidate;
  }
  if (splitAt <= 0) splitAt = Math.min(maxLineChars, Math.ceil(text.length / 2));
  return [text.slice(0, splitAt).trim(), text.slice(splitAt).trim()].filter(Boolean);
}

/** 把镜头内字幕按字数比例分配时长；每条至少 0.8 秒（镜头太短时按比例压缩） */
export function buildVideoSubtitleCues(
  shots: DirectedShot[],
  options: { maxChars?: number; maxLineChars?: number } = {},
): VideoSubtitleCue[] {
  const maxChars = options.maxChars ?? VIDEO_SUBTITLE_MAX_CHARS;
  const maxLineChars = options.maxLineChars ?? VIDEO_SUBTITLE_MAX_LINE_CHARS;
  let cursor = 0;
  let index = 0;
  const cues: VideoSubtitleCue[] = [];

  for (const shot of shots) {
    const start = cursor;
    const duration = Math.max(0, shot.duration);
    cursor += duration;
    const chunks = splitSubtitleText(shot.text, maxChars);
    if (chunks.length === 0) continue;
    const weights = chunks.map((chunk) => Math.max(1, chunk.replace(/\s/g, '').length));
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    const floorDuration = Math.min(0.8, duration / chunks.length);
    const remaining = Math.max(0, duration - floorDuration * chunks.length);
    const shares = weights.map((weight) => floorDuration + remaining * (weight / totalWeight));
    let local = 0;
    chunks.forEach((chunk, chunkIndex) => {
      const cueStart = start + local;
      const cueEnd = chunkIndex === chunks.length - 1 ? start + duration : cueStart + shares[chunkIndex]!;
      local = cueEnd - start;
      cues.push({
        index: index++,
        shotIndex: shot.index,
        sceneId: shot.sceneId,
        title: shot.title,
        start: Number(cueStart.toFixed(3)),
        end: Number(cueEnd.toFixed(3)),
        text: chunk,
        lines: wrapSubtitleLines(chunk, maxLineChars),
      });
    });
  }

  return cues;
}

/** 当前播放时刻应显示的字幕；恰好落在末帧时保留最后一条 */
export function videoSubtitleAt(cues: VideoSubtitleCue[], tick: number): VideoSubtitleCue | null {
  if (cues.length === 0) return null;
  const found = cues.find((cue) => tick >= cue.start && tick < cue.end);
  if (found) return found;
  return tick >= cues[cues.length - 1]!.end ? cues[cues.length - 1]! : null;
}
