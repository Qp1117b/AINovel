/**
 * core/long-reader —— 长篇连续阅读
 *
 * 把按章落库的正文整理成一份可连续滚动的阅读文档：章节顺序、场景分段、
 * 正文字数与预计阅读时间。阅读位置由按章/比例组成的轻量进度记录恢复，
 * 不复制正文，也不改变故事图。
 */

import { mainlineScenes } from './story.ts';
import type { StoryGraph } from './story.ts';

export interface ReaderChapterSource {
  id: string;
  index: number;
  title: string;
  content: string;
  story?: StoryGraph | undefined;
}

export interface ReaderSection {
  sceneId: string;
  title: string;
  paragraphs: string[];
}

export interface ReaderChapter {
  id: string;
  index: number;
  title: string;
  chars: number;
  sections: ReaderSection[];
}

export interface ReaderDocument {
  chapters: ReaderChapter[];
  totalChars: number;
  minutes: number;
}

export interface LongReaderProgress {
  chapterId: string;
  chapterIndex: number;
  /** 本章内 0–1 的滚动比例，用于字号变化后仍能落回大致位置 */
  ratio: number;
  updatedAt: number;
}

const STAGE_DIRECTIVE =
  /^\[(?:(?:bg|背景|cg|figure|立绘|hide|隐藏立绘|清空立绘|bgm|音乐|voice|语音|wait|等待|flash|闪白|shake|震动|black|黑屏)(?:[:：][^\]]*)?)\]$/i;

/** 去掉只为演出服务的方括号指令，正文阅读不暴露制作标记 */
export function stripReaderDirectives(text: string): string {
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line && !STAGE_DIRECTIVE.test(line))
    .join('\n');
}

export function readerParagraphs(text: string): string[] {
  return stripReaderDirectives(text)
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function chapterSections(source: ReaderChapterSource): ReaderSection[] {
  if (source.story) {
    const scenes = mainlineScenes(source.story).filter((scene) => readerParagraphs(scene.content).length > 0);
    if (scenes.length > 0) {
      return scenes.map((scene) => ({
        sceneId: scene.id,
        title: scene.title,
        paragraphs: readerParagraphs(scene.content),
      }));
    }
  }
  const paragraphs = readerParagraphs(source.content);
  if (paragraphs.length === 0) return [];
  return [{ sceneId: `${source.id}:content`, title: source.title, paragraphs }];
}

/** 按章构建连续阅读文档；坏章、重复 id 与空正文被跳过 */
export function buildReaderDocument(sources: ReaderChapterSource[]): ReaderDocument {
  const seen = new Set<string>();
  const chapters = [...sources]
    .filter((source) => source && typeof source.id === 'string' && source.id && Number.isFinite(source.index))
    .sort((a, b) => a.index - b.index)
    .flatMap<ReaderChapter>((source) => {
      if (seen.has(source.id)) return [];
      seen.add(source.id);
      const sections = chapterSections(source);
      if (sections.length === 0) return [];
      const chars = sections.reduce(
        (sum, section) => sum + section.paragraphs.join('').replace(/\s/g, '').length,
        0,
      );
      return [
        {
          id: source.id,
          index: source.index,
          title: source.title.trim() || `第 ${source.index} 章`,
          chars,
          sections,
        },
      ];
    });
  const totalChars = chapters.reduce((sum, chapter) => sum + chapter.chars, 0);
  return {
    chapters,
    totalChars,
    minutes: Math.max(1, Math.round(totalChars / 400)),
  };
}

export function longReaderProgressKey(): string {
  return 'novel-studio.long-reader.v1';
}

function clampRatio(value: unknown): number {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(1, number));
}

/** 恢复阅读位置；未知章节或坏记录直接丢弃，不跳错章 */
export function normalizeLongReaderProgress(
  raw: unknown,
  knownChapterIds?: string[],
): LongReaderProgress | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Partial<LongReaderProgress>;
  if (typeof record.chapterId !== 'string' || !record.chapterId) return null;
  if (knownChapterIds && !knownChapterIds.includes(record.chapterId)) return null;
  const chapterIndex = Number(record.chapterIndex);
  if (!Number.isInteger(chapterIndex) || chapterIndex < 1) return null;
  const updatedAt = Number(record.updatedAt);
  return {
    chapterId: record.chapterId,
    chapterIndex,
    ratio: clampRatio(record.ratio),
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
  };
}
