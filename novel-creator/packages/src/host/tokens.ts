/**
 * host/tokens —— 无 usage 返回时的保守估算
 * 只用于记账，不用于计费对账；真实 usage 优先。
 */

export function estimateTokens(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const rest = text.length - cjk;
  return Math.max(1, Math.ceil(cjk / 1.5 + rest / 4));
}
