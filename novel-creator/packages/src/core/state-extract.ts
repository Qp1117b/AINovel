/**
 * core/state-extract —— 从章节正文里抽状态事件
 *
 * 状态机的可信度来自“事件只增不改”：LLM 写成什么样都不重要，
 * 只要每条事件能被原文里的一句话举证。这里给两条路：
 *   1. 规则抽取：中文叙事常见句式，确定性、可离线、可解释（带证据句）；
 *   2. 模型抽取：`stateExtractPrompt` 让模型按同一 schema 输出，
 *      再用 `parseStateEventsJson` 校验，坏一条丢一条而不是整批失败。
 *
 * 抽取结果是候选，不是真相：调用方决定是否写入章节日志。
 */

import type { MemoryKind, StateEvent } from './memory.ts';

/** 与 memory.ts 的 MemoryKind 保持一致的运行时白名单 */
const MEMORY_KINDS: readonly MemoryKind[] = ['fact', 'relation', 'flag', 'item', 'place', 'thread', 'note'];

export const STATE_EXTRACTION_SCHEMA = 'novel-creator/state-extraction@1';
export const DEFAULT_MAX_EVENTS = 24;

export interface StateExtraction {
  schema: typeof STATE_EXTRACTION_SCHEMA;
  chapter: number;
  events: StateEvent[];
  report: {
    sentences: number;
    matched: number;
    dropped: number;
    rules: string[];
  };
}

export interface ExtractStateOptions {
  /** 章节序号，写进每条事件 */
  chapter: number;
  /** 已知的键，用来把「他/她」这类指代接回上一句的主语 */
  knownKeys?: string[];
  maxEvents?: number;
  now?: number;
}

interface Rule {
  id: string;
  kind: MemoryKind;
  pattern: RegExp;
  build: (match: RegExpExecArray, sentence: string, known: string[]) => { key: string; value: string } | null;
}

const NAME = '([\\u4e00-\\u9fa5]{2,4})';
const OTHER = '([\\u4e00-\\u9fa5]{2,6})';

/** 规则按“具体 → 泛化”排，先命中先得，同句同键只留一条 */
const RULES: Rule[] = [
  {
    id: 'death',
    kind: 'fact',
    // 允许主语和“死了”之间隔一小段动作（“林风在石碑前倒下，死了”），
    // 但不跨句，也不跨“说/问/想起/如果”这类转述与虚拟语气。
    pattern: new RegExp(
      `${NAME}(?:(?![。！？；\\n]|说|问|喊|道|想起|梦见|如果|假如)[^。！？；\\n]){0,10}(?:死了|身亡|断气|咽气|阵亡|殒命)`,
    ),
    build: (match, sentence, known) => ({ key: nearestKnownKey(sentence, known) ?? match[1]!, value: '死亡' }),
  },
  {
    id: 'injury',
    kind: 'fact',
    pattern: new RegExp(`${NAME}(?:受伤|重伤|中毒|失忆|失明|被诅咒|废了修为)`),
    build: (match) => ({ key: match[1]!, value: match[0]!.replace(match[1]!, '').trim() || '受伤' }),
  },
  {
    id: 'recover',
    kind: 'fact',
    pattern: new RegExp(`${NAME}(?:痊愈|醒了|恢复如初|解了毒)`),
    build: (match) => ({ key: match[1]!, value: '恢复' }),
  },
  {
    id: 'acquire',
    kind: 'item',
    pattern: new RegExp(`${NAME}(?:接过|拿到|收下|捡起|夺过|收起了?)(?:了)?([\\u4e00-\\u9fa5]{1,8})`),
    build: (match) => ({ key: match[2]!, value: `在${match[1]}手上` }),
  },
  {
    id: 'lose',
    kind: 'item',
    pattern: new RegExp(`${OTHER}(?:碎了|被夺走|丢了|不见了|被烧了)`),
    build: (match) => ({ key: match[1]!, value: '遗失' }),
  },
  {
    id: 'move',
    kind: 'place',
    pattern: new RegExp(`${NAME}(?:来到|走进|踏入|抵达|回到|赶往)([\\u4e00-\\u9fa5]{2,8})`),
    build: (match) => ({ key: match[1]!, value: match[2]! }),
  },
  {
    id: 'relation',
    kind: 'relation',
    pattern: new RegExp(`${NAME}(?:与|和)([\\u4e00-\\u9fa5]{2,4})(?:决裂|结盟|反目|和解|成亲|订婚)`),
    build: (match) => {
      const verb = /决裂|反目/.test(match[0]) ? '决裂' : /结盟/.test(match[0]) ? '结盟' : /成亲|订婚/.test(match[0]) ? '成亲' : '和解';
      return { key: `${match[1]}↔${match[2]}`, value: verb };
    },
  },
  {
    id: 'thread',
    kind: 'thread',
    pattern: /(?:伏笔|未解之谜|线索)[:：]\s*([^\n。！？]{2,30})/,
    build: (match) => ({ key: match[1]!.slice(0, 12), value: match[1]! }),
  },
  {
    id: 'thread-close',
    kind: 'thread',
    pattern: /(?:伏笔回收|真相大白)[:：]\s*([^\n。！？]{2,30})/,
    build: (match) => ({ key: match[1]!.slice(0, 12), value: '已回收' }),
  },
];

const CLOSED_RULES = new Set(['thread-close']);

const DEATH_VERBS = /死了|身亡|断气|咽气|阵亡|殒命/;

/**
 * 死亡句里主语常被一串动作隔开（“林风在石碑前倒下，死了”），
 * 贪婪的名字捕获会吞成“林风在石”。这里优先用已知实体反查：
 * 取动词前 14 字窗口里最靠后的已知名，命中就信它。
 */
function nearestKnownKey(sentence: string, known: string[]): string | null {
  if (known.length === 0) return null;
  const verbIndex = sentence.search(DEATH_VERBS);
  if (verbIndex <= 0) return null;
  const window = sentence.slice(Math.max(0, verbIndex - 14), verbIndex);
  let best: string | null = null;
  let bestIndex = -1;
  for (const key of known) {
    if (key.length < 2) continue;
    const index = window.lastIndexOf(key);
    if (index > bestIndex) {
      best = key;
      bestIndex = index;
    }
  }
  return best;
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[。！？!?；;\n])/)
    .map((item) => item.trim())
    .filter((item) => item.length >= 2);
}

function eventId(chapter: number, index: number): string {
  return `ev-${chapter}-${index}`;
}

/**
 * 规则抽取。同一句里同一条规则只取第一处，跨句按 (kind,key,value) 去重；
 * 超过 maxEvents 的按出现顺序截断并记 dropped。
 */
export function extractStateEvents(text: string, options: ExtractStateOptions): StateExtraction {
  const chapter = options.chapter;
  const maxEvents = options.maxEvents ?? DEFAULT_MAX_EVENTS;
  const sentences = splitSentences(text);
  const knownKeys = (options.knownKeys ?? []).filter((key) => key.length >= 2);
  const seen = new Set<string>();
  const events: StateEvent[] = [];
  const rules: string[] = [];
  let matched = 0;
  let dropped = 0;

  for (const sentence of sentences) {
    for (const rule of RULES) {
      const match = rule.pattern.exec(sentence);
      if (!match) continue;
      const built = rule.build(match, sentence, knownKeys);
      if (!built) continue;
      const key = built.key.trim();
      const value = built.value.trim();
      if (!key || !value) continue;
      const signature = `${rule.kind}|${key}|${value}`;
      if (seen.has(signature)) continue;
      seen.add(signature);
      matched += 1;
      if (!rules.includes(rule.id)) rules.push(rule.id);
      if (events.length >= maxEvents) {
        dropped += 1;
        continue;
      }
      events.push({
        id: eventId(chapter, events.length + 1),
        chapter,
        kind: rule.kind,
        key,
        value,
        ...(CLOSED_RULES.has(rule.id) ? { closed: true } : {}),
        ...(options.now ? { at: options.now } : {}),
        source: 'extract',
      });
    }
  }

  return {
    schema: STATE_EXTRACTION_SCHEMA,
    chapter,
    events,
    report: { sentences: sentences.length, matched, dropped, rules },
  };
}

/** 追加合流：同章同键同值视为重复，保留先来的那条 */
export function mergeStateEvents(existing: StateEvent[], incoming: StateEvent[]): StateEvent[] {
  const seen = new Set(existing.map((event) => `${event.chapter}|${event.kind}|${event.key}|${event.value}`));
  const merged = [...existing];
  for (const event of incoming) {
    const signature = `${event.chapter}|${event.kind}|${event.key}|${event.value}`;
    if (seen.has(signature)) continue;
    seen.add(signature);
    merged.push(event);
  }
  return merged;
}

function pickJsonArray(raw: string): string {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  const body = fenced?.[1] ?? raw;
  const start = body.indexOf('[');
  const end = body.lastIndexOf(']');
  if (start >= 0 && end > start) return body.slice(start, end + 1);
  return body.trim();
}

/**
 * 解析模型输出的事件 JSON。单条坏数据只丢这一条，并在 warnings 里说明；
 * 整批不是数组才抛错。
 */
export function parseStateEventsJson(raw: string, options: { chapter: number; now?: number } = { chapter: 0 }): {
  events: StateEvent[];
  warnings: string[];
} {
  const parsed: unknown = JSON.parse(pickJsonArray(raw));
  if (!Array.isArray(parsed)) throw new Error('状态事件 JSON 不是数组');
  const warnings: string[] = [];
  const events: StateEvent[] = [];
  parsed.forEach((item, index) => {
    if (!item || typeof item !== 'object') {
      warnings.push(`第 ${index + 1} 条不是对象`);
      return;
    }
    const record = item as Record<string, unknown>;
    const kind = record['kind'];
    const key = record['key'];
    const value = record['value'];
    if (typeof kind !== 'string' || !MEMORY_KINDS.includes(kind as MemoryKind)) {
      warnings.push(`第 ${index + 1} 条 kind 非法：${String(kind)}`);
      return;
    }
    if (typeof key !== 'string' || !key.trim() || typeof value !== 'string' || !value.trim()) {
      warnings.push(`第 ${index + 1} 条缺 key/value`);
      return;
    }
    const chapter = typeof record['chapter'] === 'number' ? record['chapter'] : options.chapter;
    events.push({
      id: typeof record['id'] === 'string' ? record['id'] : eventId(chapter, events.length + 1),
      chapter,
      kind: kind as MemoryKind,
      key: key.trim(),
      value: value.trim(),
      ...(record['closed'] === true ? { closed: true } : {}),
      ...(typeof record['previous'] === 'string' ? { previous: record['previous'] } : {}),
      ...(options.now ? { at: options.now } : {}),
      source: 'extract',
    });
  });
  return { events, warnings };
}

/** 给模型抽取用的提示词：只要事件，不要复述正文 */
export function stateExtractPrompt(text: string, options: { chapter: number; knownKeys?: string[] }): {
  system: string;
  user: string;
} {
  const kinds = MEMORY_KINDS.join(' / ');
  const known = options.knownKeys?.length ? `已知实体：${options.knownKeys.join('、')}。` : '';
  return {
    system: [
      '你是长篇小说的状态记录员，只输出 JSON 数组，不要解释。',
      `事件 kind 只能是：${kinds}。`,
      '每条形如 {"kind":"fact","key":"林风","value":"死亡"}；',
      'key 用稳定实体名（人物/物品/地点/关系用「A↔B」），value 用最短可判定的短语。',
      '只记录正文里已经发生、且能指出原句的变化；推测、假设、回忆不记。',
      '没有变化就输出 []。',
    ].join('\n'),
    user: `${known}第 ${options.chapter} 章正文：\n\n${text}`,
  };
}
