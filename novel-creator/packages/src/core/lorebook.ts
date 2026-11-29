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
/**
 * 触发时机（对齐酒馆 1.12+ 的 triggers）：normal 每轮都扫，continue 续写时扫，
 * rewrite 重写/重生成时扫；impersonate / swipe / quiet 在故事流水线里暂无对应场景，
 * 只做字段保真，不参与激活。
 */
export type LoreTrigger = 'normal' | 'continue' | 'rewrite' | 'impersonate' | 'swipe' | 'regenerate' | 'quiet';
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

export interface LoreCharacterFilter {
  /** 只在这些角色下生效 */
  names?: string[];
  /** 只在这些标签的角色下生效 */
  tags?: string[];
  /** true = 反向排除：命中的角色不生效 */
  exclude?: boolean;
}

export type LoreGroupScoring = 'off' | 'weight' | 'score';

/** 项目级世界书默认值：面板改一次，预览与真实注入一起生效 */
export interface LoreSettings {
  /** 关键词全空的 selective 也走 BM25 兜底，默认关 */
  keywordFallback?: boolean;
  /** 向量条目在没有 embedding 时的 BM25 兜底，默认开 */
  vectorFallback?: boolean;
  /** BM25 归一化分阈值，默认 0.2 */
  vectorThreshold?: number;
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
  /** 同组权重（默认 100），只在 group 生效 */
  groupWeight?: number;
  /** 同组只取一条的策略：off=不分组 / weight=按权重确定性抽取 / score=按命中质量 */
  groupScoring?: LoreGroupScoring;
  /** 该条目强制压过同组其它条目 */
  groupOverride?: boolean;
  /** 关键词大小写敏感（默认不敏感） */
  caseSensitive?: boolean;
  /** 关键词按整词匹配；只对 ASCII 词生效，中文仍按包含判断 */
  wholeWords?: boolean;
  /** 按角色/标签过滤 */
  characterFilter?: LoreCharacterFilter;
  /** 生效的触发时机；空 = 所有时机。normal 表示不限 */
  triggers?: LoreTrigger[];
  /** 单条 token 上限，超出截断 */
  budget?: number;
  /** 不吃全局预算（关键设定用） */
  ignoreBudget?: boolean;
  /** 导入时认不出的原始字段，导出原样带回 */
  extensions?: Record<string, unknown>;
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

export type LoreActivationReason = 'constant' | 'key' | 'recursion' | 'sticky' | 'vector' | 'fallback';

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
  | 'character'
  | 'trigger'
  | 'group'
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
  /** 当前角色卡：给了才做 characterFilter 判断 */
  character?: { name: string; tags: string[] };
  /** 本次扫描对应哪个触发时机，默认 normal */
  mode?: LoreTrigger;
  /** 向量条目在没有 embedding 时的兜底：本地 BM25 词面检索，默认开 */
  vectorFallback?: boolean;
  /** 关键词全空的 selective 条目也走 BM25 兜底，默认关（避免“没写关键词却意外命中”） */
  keywordFallback?: boolean;
  /** 兜底命中阈值（0..1），默认 0.2 */
  vectorThreshold?: number;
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

/** 酒馆 World Info 的 position 数字语义：0/1 角色定义前后，2/3 作者注上下，4 深度，5/6 示例上下 */
const POSITION_BY_INDEX: Record<number, LorePositionType> = {
  0: 'before_character_definition',
  1: 'after_character_definition',
  2: 'before_author_note',
  3: 'after_author_note',
  4: 'at_depth',
  5: 'before_example_messages',
  6: 'after_example_messages',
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
  const extensionsRecord = asRecord(record['extensions']);
  const recursionRecord =
    asRecord(record['recursion']) ?? asRecord(extensionsRecord?.['recursion']);
  const effectRecord = asRecord(record['effect']) ?? asRecord(extensionsRecord?.['effect']);
  const positionRecord = asRecord(record['position']);
  const secondaryRecord = asRecord(strategyRecord?.['keys_secondary']);

  const keys = asStringList(
    strategyRecord?.['keys'] ?? record['keys'] ?? record['key'] ?? record['keywords'] ?? record['keyword'],
  );
  const secondaryKeys = asStringList(
    secondaryRecord?.['keys'] ??
      record['secondaryKeys'] ??
      record['keysecondary'] ??
      record['keySecondary'] ??
      record['secondary_keys'],
  );

  const strategy =
    normalizeStrategy(strategyRecord?.['type']) ??
    normalizeStrategy(record['strategy_type']) ??
    (asBool(record['constant']) === true ? 'constant' : undefined);

  const logicRaw =
    secondaryRecord?.['logic'] ?? record['logic'] ?? record['selectiveLogic'] ?? extensionsRecord?.['logic'];
  const logicByInt = ['and_any', 'not_all', 'not_any', 'and_all'] as const;
  const logic =
    typeof logicRaw === 'number'
      ? logicByInt[logicRaw]
      : (['and_any', 'and_all', 'not_all', 'not_any'] as const).find((item) => item === logicRaw);

  const positionType =
    normalizePositionType(positionRecord?.['type'] ?? record['position'] ?? record['positionType']) ??
    'after_character_definition';

  const roleRaw = positionRecord?.['role'] ?? record['role'];
  const roleByInt = ['system', 'user', 'assistant'] as const;
  const role =
    typeof roleRaw === 'number'
      ? roleByInt[roleRaw]
      : (['system', 'assistant', 'user'] as const).find((item) => item === roleRaw);

  const probabilityRaw = asNumber(record['probability'] ?? extensionsRecord?.['probability']);
  const probability =
    probabilityRaw === undefined ? undefined : probabilityRaw > 1 ? Math.min(1, probabilityRaw / 100) : Math.max(0, probabilityRaw);

  const scanDepth = asNumber(
    strategyRecord?.['scan_depth'] ?? record['scanDepth'] ?? record['scan_depth'] ?? extensionsRecord?.['scanDepth'],
  );
  const order = asNumber(
    positionRecord?.['order'] ??
      record['order'] ??
      record['insertion_order'] ??
      record['insertionOrder'] ??
      record['priority'],
  );
  const depth = asNumber(positionRecord?.['depth'] ?? record['depth']);
  const sticky = asNumber(effectRecord?.['sticky'] ?? record['sticky']);
  const cooldown = asNumber(effectRecord?.['cooldown'] ?? record['cooldown']);
  const delay = asNumber(effectRecord?.['delay'] ?? record['delay']);
  const budget = asNumber(record['budget'] ?? extensionsRecord?.['budget']);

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

  const group = asString(record['group'] ?? extensionsRecord?.['group']);
  if (group) entry.group = group;
  if (budget !== undefined) entry.budget = budget;
  const ignoreBudget = asBool(
    record['ignoreBudget'] ?? record['ignore_budget'] ?? extensionsRecord?.['ignoreBudget'],
  );
  if (ignoreBudget !== undefined) entry.ignoreBudget = ignoreBudget;

  const groupWeight = asNumber(
    record['groupWeight'] ?? record['group_weight'] ?? extensionsRecord?.['groupWeight'],
  );
  if (groupWeight !== undefined) entry.groupWeight = groupWeight;
  const groupOverride = asBool(
    record['groupOverride'] ?? record['group_override'] ?? extensionsRecord?.['groupOverride'],
  );
  if (groupOverride !== undefined) entry.groupOverride = groupOverride;
  const useGroupScoring = asBool(record['useGroupScoring'] ?? record['use_group_scoring']);
  const groupScoringRaw = asString(
    record['groupScoring'] ?? record['group_scoring'] ?? extensionsRecord?.['groupScoring'],
  );
  const groupScoring = (['off', 'weight', 'score'] as const).find(
    (item) => item === (groupScoringRaw ?? (useGroupScoring === true ? 'score' : undefined)),
  );
  if (groupScoring) entry.groupScoring = groupScoring;

  const caseSensitive = asBool(record['caseSensitive'] ?? record['case_sensitive']);
  if (caseSensitive !== undefined) entry.caseSensitive = caseSensitive;
  const wholeWords = asBool(record['matchWholeWords'] ?? record['wholeWords'] ?? record['match_whole_words']);
  if (wholeWords !== undefined) entry.wholeWords = wholeWords;

  const filterRecord = asRecord(
    record['characterFilter'] ?? record['character_filter'] ?? extensionsRecord?.['characterFilter'],
  );
  if (filterRecord) {
    const filter: LoreCharacterFilter = {};
    const names = asStringList(filterRecord['names'] ?? filterRecord['name']);
    const tags = asStringList(filterRecord['tags'] ?? filterRecord['tag']);
    if (names.length > 0) filter.names = names;
    if (tags.length > 0) filter.tags = tags;
    const exclude = asBool(filterRecord['exclude'] ?? filterRecord['isExclude']);
    if (exclude !== undefined) filter.exclude = exclude;
    if (Object.keys(filter).length > 0) entry.characterFilter = filter;
  }

  const extensions = extensionsRecord;
  if (extensions) entry.extensions = extensions;

  const triggersRaw = record['triggers'] ?? extensionsRecord?.['triggers'];
  const triggerMap = asRecord(triggersRaw);
  const triggerValues: unknown[] = Array.isArray(triggersRaw)
    ? triggersRaw
    : typeof triggersRaw === 'string'
      ? triggersRaw.split(/[,，\s]+/)
      : triggerMap
        ? Object.entries(triggerMap)
            .filter(([, enabled]) => enabled === true)
            .map(([key]) => key)
        : [];
  const triggers = triggerValues.filter(
    (item): item is LoreTrigger =>
      typeof item === 'string' &&
      (['normal', 'continue', 'rewrite', 'impersonate', 'swipe', 'regenerate', 'quiet'] as const).includes(
        item as LoreTrigger,
      ),
  );
  if (triggers.length > 0) entry.triggers = [...new Set(triggers)];

  // 内核自有字段导出时落在 extensions 里，导入时优先读顶层、再回退 extensions
  const budgetFromExt = extensions ? asNumber(extensions['budget']) : undefined;
  if (entry.budget === undefined && budgetFromExt !== undefined) entry.budget = budgetFromExt;
  const ignoreFromExt = extensions ? asBool(extensions['ignoreBudget']) : undefined;
  if (entry.ignoreBudget === undefined && ignoreFromExt !== undefined) entry.ignoreBudget = ignoreFromExt;
  if (entry.groupScoring === undefined && extensions) {
    const scoringExt = asString(extensions['groupScoring']);
    const known = (['off', 'weight', 'score'] as const).find((item) => item === scoringExt);
    if (known) entry.groupScoring = known;
  }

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

function lowerKeys(keys: string[] | undefined, caseSensitive: boolean): string[] {
  if (!keys) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const key of keys) {
    const trimmed = key.trim();
    if (trimmed === '') continue;
    const value = caseSensitive ? trimmed : trimmed.toLowerCase();
    if (seen.has(value)) continue;
    seen.add(value);
    normalized.push(value);
  }
  return normalized;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 整词匹配只对 ASCII 词有意义；中文没有词边界，退回包含判断 */
function asciiWord(key: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9 _'-]*$/.test(key) && /[A-Za-z]/.test(key);
}

function matchOne(entry: LoreEntry, key: string, haystack: string): boolean {
  if (entry.wholeWords === true && asciiWord(key)) {
    const flags = entry.caseSensitive === true ? '' : 'i';
    return new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(key)}(?![A-Za-z0-9_])`, flags).test(haystack);
  }
  return haystack.includes(key);
}

function matchKeys(entry: LoreEntry, haystack: string): string[] {
  const caseSensitive = entry.caseSensitive === true;
  const primary = lowerKeys(entry.keys, caseSensitive);
  if (primary.length === 0) return [];
  const matched = primary.filter((key) => matchOne(entry, key, haystack));
  if (matched.length === 0) return [];

  const secondary = lowerKeys(entry.secondaryKeys, caseSensitive);
  if (secondary.length > 0) {
    const present = secondary.filter((key) => matchOne(entry, key, haystack));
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

/* ---------------------------------------------------------------- 同组择一 */

/**
 * 同组只留一条（对齐酒馆的 group / group_weight / use_group_scoring）。
 * - scoring = off：不折叠，全部保留（旧行为）
 * - scoring = weight：按 groupWeight 做确定性加权抽样（同 seed + 同回合结果一致）
 * - scoring = score：命中关键词更多者优先，其次更长的正文、再按权重
 * groupOverride = true 的条目直接压过同组。
 */
function collapseGroups(
  hits: LoreHit[],
  byId: Map<string, LoreEntry>,
  seed: number,
  turn: number,
  skipped: LoreSkip[],
): LoreHit[] {
  const groups = new Map<string, LoreHit[]>();
  const loose: LoreHit[] = [];
  for (const hit of hits) {
    const entry = byId.get(hit.id);
    if (!entry?.group) {
      loose.push(hit);
      continue;
    }
    const list = groups.get(entry.group) ?? [];
    list.push(hit);
    groups.set(entry.group, list);
  }

  const kept: LoreHit[] = [];
  for (const [group, members] of groups) {
    if (members.length === 1) {
      kept.push(members[0]!);
      continue;
    }
    const entryOf = (hit: LoreHit): LoreEntry => byId.get(hit.id)!;
    const scoring = members.map(entryOf).find((entry) => entry.groupScoring)?.groupScoring ?? 'weight';
    if (scoring === 'off') {
      kept.push(...members);
      continue;
    }

    const override = members.find((hit) => entryOf(hit).groupOverride === true);
    let winner: LoreHit;
    if (override) {
      winner = override;
    } else if (scoring === 'score') {
      winner = [...members].sort(
        (left, right) =>
          right.matched.length - left.matched.length ||
          right.tokens - left.tokens ||
          (entryOf(right).groupWeight ?? 100) - (entryOf(left).groupWeight ?? 100) ||
          left.id.localeCompare(right.id),
      )[0]!;
    } else {
      const weights = members.map((hit) => Math.max(0, entryOf(hit).groupWeight ?? 100));
      const total = weights.reduce((sum, value) => sum + value, 0);
      if (total <= 0) {
        winner = members[0]!;
      } else {
        let target = (hash32(`${seed}|${group}|${turn}`) / 4_294_967_296) * total;
        winner = members[members.length - 1]!;
        for (let index = 0; index < members.length; index += 1) {
          target -= weights[index]!;
          if (target < 0) {
            winner = members[index]!;
            break;
          }
        }
      }
    }

    kept.push(winner);
    for (const hit of members) {
      if (hit !== winner) skipped.push({ id: hit.id, name: hit.name, reason: 'group' });
    }
  }

  return [...loose, ...kept].sort(compareHits);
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

/* ------------------------------------------------- 向量条目的本地兜底（BM25） */

/** 中文按二字滑窗、英文按词切；够用且不引入依赖 */
function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const latin = lower.match(/[a-z0-9_]{2,}/g) ?? [];
  const cjk = lower.match(/[\u4e00-\u9fff]+/g) ?? [];
  const grams: string[] = [];
  for (const chunk of cjk) {
    if (chunk.length === 1) grams.push(chunk);
    for (let index = 0; index < chunk.length - 1; index += 1) grams.push(chunk.slice(index, index + 2));
  }
  return [...latin, ...grams];
}

/**
 * 没有 embedding 通道时的降级：对 vectorized 条目用 BM25 词面相似度兜底。
 * 返回 0..1 的归一化分（命中查询词的比例 × IDF 权重），阈值默认 0.2。
 */
function bm25Scores(docs: string[], query: string): number[] {
  const queryTokens = [...new Set(tokenize(query))];
  if (queryTokens.length === 0) return docs.map(() => 0);

  const docTokens = docs.map((doc) => tokenize(doc));
  const avgLength = docTokens.reduce((sum, tokens) => sum + tokens.length, 0) / Math.max(1, docTokens.length);
  const docFreq = new Map<string, number>();
  for (const token of queryTokens) {
    let count = 0;
    for (const tokens of docTokens) if (tokens.includes(token)) count += 1;
    docFreq.set(token, count);
  }

  const k1 = 1.2;
  const b = 0.75;
  const total = docs.length;
  return docTokens.map((tokens) => {
    let score = 0;
    for (const token of queryTokens) {
      const tf = tokens.filter((item) => item === token).length;
      if (tf === 0) continue;
      const df = docFreq.get(token) ?? 0;
      const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * tokens.length) / Math.max(1, avgLength))));
    }
    return score;
  });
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
    const text = window.join('\n');
    haystackCache.set(depth, text);
    return text;
  };

  const speaker = options.character ?? null;
  const blockedByCharacter = (entry: LoreEntry): boolean => {
    const filter = entry.characterFilter;
    if (!filter) return false;
    if (!speaker) return filter.exclude !== true && ((filter.names?.length ?? 0) + (filter.tags?.length ?? 0) > 0);
    const nameHit = (filter.names ?? []).some((name) => name === speaker.name);
    const tagHit = (filter.tags ?? []).some((tag) => speaker.tags.includes(tag));
    const matched = nameHit || tagHit;
    return filter.exclude === true ? matched : !matched;
  };

  const mode = options.mode ?? 'normal';
  const triggerBlocked = (entry: LoreEntry): boolean => {
    const triggers = entry.triggers;
    if (!triggers || triggers.length === 0) return false;
    if (triggers.includes('normal')) return false;
    if (triggers.includes(mode)) return false;
    if (mode === 'rewrite' && triggers.includes('regenerate')) return false;
    return true;
  };

  // 向量条目没有 embedding 时用 BM25 兜底；keywordFallback 打开时，关键词全空的 selective 也一起算
  const vectorScores = new Map<string, number>();
  const fallbackCandidates = pool.filter(
    (entry) =>
      entry.strategy === 'vectorized' ||
      (options.keywordFallback === true && entry.strategy !== 'constant' && (entry.keys?.length ?? 0) === 0),
  );
  if (fallbackCandidates.length > 0) {
    const query = scan.messages.join('\n');
    const scores = bm25Scores(
      fallbackCandidates.map((entry) => `${entry.name}\n${entry.keys?.join(' ') ?? ''}\n${entry.content}`),
      query,
    );
    const max = Math.max(...scores, 0);
    fallbackCandidates.forEach((entry, index) => {
      const raw = scores[index] ?? 0;
      vectorScores.set(entry.id, max > 0 ? raw / max : 0);
    });
  }
  const vectorThreshold = options.vectorThreshold ?? 0.2;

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
      } else if (triggerBlocked(entry)) {
        skipped.push({ id: entry.id, name: entry.name, reason: 'trigger' });
        continue;
      } else if (isConstant) {
        reason = 'constant';
      } else if (entry.strategy === 'vectorized') {
        const score = vectorScores.get(entry.id) ?? 0;
        if (options.vectorFallback === false || score < vectorThreshold) {
          skipped.push({ id: entry.id, name: entry.name, reason: 'vectorized' });
          continue;
        }
        reason = 'vector';
        matched = [`bm25:${score.toFixed(2)}`];
      } else if ((entry.keys?.length ?? 0) === 0) {
        // 没写关键词的 selective：只在 keywordFallback 打开时按词面相关度兜底
        const score = vectorScores.get(entry.id) ?? 0;
        if (options.keywordFallback !== true || score < vectorThreshold) continue;
        reason = 'fallback';
        matched = [`bm25:${score.toFixed(2)}`];
      } else {
        if (level > 0 && entry.recursion?.preventIncoming === true) continue;
        if (blockedByCharacter(entry)) {
          skipped.push({ id: entry.id, name: entry.name, reason: 'character' });
          continue;
        }
        const gate = entry.recursion?.delayUntil ?? 0;
        if (level < gate) {
          skipped.push({ id: entry.id, name: entry.name, reason: 'recursion-gate' });
          continue;
        }

        const raw = level === 0 ? windowFor(entry.scanDepth ?? defaultScanDepth) : `${windowFor(entry.scanDepth ?? defaultScanDepth)}\n${levelText}`;
        const haystack = entry.caseSensitive === true ? raw : raw.toLowerCase();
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

      if (reason === 'key' || reason === 'recursion' || reason === 'vector' || reason === 'fallback') {
        const stickyRounds = Math.max(0, entry.effect?.sticky ?? 0);
        const cooldownRounds = Math.max(0, entry.effect?.cooldown ?? 0);
        state.stickyUntil[entry.id] = turn + stickyRounds;
        state.cooldownUntil[entry.id] = turn + stickyRounds + cooldownRounds;
      }

      if (entry.recursion?.preventOutgoing !== true) nextLevelText.push(content);
    }

    levelText = nextLevelText.join('\n');
    if (levelText === '') break;
  }

  const ranked = collapseGroups([...active.values()].sort(compareHits), byId, seed, turn, skipped);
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

export const LORE_EXPLAIN_SCHEMA = 'novel-creator/lorebook-explain@1';

export type LoreExplainStatus = 'hit' | 'skip' | 'no-match';

export interface LoreExplainRow {
  id: string;
  name: string;
  status: LoreExplainStatus;
  /** hit 时是激活原因；skip 时是跳过原因；no-match 表示关键词没命中 */
  reason: LoreActivationReason | LoreSkipReason | 'no-match';
  matched: string[];
  tokens: number;
  level: number;
}

export interface LoreExplain {
  schema: string;
  rows: LoreExplainRow[];
  report: LoreReport;
  text: string;
}

/**
 * 调试用：把「每条设定为什么进 / 为什么没进」摊平。
 * evaluateLorebook 只记“被跳过”的原因，没命中关键词的条目根本不出现在报告里；
 * 面板要展示全量条目，所以这里补一个 no-match 状态。
 */
export function explainLorebook(
  entries: LoreEntry[],
  scan: LoreScanInput,
  options: LoreOptions = {},
): LoreExplain {
  const result = evaluateLorebook(entries, scan, options);
  const hitById = new Map(result.hits.map((hit) => [hit.id, hit]));
  const skipById = new Map<string, LoreSkip>();
  for (const skip of result.report.skipped) {
    if (!skipById.has(skip.id)) skipById.set(skip.id, skip);
  }

  const rows: LoreExplainRow[] = entries.map((entry) => {
    const hit = hitById.get(entry.id);
    if (hit) {
      return {
        id: entry.id,
        name: entry.name,
        status: 'hit',
        reason: hit.reason,
        matched: hit.matched,
        tokens: hit.tokens,
        level: hit.level,
      };
    }
    const skip = skipById.get(entry.id);
    if (skip) {
      return { id: entry.id, name: entry.name, status: 'skip', reason: skip.reason, matched: [], tokens: 0, level: 0 };
    }
    return { id: entry.id, name: entry.name, status: 'no-match', reason: 'no-match', matched: [], tokens: 0, level: 0 };
  });

  return { schema: LORE_EXPLAIN_SCHEMA, rows, report: result.report, text: result.text };
}

export function describeLorebook(result: LoreResult): string {  const counts: Record<LoreActivationReason, number> = {
    constant: 0,
    key: 0,
    recursion: 0,
    sticky: 0,
    vector: 0,
    fallback: 0,
  };
  for (const hit of result.hits) counts[hit.reason] += 1;
  const parts = [
    `常量 ${counts.constant}`,
    `关键词 ${counts.key}`,
    `递归 ${counts.recursion}`,
    `粘性 ${counts.sticky}`,
    `向量兜底 ${counts.vector}`,
    `关键词兜底 ${counts.fallback}`,
  ];
  return `世界书 ${result.report.activated}/${result.report.candidates} 命中（${parts.join(' · ')}）· ${result.report.tokens}/${result.report.budget} tokens`;
}

/** 报告里给人看的一行：谁因为什么没进来 */
export function lorebookSkips(result: LoreResult): string[] {
  const labels: Record<LoreSkipReason, string> = {
    disabled: '已停用',
    cooldown: '冷却中',
    pending: '延迟等待',
    probability: '概率未中',
    vectorized: '向量条目未达阈值',
    'recursion-gate': '需递归触发',
    character: '角色过滤未命中',
    trigger: '触发时机不符',
    group: '同组未选中',
    budget: '超预算',
  };
  return result.report.skipped.map((skip) => `${skip.name}：${labels[skip.reason]}`);
}
