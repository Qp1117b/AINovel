/**
 * core/worldbook-port —— 与酒馆世界书（World Info / character_book）的双向桥
 *
 * 定位：不复制酒馆的运行时，只保证「资产搬得进来、导得回去」。
 *   - 导入：接受 {entries:{uid:entry}}、{entries:[...]}、裸数组、单条目四种形态，
 *     也接受角色卡里的 character_book 对象；
 *   - 导出：写成酒馆原生 World Info 结构（uid/key/keysecondary/comment/position/...），
 *     认不出的字段放 extensions，往返不丢；
 *   - 报告：总数、被丢弃的空条目、字段告警，供导入时给人看。
 *
 * 依赖的字段语义在 core/lorebook.ts，这里只做形状转换。
 */

import { normalizeLoreEntry, normalizeLoreEntries, type LoreEntry, type LoreGroupScoring } from './lorebook.ts';

export const WORLDBOOK_PORT_SCHEMA = 'novel-creator/worldbook-port@1';

export type WorldbookFormat = 'entries-map' | 'entries-array' | 'bare-array' | 'single-entry' | 'character-book';

export interface WorldbookImportResult {
  schema: string;
  format: WorldbookFormat;
  entries: LoreEntry[];
  total: number;
  dropped: number;
  warnings: string[];
}

const LOGIC_TO_INT: Record<string, number> = { and_any: 0, not_all: 1, not_any: 2, and_all: 3 };
const INT_TO_LOGIC = ['and_any', 'not_all', 'not_any', 'and_all'] as const;

const POSITION_TO_INT: Record<string, number> = {
  before_character_definition: 0,
  after_character_definition: 1,
  before_author_note: 2,
  after_author_note: 3,
  at_depth: 4,
  before_example_messages: 5,
  after_example_messages: 6,
};

const INT_TO_POSITION: Record<number, string> = {
  0: 'before_character_definition',
  1: 'after_character_definition',
  2: 'before_author_note',
  3: 'after_author_note',
  4: 'at_depth',
  5: 'before_example_messages',
  6: 'after_example_messages',
};

const ROLE_TO_INT: Record<string, number> = { system: 0, user: 1, assistant: 2 };
const INT_TO_ROLE = ['system', 'user', 'assistant'] as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function detectFormat(raw: unknown): WorldbookFormat {
  if (Array.isArray(raw)) return 'bare-array';
  const record = asRecord(raw);
  if (!record) return 'single-entry';
  const entries = record['entries'];
  if (Array.isArray(entries)) return record['name'] !== undefined && record['extensions'] !== undefined ? 'character-book' : 'entries-array';
  if (asRecord(entries)) return 'entries-map';
  const data = asRecord(record['data']);
  if (asRecord(record['character_book']) || asRecord(data?.['character_book'])) return 'character-book';
  return 'single-entry';
}

function unwrapCharacterBook(raw: unknown): unknown {
  const record = asRecord(raw);
  if (!record) return raw;
  const direct = asRecord(record['character_book']);
  if (direct) return direct;
  const data = asRecord(record['data']);
  const nested = asRecord(data?.['character_book']);
  return nested ?? raw;
}

/** 解析任意酒馆世界书 / 角色卡 character_book；空内容条目被丢弃并计入 dropped */
export function parseWorldbook(raw: string | unknown): WorldbookImportResult {
  let value: unknown = raw;
  const warnings: string[] = [];
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch (error) {
      throw new Error(`世界书 JSON 解析失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const format = detectFormat(value);
  const book = unwrapCharacterBook(value);
  const entries = normalizeLoreEntries(book);

  const record = asRecord(book);
  const rawEntries = record?.['entries'];
  const entryMap = asRecord(rawEntries);
  let total = entries.length;
  if (Array.isArray(rawEntries)) total = rawEntries.length;
  else if (entryMap) total = Object.keys(entryMap).length;
  else if (record && typeof record['content'] === 'string') total = 1;

  const dropped = Math.max(0, total - entries.length);
  if (dropped > 0) warnings.push(`${dropped} 条正文为空的条目已跳过`);

  const unknownFields = new Set<string>();
  for (const entry of entries) {
    for (const key of Object.keys(entry.extensions ?? {})) unknownFields.add(key);
  }
  if (unknownFields.size > 0) warnings.push(`保留扩展字段：${[...unknownFields].slice(0, 6).join('、')}`);

  return { schema: WORLDBOOK_PORT_SCHEMA, format, entries, total, dropped, warnings };
}

export interface WorldbookExportOptions {
  /** 导出的条目顺序起点，默认 0 */
  startIndex?: number;
  /** 是否把 characterFilter 写回（酒馆 1.12+ 支持） */
  includeCharacterFilter?: boolean;
}

/** 把内核条目写成酒馆原生 World Info（可被酒馆直接导入） */
export function exportWorldbook(
  entries: LoreEntry[],
  options: WorldbookExportOptions = {},
): { entries: Record<string, Record<string, unknown>> } {
  const start = options.startIndex ?? 0;
  const out: Record<string, Record<string, unknown>> = {};

  entries.forEach((entry, offset) => {
    const uid = /^\d+$/.test(entry.id) ? Number(entry.id) : start + offset;
    const positionInt = POSITION_TO_INT[entry.position?.type ?? 'after_character_definition'] ?? 1;
    const role = entry.position?.role;
    const scoring: LoreGroupScoring | undefined = entry.groupScoring;
    const extensions: Record<string, unknown> = { ...(entry.extensions ?? {}) };
    if (scoring) extensions['groupScoring'] = scoring;
    if (entry.budget !== undefined) extensions['budget'] = entry.budget;
    if (entry.ignoreBudget !== undefined) extensions['ignoreBudget'] = entry.ignoreBudget;

    const row: Record<string, unknown> = {
      uid,
      key: entry.keys ?? [],
      keysecondary: entry.secondaryKeys ?? [],
      comment: entry.name,
      content: entry.content,
      constant: entry.strategy === 'constant',
      vectorized: entry.strategy === 'vectorized',
      selective: entry.strategy !== 'constant',
      selectiveLogic: LOGIC_TO_INT[entry.logic ?? 'and_any'] ?? 0,
      addMemo: true,
      order: entry.order ?? 100,
      position: positionInt,
      disable: entry.enabled === false,
      excludeRecursion: entry.recursion?.preventIncoming === true,
      preventRecursion: entry.recursion?.preventOutgoing === true,
      delayUntilRecursion: entry.recursion?.delayUntil ?? false,
      probability: Math.round((entry.probability ?? 1) * 100),
      useProbability: (entry.probability ?? 1) < 1,
      depth: entry.position?.depth ?? 4,
      group: entry.group ?? '',
      groupOverride: entry.groupOverride === true,
      groupWeight: entry.groupWeight ?? 100,
      scanDepth: entry.scanDepth ?? null,
      caseSensitive: entry.caseSensitive ?? null,
      matchWholeWords: entry.wholeWords ?? null,
      useGroupScoring: scoring === 'score',
      automationId: '',
      role: role ? (ROLE_TO_INT[role] ?? null) : null,
      sticky: entry.effect?.sticky ?? 0,
      cooldown: entry.effect?.cooldown ?? 0,
      delay: entry.effect?.delay ?? 0,
      displayIndex: offset,
      extensions,
    };

    if (entry.triggers && entry.triggers.length > 0) row['triggers'] = entry.triggers;

    if (options.includeCharacterFilter !== false && entry.characterFilter) {
      row['characterFilter'] = {
        isExclude: entry.characterFilter.exclude === true,
        names: entry.characterFilter.names ?? [],
        tags: entry.characterFilter.tags ?? [],
      };
    }

    out[String(uid)] = row;
  });

  return { entries: out };
}

/** 导出成 JSON 字符串（UTF-8 友好，2 空格缩进） */
export function worldbookJson(entries: LoreEntry[], options: WorldbookExportOptions = {}): string {
  return JSON.stringify(exportWorldbook(entries, options), null, 2);
}

/** 角色卡里的 character_book：V2/V3 规范用数组 + insertion_order，与独立世界书结构不同 */
export interface CharacterBook {
  name: string;
  description: string;
  scan_depth: number;
  token_budget: number;
  recursive_scanning: boolean;
  extensions: Record<string, unknown>;
  entries: Array<Record<string, unknown>>;
}

/**
 * 把内核条目写成角色卡内嵌的 character_book。
 * 规范字段（keys/secondary_keys/content/enabled/insertion_order/case_sensitive/name/priority）
 * 与酒馆一致；内核独有的分组、权重、概率、递归等塞进 entry.extensions，导入时仍在。
 */
export function buildCharacterBook(
  entries: LoreEntry[],
  options: { name?: string; description?: string; scanDepth?: number; tokenBudget?: number } = {},
): CharacterBook {
  return {
    name: options.name ?? '项目世界书',
    description: options.description ?? '',
    scan_depth: options.scanDepth ?? 4,
    token_budget: options.tokenBudget ?? 1200,
    recursive_scanning: false,
    extensions: {},
    entries: entries.map((entry, index) => {
      const extensions: Record<string, unknown> = { ...(entry.extensions ?? {}) };
      if (entry.group) extensions['group'] = entry.group;
      if (entry.groupWeight !== undefined) extensions['groupWeight'] = entry.groupWeight;
      if (entry.groupScoring) extensions['groupScoring'] = entry.groupScoring;
      if (entry.groupOverride !== undefined) extensions['groupOverride'] = entry.groupOverride;
      if (entry.probability !== undefined) extensions['probability'] = entry.probability;
      if (entry.scanDepth !== undefined) extensions['scanDepth'] = entry.scanDepth;
      if (entry.logic) extensions['logic'] = entry.logic;
      if (entry.recursion) extensions['recursion'] = entry.recursion;
      if (entry.effect) extensions['effect'] = entry.effect;
      if (entry.budget !== undefined) extensions['budget'] = entry.budget;
      if (entry.ignoreBudget !== undefined) extensions['ignoreBudget'] = entry.ignoreBudget;
      if (entry.characterFilter) extensions['characterFilter'] = entry.characterFilter;
      if (entry.triggers && entry.triggers.length > 0) extensions['triggers'] = entry.triggers;

      const row: Record<string, unknown> = {
        id: /^\d+$/.test(entry.id) ? Number(entry.id) : index,
        name: entry.name,
        comment: entry.name,
        keys: entry.keys ?? [],
        secondary_keys: entry.secondaryKeys ?? [],
        content: entry.content,
        enabled: entry.enabled !== false,
        insertion_order: entry.order ?? 100,
        priority: entry.order ?? 100,
        case_sensitive: entry.caseSensitive ?? null,
        selective: entry.strategy !== 'constant',
        constant: entry.strategy === 'constant',
        position: entry.position?.type === 'before_character_definition' ? 'before_char' : 'after_char',
        extensions,
      };
      if (entry.position?.type === 'at_depth') {
        row['depth'] = entry.position.depth ?? 4;
        row['role'] = entry.position.role ?? null;
      }
      return row;
    }),
  };
}

/** 从一张外部卡（V1/V2/V3、PNG 已读出的 JSON）里取出 character_book 条目 */
export function characterBookFromCard(card: unknown): { entries: LoreEntry[]; name: string } | null {
  const record = asRecord(card);
  if (!record) return null;
  const data = asRecord(record['data']) ?? record;
  const book = asRecord(data['character_book']);
  if (!book) return null;
  const parsed = parseWorldbook(book);
  if (parsed.entries.length === 0) return null;
  const name = typeof book['name'] === 'string' ? book['name'] : '角色卡世界书';
  return { entries: parsed.entries, name };
}

/** 一条人类可读的导入摘要 */
export function describeWorldbookImport(result: WorldbookImportResult): string {
  const formats: Record<WorldbookFormat, string> = {
    'entries-map': '酒馆 World Info（对象）',
    'entries-array': '条目数组',
    'bare-array': '裸条目数组',
    'single-entry': '单条目',
    'character-book': '角色卡 character_book',
  };
  const parts = [`${result.format === 'character-book' ? '角色卡内世界书' : formats[result.format]} · ${result.entries.length}/${result.total} 条`];
  if (result.dropped > 0) parts.push(`跳过空条目 ${result.dropped}`);
  if (result.warnings.length > 0) parts.push(result.warnings[0]!);
  return parts.join(' · ');
}

/** 内部用：把导出的 int 语义反解，测试与其它工具复用 */
export function loreLogicFromInt(value: number): (typeof INT_TO_LOGIC)[number] {
  return INT_TO_LOGIC[value] ?? 'and_any';
}

export function lorePositionFromInt(value: number): string {
  return INT_TO_POSITION[value] ?? 'after_character_definition';
}

export function loreRoleFromInt(value: number): (typeof INT_TO_ROLE)[number] | null {
  return INT_TO_ROLE[value] ?? null;
}

/** 单条导出（面板里“导出这一条”用） */
export function exportLoreEntry(entry: LoreEntry, index = 0): Record<string, unknown> {
  if (entry.content.trim() === '') throw new Error('条目内容为空，无法导出');
  const book = exportWorldbook([entry], { startIndex: index });
  return book.entries[entry.id] ?? Object.values(book.entries)[0]!;
}
