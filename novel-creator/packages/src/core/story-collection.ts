/**
 * core/story-collection —— 章节结局收集
 *
 * 只维护“已达成哪些结局”，按章隔离，跨重开/读档保留。
 * 只接受当前故事图里真实存在的终局场景，避免旧版本结局污染新版本。
 */

export interface StoryEndingCollection {
  endingIds: string[];
  updatedAt: string;
}

export function storyEndingCollectionKey(chapterIndex: number): string {
  return `novel-studio.story-endings.v1.${chapterIndex}`;
}

/** 按当前故事图的终局顺序归一，丢弃未知、重复与坏数据 */
export function normalizeEndingCollection(raw: unknown, knownEndingIds: string[]): string[] {
  if (!raw || typeof raw !== 'object') return [];
  const candidate = Array.isArray(raw)
    ? raw
    : (raw as { endingIds?: unknown }).endingIds;
  if (!Array.isArray(candidate)) return [];
  const reached = new Set(candidate.filter((item): item is string => typeof item === 'string'));
  return knownEndingIds.filter((id) => reached.has(id));
}

export function collectStoryEnding(
  raw: unknown,
  endingId: string,
  knownEndingIds: string[],
): { collection: StoryEndingCollection; newly: boolean } {
  const before = normalizeEndingCollection(raw, knownEndingIds);
  const known = knownEndingIds.includes(endingId);
  const newly = known && !before.includes(endingId);
  const endingIds = known ? knownEndingIds.filter((id) => before.includes(id) || id === endingId) : before;
  return {
    collection: { endingIds, updatedAt: new Date().toISOString() },
    newly,
  };
}
