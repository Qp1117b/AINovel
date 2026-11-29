/**
 * core/lorebook —— 世界书（设定注入）引擎
 *
 * 只做一件事：给定「最近若干条文本 + 当前回合号」，决定哪些设定该进本次上下文。
 * 规则对齐主流通行做法（世界信息/设定集）：
 *   1. 关键词命中，主关键词 + 次级关键词 + 逻辑（and_any / and_all / not_all / not_any）；
 *   2. 常量条目每轮必进；
 *   3. 递归：上一轮被激活的条目正文可以再触发别的条目，层数可配；
 *   4. 粘性 / 冷却 / 延迟：跨回合效果由调用方保存的 LoreState 承担，函数本身无副作用；
 *   5. 概率：按 (seed, 条目, 回合) 做确定性抽样，同一回合重跑结果一致，不吃掉可复现性；
 *   6. 预算：全局预算 + 单条上限，超出的按顺序丢弃并写进报告。
 *
 * 位置（position / depth / role）只影响排序与未来的对话式装配；当前长篇是单次生成，
 * 渲染成一个设定块插在 pinned 之后。
 */

import { estimateTokens, truncateToTokens } from './tokens.ts';

export const LOREBOOK_SCHEMA = 'novel-creator/lorebook@1';

export type LoreStrategy = 'constant' | 'selective' | 'vectorized';
export type LoreLogic = 'and_any' | 'and_all' | 'not_all' | 'not_any';
export type LoreRole = 'system' | 'assistant' | 'user';
export type LorePositionType =
  | 'before_character_definition'
  | 'after_character_definition'
  | 'before_example_messages'
  | 'after_example_messages'
  | 'before_author_note'
  | 'after_author_note'
  | 'at_depth';

/** 渲染与排序用的固定位置顺序 */
export const LORE_POSITION_ORDER: readonly LorePositionType[] = [
  'before_character_definition',
  'after_character_definition',
  'before_author_note',
  'after_author_note',
  'before_example_messages',
  'after_example_messages',
  'at_depth',
];

export const LORE_POSITION_LABELS: Record<LorePositionType, string> = {
  before_character_definition: '角色定义前',
  after_character_definition: '角色定义后',
  before_example_messages: '示例前',
  after_example_messages: '示例后',
  before_author_note: '作者注前',
  after_author_note: '作者注后',
  at_depth: '按深度插入',
};

export const LORE_LOGIC_LABELS: Record<LoreLogic, string> = {
  and_any: '次级任一',
  and_all: '次级全部',
  not_all: '次级不全',
  not_any: '次级全无',
};

export interface LorePosition {
  type: LorePositionType;
  role?: LoreRole;
  /** 仅 at_depth 有意义：插到倒数第 N 条之前 */
  depth?: number;
}

export interface LoreRecursion {
  /** 不参与递归触发（只靠关键词） */
  preventIncoming?: boolean;
  /** 不进递归池（不触发别人） */
  preventOutgoing?: boolean;
  /** 只有递归层数达到 N 才能激活 */
  delayUntil?: number;
}

export interface LoreEffect {
  /** 激活后继续保留的回合数 */
  sticky?: number;
  /** 冷却回合数（在这之前不再被关键词触发） */
  cooldown?: number;
  /** 首次命中后延迟 N 回合才真正插入 */
  delay?: number;
}

export interface LoreEntry {
  id: string;
  name: string;
  content: string;
  enabled?: boolean;
  strategy?: LoreStrategy;
  keys?: string[];
  secondaryKeys?: string[];
  logic?: LoreLogic;
  /** 扫描最近多少条文本，默认 4 */
  scanDepth?: number;
  /** 0..1，默认 1 */
  probability?: number;
  /** 同位置内的先后，越小越靠前 */
  order?: number;
  position?: LorePosition;
  recursion?: LoreRecursion;
  effect?: LoreEffect;
  group?: string;
  /** 单条 token 上限，超出截断 */
  budget?: number;
  /** 不吃全局预算（关键设定用） */
  ignoreBudget?: boolean;
}

export interface LoreState {
  /** id → 可生效到第几回合（含） */
  stickyUntil: Record<string, number>;
  /** id → 冷却到第几回合（不含） */
  cooldownUntil: Record<string, number>;
  /** id → 首次命中的回合 */
  delayFrom: Record<string, number>;
}

export function emptyLoreState(): LoreState {
  return { stickyUntil: {}, cooldownUntil: {}, delayFrom: {} };
}

export type LoreActivationReason = 'constant' | 'key' | 'recursion' | 'sticky';

export interface LoreHit {
  id: string;
  name: string;
  content: string;
  reason: LoreActivationReason;
  matched: string[];
  /** 0 = 关键词直接命中，>=1 = 递归层数 */
  level: number;
  tokens: number;
  position: LorePosition;
  order: number;
}

export type LoreSkipReason =
  | 'disabled'
  | 'cooldown'
  | 'pending'
  | 'probability'
  | 'vectorized'
  | 'recursion-gate'
  | 'budget';

export interface LoreSkip {
  id: string;
  name: string;
  reason: LoreSkipReason;
}

export interface LoreReport {
  turn: number;
  candidates: number;
  activated: number;
  tokens: number;
  budget: number;
  dropped: string[];
  skipped: LoreSkip[];
}

export interface LoreResult {
  schema: string;
  hits: LoreHit[];
  text: string;
  report: LoreReport;
  state: LoreState;
}

export interface LoreScanInput {
  /** 最近文本，时间正序；最后一条是当前回合 */
  messages: string[];
  /** 单调递增的回合号，用来算粘性/冷却/延迟 */
  turn: number;
  state?: LoreState;
}

export interface LoreOptions {
  /** 世界书总预算，默认 1200 tokens */
  budgetTokens?: number;
  /** 递归轮数，1 = 不递归 */
  recursionDepth?: number;
  /** 条目没写 scanDepth 时的默认扫描条数 */
  defaultScanDepth?: number;
  /** 概率抽样种子，默认 7 */
  seed?: number;
}

/* ---------------------------------------------------------------- 归一化 */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function asBool(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (value === 'true') return true;
    if (value === 'false') return false;
  }
  return undefined;
}

function asStringList(value: unknown): string[] {
  if (typeof value === 'string') {
    return value
      .split(/[,，、;；\n]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean);
  }
  return [];
}

const POSITION_BY_INDEX: Record<number, LorePositionType> = {
  0: 'before_character_definition',
  1: 'after_character_definition',
  2: 'before_example_messages',
  3: 'after_example_messages',
  4: 'before_author_note',
  5: 'after_author_note',
  6: 'at_depth',
  7: 'at_depth',
  8: 'at_depth',
};

function normalizePositionType(value: unknown): LorePositionType | null {
  if (typeof value === 'number') return POSITION_BY_INDEX[value] ?? null;
  const record = asRecord(value);
  if (record) return normalizePositionType(record['type']);
  if (typeof value === 'string') {
    const known = LORE_POSITION_ORDER.find((type) => type === value);
    if (known) return known;
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return POSITION_BY_INDEX[numeric] ?? null;
  }
  return null;
}

function normalizeStrategy(value: unknown): LoreStrategy | undefined {
  if (typeof value === 'string') {
    if (value === 'constant' || value === 'selective' || value === 'vectorized') return value;
  }
  return undefined;
}

/** 把酒馆世界书 / 角色卡 character_book 的条目统一成 LoreEntry */
export function normalizeLoreEntry(raw: unknown, fallbackId: string): LoreEntry | null {
  const record = asRecord(raw);
  if (!record) return null;
  const content = asString(record['content']) ?? '';
  if (content.trim() === '') return null;

  const strategyRecord = asRecord(record['strategy']);
  const recursionRecord = asRecord(record['recursion']);
  const effectRecord = asRecord(record['effect']);
  const positionRecord = asRecord(record['position']);
  const secondaryRecord = asRecord(strategyRecord?.['keys_secondary']);

  const keys = asStringList(
    strategyRecord?.['keys'] ?? record['keys'] ?? record['key'] ?? record['keywords'] ?? record['keyword'],
  );
  const secondaryKeys = asStringList(
    secondaryRecord?.['keys'] ?? record['secondaryKeys'] ?? record['keysecondary'] ?? record['keySecondary'],
  );

  const strategy =
    normalizeStrategy(strategyRecord?.['type']) ??
    normalizeStrategy(record['strategy_type']) ??
    (asBool(record['constant']) === true ? 'constant' : undefined);

  const logicRaw = secondaryRecord?.['logic'] ?? record['logic'] ?? record['selectiveLogic'];
  const logic = (['and_any', 'and_all', 'not_all', 'not_any'] as const).find((item) => item === logicRaw);

  const positionType =
    normalizePositionType(positionRecord?.['type'] ?? record['position'] ?? record['positionType']) ??
    'after_character_definition';

  const roleRaw = positionRecord?.['role'] ?? record['role'];
  const role = (['system', 'assistant', 'user'] as const).find((item) => item === roleRaw);

  const probabilityRaw = asNumber(record['probability']);
  const probability =
    probabilityRaw === undefined ? undefined : probabilityRaw > 1 ? Math.min(1, probabilityRaw / 100) : Math.max(0, probabilityRaw);

  const scanDepth = asNumber(strategyRecord?.['scan_depth'] ?? record['scanDepth'] ?? record['scan_depth']);
  const order = asNumber(positionRecord?.['order'] ?? record['order']);
  const depth = asNumber(positionRecord?.['depth'] ?? record['depth']);
  const sticky = asNumber(effectRecord?.['sticky'] ?? record['sticky']);
  const cooldown = asNumber(effectRecord?.['cooldown'] ?? record['cooldown']);
  const delay = asNumber(effectRecord?.['delay'] ?? record['delay']);
  const budget = asNumber(record['budget']);

  const entry: LoreEntry = {
    id: String(record['uid'] ?? record['id'] ?? fallbackId),
    name: (asString(record['name']) ?? asString(record['comment']) ?? '').trim() || `条目 ${fallbackId}`,
    content,
  };

  if (asBool(record['enabled']) === false || asBool(record['disable']) === true) entry.enabled = false;
  if (strategy) entry.strategy = strategy;
  if (keys.length > 0) entry.keys = keys;
  if (secondaryKeys.length > 0) entry.secondaryKeys = secondaryKeys;
  if (logic) entry.logic = logic;
  if (scanDepth !== undefined) entry.scanDepth = scanDepth;
  if (probability !== undefined) entry.probability = probability;
  if (order !== undefined) entry.order = order;
  if (depth !== undefined || role !== undefined) {
    const position: LorePosition = { type: positionType };
    if (role) position.role = role;
    if (depth !== undefined) position.depth = depth;
    entry.position = position;
  } else {
    entry.position = { type: positionType };
  }

  const recursion: LoreRecursion = {};
  const preventIncoming = asBool(
    recursionRecord?.['prevent_incoming'] ?? record['excludeRecursion'] ?? record['preventIncoming'],
  );
  const preventOutgoing = asBool(
    recursionRecord?.['prevent_outgoing'] ?? record['preventRecursion'] ?? record['preventOutgoing'],
  );
  const delayUntil = asNumber(recursionRecord?.['delay_until'] ?? record['delayUntilRecursion'] ?? record['delayUntil']);
  if (preventIncoming !== undefined) recursion.preventIncoming = preventIncoming;
  if (preventOutgoing !== undefined) recursion.preventOutgoing = preventOutgoing;
  if (delayUntil !== undefined) recursion.delayUntil = delayUntil;
  if (Object.keys(recursion).length > 0) entry.recursion = recursion;

  const effect: LoreEffect = {};
  if (sticky !== undefined) effect.sticky = sticky;
  if (cooldown !== undefined) effect.cooldown = cooldown;
  if (delay !== undefined) effect.delay = delay;
  if (Object.keys(effect).length > 0) entry.effect = effect;

  const group = asString(record['group']);
  if (group) entry.group = group;
  if (budget !== undefined) entry.budget = budget;
  const ignoreBudget = asBool(record['ignoreBudget'] ?? record['ignore_budget']);
  if (ignoreBudget !== undefined) entry.ignoreBudget = ignoreBudget;

  return entry;
}

/** 接受数组、{entries: []}、{entries: {uid: {...}}} 三种常见形态 */
export function normalizeLoreEntries(raw: unknown): LoreEntry[] {
  if (raw === null || raw === undefined) return [];
  const list: unknown[] = [];
  if (Array.isArray(raw)) {
    list.push(...raw);
  } else {
    const record = asRecord(raw);
    if (!record) return [];
    const entries = record['entries'];
    if (Array.isArray(entries)) list.push(...entries);
    else {
      const map = asRecord(entries);
      if (map) list.push(...Object.values(map));
      else list.push(record);
    }
  }
  const normalized: LoreEntry[] = [];
  list.forEach((item, index) => {
    const entry = normalizeLoreEntry(item, String(index + 1));
    if (entry) normalized.push(entry);
  });
  return normalized;
}

/* ---------------------------------------------------------------- 匹配 */

function lowerKeys(keys: string[] | undefined): string[] {
  if (!keys) return [];
  const seen = new Set<string>();
  const lowered: string[] = [];
  for (const key of keys) {
    const value = key.trim().toLowerCase();
    if (value === '' || seen.has(value)) continue;
    seen.add(value);
    lowered.push(value);
  }
  return lowered;
}

function matchKeys(entry: LoreEntry, haystack: string): string[] {
  const primary = lowerKeys(entry.keys);
  if (primary.length === 0) return [];
  const matched = primary.filter((key) => haystack.includes(key));
  if (matched.length === 0) return [];

  const secondary = lowerKeys(entry.secondaryKeys);
  if (secondary.length > 0) {
    const present = secondary.filter((key) => haystack.includes(key));
    switch (entry.logic ?? 'and_any') {
      case 'and_all':
        if (present.length !== secondary.length) return [];
        break;
      case 'not_all':
        if (present.length === secondary.length) return [];
        break;
      case 'not_any':
        if (present.length > 0) return [];
        break;
      case 'and_any':
      default:
        if (present.length === 0) return [];
        break;
    }
  }
  return matched;
}

function hash32(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function roll(seed: number, id: string, turn: number): number {
  return hash32(`${seed}|${id}|${turn}`) / 4_294_967_296;
}

const POSITION_RANK: Record<LorePositionType, number> = {
  before_character_definition: 0,
  after_character_definition: 1,
  before_author_note: 2,
  after_author_note: 3,
  before_example_messages: 4,
  after_example_messages: 5,
  at_depth: 6,
};

function compareHits(left: LoreHit, right: LoreHit): number {
  return (
    POSITION_RANK[left.position.type] - POSITION_RANK[right.position.type] ||
    (left.position.depth ?? 0) - (right.position.depth ?? 0) ||
    left.order - right.order ||
    left.name.localeCompare(right.name) ||
    left.id.localeCompare(right.id)
  );
}

/* ---------------------------------------------------------------- 求值 */

export function evaluateLorebook(
  entries: LoreEntry[],
  scan: LoreScanInput,
  options: LoreOptions = {},
): LoreResult {
  const turn = Math.floor(scan.turn);
  const budget = Math.max(0, Math.floor(options.budgetTokens ?? 1200));
  const levels = Math.max(1, Math.floor(options.recursionDepth ?? 2));
  const defaultScanDepth = Math.max(1, Math.floor(options.defaultScanDepth ?? 4));
  const seed = options.seed ?? 7;

  const previous = scan.state ?? emptyLoreState();
  const state: LoreState = {
    stickyUntil: { ...previous.stickyUntil },
    cooldownUntil: { ...previous.cooldownUntil },
    delayFrom: { ...previous.delayFrom },
  };

  const pool = entries
    .filter((entry) => entry.enabled !== false)
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => (a.entry.order ?? 0) - (b.entry.order ?? 0) || a.index - b.index)
    .map((item) => item.entry);

  const byId = new Map(pool.map((entry) => [entry.id, entry]));
  const active = new Map<string, LoreHit>();
  const skipped: LoreSkip[] = [];

  const haystackCache = new Map<number, string>();
  const windowFor = (depth: number): string => {
    const cached = haystackCache.get(depth);
    if (cached !== undefined) return cached;
    const window = scan.messages.slice(Math.max(0, scan.messages.length - depth));
    const text = window.join('\n').toLowerCase();
    haystackCache.set(depth, text);
    return text;
  };

  let levelText = '';
  for (let level = 0; level < levels; level += 1) {
    const nextLevelText: string[] = [];

    for (const entry of pool) {
      if (active.has(entry.id)) continue;

      const stickyUntil = state.stickyUntil[entry.id] ?? Number.NEGATIVE_INFINITY;
      const cooldownUntil = state.cooldownUntil[entry.id] ?? Number.NEGATIVE_INFINITY;
      const isConstant = entry.strategy === 'constant';
      const sticky = stickyUntil >= turn;

      let reason: LoreActivationReason | null = null;
      let matched: string[] = [];

      if (sticky) {
        reason = 'sticky';
      } else if (cooldownUntil > turn) {
        skipped.push({ id: entry.id, name: entry.name, reason: 'cooldown' });
        continue;
      } else if (isConstant) {
        reason = 'constant';
      } else if (entry.strategy === 'vectorized') {
        skipped.push({ id: entry.id, name: entry.name, reason: 'vectorized' });
        continue;
      } else {
        if (level > 0 && entry.recursion?.preventIncoming === true) continue;
        const gate = entry.recursion?.delayUntil ?? 0;
        if (level < gate) {
          skipped.push({ id: entry.id, name: entry.name, reason: 'recursion-gate' });
          continue;
        }

        const haystack = level === 0 ? windowFor(entry.scanDepth ?? defaultScanDepth) : `${windowFor(entry.scanDepth ?? defaultScanDepth)}\n${levelText}`;
        matched = matchKeys(entry, haystack);
        if (matched.length === 0) continue;

        const probability = entry.probability ?? 1;
        if (probability < 1 && roll(seed, entry.id, turn) >= probability) {
          skipped.push({ id: entry.id, name: entry.name, reason: 'probability' });
          continue;
        }

        const delay = entry.effect?.delay ?? 0;
        if (delay > 0) {
          const from = state.delayFrom[entry.id];
          if (from === undefined) {
            state.delayFrom[entry.id] = turn;
            skipped.push({ id: entry.id, name: entry.name, reason: 'pending' });
            continue;
          }
          if (turn - from < delay) {
            skipped.push({ id: entry.id, name: entry.name, reason: 'pending' });
            continue;
          }
        }

        reason = level === 0 ? 'key' : 'recursion';
      }

      let content = entry.content.trim();
      const cap = entry.budget;
      if (cap !== undefined && cap > 0) content = truncateToTokens(content, cap);

      active.set(entry.id, {
        id: entry.id,
        name: entry.name,
        content,
        reason,
        matched,
        level,
        tokens: estimateTokens(content),
        position: entry.position ?? { type: 'after_character_definition' },
        order: entry.order ?? 0,
      });

      if (reason === 'key' || reason === 'recursion') {
        const stickyRounds = Math.max(0, entry.effect?.sticky ?? 0);
        const cooldownRounds = Math.max(0, entry.effect?.cooldown ?? 0);
        state.stickyUntil[entry.id] = turn + stickyRounds;
        state.cooldownUntil[entry.id] = turn + stickyRounds + cooldownRounds;
      }

      if (entry.recursion?.preventOutgoing !== true) nextLevelText.push(content.toLowerCase());
    }

    levelText = nextLevelText.join('\n');
    if (levelText === '') break;
  }

  const ranked = [...active.values()].sort(compareHits);
  const hits: LoreHit[] = [];
  const dropped: string[] = [];
  let used = 0;
  for (const hit of ranked) {
    const entry = byId.get(hit.id);
    if (entry?.ignoreBudget === true) {
      hits.push(hit);
      used += hit.tokens;
      continue;
    }
    if (used + hit.tokens > budget) {
      dropped.push(hit.id);
      skipped.push({ id: hit.id, name: hit.name, reason: 'budget' });
      continue;
    }
    hits.push(hit);
    used += hit.tokens;
  }

  return {
    schema: LOREBOOK_SCHEMA,
    hits,
    text: renderLorebook(hits),
    report: {
      turn,
      candidates: pool.length,
      activated: hits.length,
      tokens: used,
      budget,
      dropped,
      skipped,
    },
    state,
  };
}

/* ---------------------------------------------------------------- 渲染 */

/** 把命中条目渲染成一个设定块；顺序 = 位置 → 深度 → order */
export function renderLorebook(hits: LoreHit[]): string {
  if (hits.length === 0) return '';
  return hits
    .map((hit) => `【${hit.name}】\n${hit.content}`)
    .join('\n\n');
}

export function describeLorebook(result: LoreResult): string {
  const counts: Record<LoreActivationReason, number> = { constant: 0, key: 0, recursion: 0, sticky: 0 };
  for (const hit of result.hits) counts[hit.reason] += 1;
  const parts = [`常量 ${counts.constant}`, `关键词 ${counts.key}`, `递归 ${counts.recursion}`, `粘性 ${counts.sticky}`];
  return `世界书 ${result.report.activated}/${result.report.candidates} 命中（${parts.join(' · ')}）· ${result.report.tokens}/${result.report.budget} tokens`;
}

/** 报告里给人看的一行：谁因为什么没进来 */
export function lorebookSkips(result: LoreResult): string[] {
  const labels: Record<LoreSkipReason, string> = {
    disabled: '已停用',
    cooldown: '冷却中',
    pending: '延迟等待',
    probability: '概率未中',
    vectorized: '向量条目暂不支持',
    'recursion-gate': '需递归触发',
    budget: '超预算',
  };
  return result.report.skipped.map((skip) => `${skip.name}：${labels[skip.reason]}`);
}
