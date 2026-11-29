/**
 * core/memory —— 分层记忆
 *
 * 记忆不靠模型“记”，靠三层结构：
 *   1. canon（正史）：不可变设定，走世界书/关键词注入，这里只负责给一个固定槽位；
 *   2. runtime（运行时）：状态事件日志按章折叠出来的当前快照 —— 人物、关系、物品、地点、伏笔；
 *   3. digest（前情）：每章一句摘要，按时间倒序取最近若干章。
 *
 * 事件日志是追加式的：每条带 previous，折叠时可以检出“被改写的历史”（冲突），
 * 也可以折叠到任意章号，从而支持回滚与审校。
 */

import { estimateTokens, truncateToTokens } from './tokens.ts';

export const MEMORY_SCHEMA = 'novel-creator/memory@1';

export type MemoryKind = 'fact' | 'relation' | 'flag' | 'item' | 'place' | 'thread' | 'note';

export const MEMORY_KIND_LABELS: Record<MemoryKind, string> = {
  fact: '事实',
  relation: '关系',
  flag: '状态',
  item: '物品',
  place: '地点',
  thread: '伏笔',
  note: '备注',
};

const KIND_ORDER: readonly MemoryKind[] = ['thread', 'relation', 'fact', 'flag', 'place', 'item', 'note'];

export type MemorySource = 'extract' | 'manual' | 'import';

export interface StateEvent {
  /** 缺省时按 chapter + 序号生成 */
  id?: string;
  chapter: number;
  kind: MemoryKind;
  /** 稳定的键，例如「林风」「林风↔苏婉婉」「玉佩」 */
  key: string;
  value: string;
  /** 上一条值；折叠时用来发现历史被改写 */
  previous?: string;
  at?: number;
  source?: MemorySource;
  /** 仅伏笔用：true 表示已回收 */
  closed?: boolean;
}

export interface MemoryEntry {
  kind: MemoryKind;
  key: string;
  value: string;
  chapter: number;
}

export interface MemoryThread {
  key: string;
  value: string;
  chapter: number;
}

export interface MemoryConflict {
  chapter: number;
  kind: MemoryKind;
  key: string;
  expected: string;
  actual: string;
}

export interface MemorySnapshot {
  schema: string;
  /** 折叠到第几章 */
  chapter: number;
  entries: MemoryEntry[];
  threads: MemoryThread[];
  conflicts: MemoryConflict[];
  events: number;
  closedThreads: number;
}

export interface FoldOptions {
  /** 只折叠到该章（含），用于回滚与“按章复现” */
  uptoChapter?: number;
}

function sortEvents(events: StateEvent[]): StateEvent[] {
  return [...events].sort(
    (left, right) => left.chapter - right.chapter || (left.at ?? 0) - (right.at ?? 0),
  );
}

/**
 * 把事件日志折叠成当前状态。
 * previous 与已有值不一致时不覆盖，而是记一条冲突 —— 静默改档是最难查的 bug。
 */
export function foldStateEvents(events: StateEvent[], options: FoldOptions = {}): MemorySnapshot {
  const upto = options.uptoChapter ?? Number.POSITIVE_INFINITY;
  const sorted = sortEvents(events.filter((event) => Number.isFinite(event.chapter) && event.chapter <= upto));

  const entries = new Map<string, MemoryEntry>();
  const threads = new Map<string, MemoryThread>();
  const conflicts: MemoryConflict[] = [];
  let chapter = 0;
  let closedThreads = 0;

  for (const event of sorted) {
    if (event.chapter > chapter) chapter = event.chapter;
    const key = `${event.kind}\u0000${event.key}`;
    const existing = entries.get(key);

    if (event.previous !== undefined && existing && existing.value !== event.previous) {
      conflicts.push({
        chapter: event.chapter,
        kind: event.kind,
        key: event.key,
        expected: event.previous,
        actual: existing.value,
      });
    }

    if (event.kind === 'thread') {
      if (event.closed === true) {
        threads.delete(event.key);
        closedThreads += 1;
      } else {
        threads.set(event.key, { key: event.key, value: event.value, chapter: event.chapter });
      }
      continue;
    }

    entries.set(key, {
      kind: event.kind,
      key: event.key,
      value: event.value,
      chapter: event.chapter,
    });
  }

  return {
    schema: MEMORY_SCHEMA,
    chapter,
    entries: [...entries.values()].sort(
      (left, right) =>
        KIND_ORDER.indexOf(left.kind) - KIND_ORDER.indexOf(right.kind) ||
        left.key.localeCompare(right.key),
    ),
    threads: [...threads.values()].sort(
      (left, right) => right.chapter - left.chapter || left.key.localeCompare(right.key),
    ),
    conflicts,
    events: sorted.length,
    closedThreads,
  };
}

/* ---------------------------------------------------------------- 渲染 */

export interface SnapshotRenderOptions {
  maxEntries?: number;
  maxThreads?: number;
  /** 超过这个 token 就整体截断 */
  maxTokens?: number;
  /** 是否把冲突写进上下文（默认只计数，细节留给审校面板） */
  showConflicts?: boolean;
}

/** 渲染当前状态块；没有内容时返回空串，交给上层决定是否成段 */
export function renderSnapshot(snapshot: MemorySnapshot, options: SnapshotRenderOptions = {}): string {
  const maxEntries = Math.max(1, Math.floor(options.maxEntries ?? 40));
  const maxThreads = Math.max(1, Math.floor(options.maxThreads ?? 8));
  const lines: string[] = [];

  const entries = snapshot.entries.slice(0, maxEntries);
  if (entries.length > 0) {
    lines.push('【当前状态】');
    for (const entry of entries) {
      lines.push(`- ${MEMORY_KIND_LABELS[entry.kind]}·${entry.key}：${entry.value}（第 ${entry.chapter} 章）`);
    }
    if (snapshot.entries.length > entries.length) {
      lines.push(`- …另有 ${snapshot.entries.length - entries.length} 条未列入`);
    }
  }

  const threads = snapshot.threads.slice(0, maxThreads);
  if (threads.length > 0) {
    if (lines.length > 0) lines.push('');
    lines.push('【未闭合伏笔】');
    for (const thread of threads) {
      lines.push(`- ${thread.key}：${thread.value}（第 ${thread.chapter} 章埋下）`);
    }
  }

  if (options.showConflicts === true && snapshot.conflicts.length > 0) {
    if (lines.length > 0) lines.push('');
    lines.push(`【记忆冲突 ${snapshot.conflicts.length} 处 · 需人工确认】`);
    for (const conflict of snapshot.conflicts.slice(0, 3)) {
      lines.push(`- 第 ${conflict.chapter} 章 ${conflict.key}：记录为「${conflict.expected}」，实际为「${conflict.actual}」`);
    }
  }

  if (lines.length === 0) return '';
  const text = lines.join('\n');
  const maxTokens = options.maxTokens ?? 900;
  return estimateTokens(text) > maxTokens ? truncateToTokens(text, maxTokens) : text;
}

export interface ChapterDigest {
  index: number;
  title?: string;
  summary: string;
}

export interface DigestRenderOptions {
  /** 取最近几章，默认 4 */
  recent?: number;
  /** 整段 token 上限 */
  maxTokens?: number;
}

/** 按章号升序渲染最近几章的摘要，读起来才是“前情”而不是倒放 */
export function renderDigests(digests: ChapterDigest[], options: DigestRenderOptions = {}): string {
  const recent = Math.max(1, Math.floor(options.recent ?? 4));
  const picked = [...digests]
    .filter((digest) => digest.summary.trim() !== '')
    .sort((left, right) => right.index - left.index)
    .slice(0, recent)
    .sort((left, right) => left.index - right.index);
  if (picked.length === 0) return '';

  const lines = ['【前情】'];
  for (const digest of picked) {
    const title = digest.title?.trim() ? ` ${digest.title.trim()}` : '';
    lines.push(`第 ${digest.index} 章${title}：${digest.summary.trim()}`);
  }
  const text = lines.join('\n');
  const maxTokens = options.maxTokens ?? 700;
  return estimateTokens(text) > maxTokens ? truncateToTokens(text, maxTokens) : text;
}

/** 无 LLM 时的兜底摘要：取开头，尽量断在句末 */
export function localDigest(content: string, maxChars = 120): string {
  const flat = content.replace(/\s+/g, ' ').trim();
  if (flat === '' || maxChars <= 0) return '';
  if (flat.length <= maxChars) return flat;
  const clipped = flat.slice(0, maxChars);
  const cut = Math.max(
    clipped.lastIndexOf('。'),
    clipped.lastIndexOf('！'),
    clipped.lastIndexOf('？'),
    clipped.lastIndexOf('…'),
  );
  if (cut >= Math.floor(maxChars * 0.5)) return clipped.slice(0, cut + 1);
  return `${clipped}…`;
}

export interface MemoryInput {
  snapshot?: MemorySnapshot;
  digests?: ChapterDigest[];
  /** 正史设定（不可变 canon） */
  canon?: string;
}

export interface MemoryBlockOptions extends SnapshotRenderOptions, DigestRenderOptions {}

export interface MemorySection {
  id: 'canon' | 'state' | 'digest';
  /** 建议插在上下文里的优先级 */
  priority: number;
  text: string;
}

/** 拆成三段，让上下文预算能分别截断，而不是一锅端 */
export function memorySections(input: MemoryInput, options: MemoryBlockOptions = {}): MemorySection[] {
  const sections: MemorySection[] = [];
  const canon = input.canon?.trim() ?? '';
  if (canon !== '') sections.push({ id: 'canon', priority: 16, text: canon });
  const state = input.snapshot ? renderSnapshot(input.snapshot, options) : '';
  if (state !== '') sections.push({ id: 'state', priority: 20, text: state });
  const digest = input.digests ? renderDigests(input.digests, options) : '';
  if (digest !== '') sections.push({ id: 'digest', priority: 24, text: digest });
  return sections;
}

/** 拼接版：给只有一个 memory 变量的调用方用 */
export function buildMemoryBlock(input: MemoryInput, options: MemoryBlockOptions = {}): string {
  return memorySections(input, options)
    .map((section) => section.text)
    .join('\n\n');
}
