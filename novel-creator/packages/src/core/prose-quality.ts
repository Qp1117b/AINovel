/**
 * core/prose-quality —— 不看模型、只看文本的确定性质量指标
 *
 * 形态审校负责“要素是否齐”，这里补“文字本身是否像成品”：
 *   - 句子节奏：平均句长、超长句占比
 *   - 重复：完全重复的句子占比
 *   - 对白密度：引号内文字占正文的比例（Galgame 的关键项）
 *   - 占位文本：TODO / 待补 / 空场景提示
 *
 * 所有指标都是可解释、可复现的，不替代模型审校，也不假装判断文学性。
 */

export interface ProseMetrics {
  chars: number;
  sentences: number;
  paragraphs: number;
  avgSentenceChars: number;
  maxSentenceChars: number;
  longSentenceRatio: number;
  duplicateSentenceRatio: number;
  dialogueRatio: number;
  placeholder: boolean;
}

const PLACEHOLDER_PATTERN = /(?:TODO|TBD|待补|待完善|未完成|占位|本场景还没有正文|placeholder)/i;
const SENTENCE_BREAK = /[。！？!?…]+|\n+/;
const DIALOGUE_PATTERN = /“([^”]*)”|「([^」]*)」|"([^"]*)"/g;
const NORMALIZE_PATTERN = /[\s，,、；;：:。！？!?…“”「」"'（）()【】\[\]]/g;

function ratio(part: number, total: number): number {
  return total > 0 ? Math.min(1, part / total) : 0;
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function textLength(value: string): number {
  return value.replace(/\s/g, '').length;
}

function dialogueChars(text: string): number {
  let total = 0;
  for (const match of text.matchAll(DIALOGUE_PATTERN)) {
    const body = match[1] ?? match[2] ?? match[3] ?? '';
    total += textLength(body);
  }
  return total;
}

export function containsPlaceholder(text: string): boolean {
  return PLACEHOLDER_PATTERN.test(text);
}

export function analyzeProse(text: string): ProseMetrics {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const chars = textLength(normalized);
  const paragraphs = normalized.split(/\n+/).map((part) => part.trim()).filter(Boolean).length;

  const rawSentences = normalized
    .split(SENTENCE_BREAK)
    .map((part) => part.trim())
    .filter(Boolean);
  const sentences = rawSentences.length > 0 ? rawSentences.length : chars > 0 ? 1 : 0;
  const sentenceLengths = rawSentences.map(textLength).filter((length) => length > 0);
  const sum = sentenceLengths.reduce((total, length) => total + length, 0);
  const avgSentenceChars = sentences > 0 ? round(sum / sentences, 1) : 0;
  const maxSentenceChars = sentenceLengths.length > 0 ? Math.max(...sentenceLengths) : 0;
  const longSentenceRatio = ratio(sentenceLengths.filter((length) => length > 45).length, sentences);

  const normalizedSentences = rawSentences
    .map((sentence) => sentence.replace(NORMALIZE_PATTERN, ''))
    .filter((sentence) => sentence.length >= 4);
  const seen = new Map<string, number>();
  for (const sentence of normalizedSentences) {
    seen.set(sentence, (seen.get(sentence) ?? 0) + 1);
  }
  const duplicateCount = [...seen.values()].reduce((total, count) => total + Math.max(0, count - 1), 0);
  const duplicateSentenceRatio = ratio(duplicateCount, normalizedSentences.length);

  return {
    chars,
    sentences,
    paragraphs,
    avgSentenceChars,
    maxSentenceChars,
    longSentenceRatio: round(longSentenceRatio, 2),
    duplicateSentenceRatio: round(duplicateSentenceRatio, 2),
    dialogueRatio: round(ratio(dialogueChars(normalized), chars), 2),
    placeholder: containsPlaceholder(normalized),
  };
}
