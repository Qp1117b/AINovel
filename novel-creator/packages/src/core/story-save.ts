/**
 * core/story-save —— 章节存档槽
 *
 * 只负责“存档记录”的结构、摘要与格式校验，不碰 localStorage / IndexedDB。
 * 工作台负责持久化，导出运行时可按同一 schema 复用。
 */

import type { ChapterFormat } from './story.ts';
import type { StoryPlayerState } from './story-player.ts';

export const STORY_SAVE_SLOT_COUNT = 4;

export interface StorySaveRecord {
  /** 1 起槽位号 */
  slot: number;
  savedAt: string;
  form: ChapterFormat;
  sceneId: string;
  sceneTitle: string;
  /** 去掉演出指令后的正文摘要 */
  snippet: string;
  /** Galgame 逐句进度，0 起；旧存档没有该字段时按第 0 句恢复 */
  line?: number | undefined;
  thumb?: string | undefined;
  state: StoryPlayerState;
}

export interface StorySaveInput {
  slot: number;
  savedAt?: string;
  form: ChapterFormat;
  sceneId: string;
  sceneTitle: string;
  content: string;
  /** Galgame 逐句进度，0 起 */
  line?: number | undefined;
  thumb?: string | undefined;
  state: StoryPlayerState;
}

const DIRECTIVE = /\[[^\]]+\]/g;
const QUOTE_CHARS = /[「」『』“”"]/g;

/** 正文摘要：去演出指令、去引号、压空白，最多 64 字 */
export function saveSnippet(content: string): string {
  return content
    .replace(DIRECTIVE, ' ')
    .replace(QUOTE_CHARS, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
}

export function storySaveSlotsKey(chapterIndex: number): string {
  return `novel-studio.story-slots.v1.${chapterIndex}`;
}

export function buildStorySaveRecord(input: StorySaveInput): StorySaveRecord {
  return {
    slot: input.slot,
    savedAt: input.savedAt ?? new Date().toISOString(),
    form: input.form,
    sceneId: input.sceneId,
    sceneTitle: input.sceneTitle,
    snippet: saveSnippet(input.content),
    ...(input.line !== undefined ? { line: Math.max(0, Math.trunc(input.line)) } : {}),
    thumb: input.thumb,
    state: {
      sceneId: input.state.sceneId,
      variables: { ...input.state.variables },
      visited: [...input.state.visited],
      history: input.state.history.map((entry) => ({ ...entry })),
    },
  };
}

function isRecord(value: unknown, count: number): value is StorySaveRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<StorySaveRecord>;
  if (typeof record.slot !== 'number' || record.slot < 1 || record.slot > count) return false;
  if (typeof record.savedAt !== 'string' || typeof record.form !== 'string') return false;
  if (typeof record.sceneId !== 'string' || typeof record.sceneTitle !== 'string') return false;
  if (typeof record.snippet !== 'string') return false;
  if (record.line !== undefined && (!Number.isInteger(record.line) || record.line < 0)) return false;
  const state = record.state as StoryPlayerState | undefined;
  if (!state || typeof state.sceneId !== 'string' || !Array.isArray(state.visited) || !Array.isArray(state.history)) {
    return false;
  }
  if (!state.variables || typeof state.variables !== 'object') return false;
  return true;
}

/** 固定长度归一：丢弃坏记录、按 slot 放回、空位补 null */
export function normalizeStorySaveSlots(
  raw: unknown,
  count = STORY_SAVE_SLOT_COUNT,
): Array<StorySaveRecord | null> {
  const slots: Array<StorySaveRecord | null> = Array.from({ length: count }, () => null);
  if (!Array.isArray(raw)) return slots;
  for (const item of raw) {
    if (!isRecord(item, count)) continue;
    slots[item.slot - 1] = item;
  }
  return slots;
}
