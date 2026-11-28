/**
 * core/tokens —— token 估算与按预算截断
 * 只用于上下文预算与无 usage 时的保守记账，不做计费对账。
 * 中文按 1.5 字/token、其余按 4 字符/token 估算：宁可高估，不超预算。
 */

export function estimateTokens(text: string): number {
  if (text === '') return 0;
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const rest = text.length - cjk;
  return Math.max(1, Math.ceil(cjk / 1.5 + rest / 4));
}

/**
 * 截到不超过 maxTokens 的最长前缀。用二分找字符位置，避免逐字估算。
 * 返回的文本一定满足 estimateTokens(result) <= maxTokens（maxTokens > 0 时）。
 */
export function truncateToTokens(text: string, maxTokens: number): string {
  if (maxTokens <= 0) return '';
  if (estimateTokens(text) <= maxTokens) return text;

  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (estimateTokens(text.slice(0, mid)) <= maxTokens) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo);
}
