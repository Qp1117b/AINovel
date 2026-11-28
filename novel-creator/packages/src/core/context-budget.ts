/**
 * core/context-budget —— 长篇上下文装配
 *
 * 规则很简单，但必须可解释：
 * 1. 按 priority 从小到大装，priority 小的先占预算；
 * 2. required 段装不下时截断，绝不整段丢弃；
 * 3. 非 required 段装不下就丢弃，并记录在 report.dropped；
 * 4. 每一段都报告「原始 token / 实际 token / 是否截断」。
 */

import { estimateTokens, truncateToTokens } from './tokens.ts';

export interface ContextSection {
  id: string;
  /** 越小越先占预算 */
  priority: number;
  content: string;
  /** 必保段：装不下时截断而不是丢弃 */
  required?: boolean;
}

export interface SectionReport {
  id: string;
  priority: number;
  required: boolean;
  included: boolean;
  originalTokens: number;
  tokens: number;
  truncated: boolean;
}

export interface ContextReport {
  budget: number;
  used: number;
  sections: SectionReport[];
  dropped: string[];
  truncated: string[];
}

export interface AssembledContext {
  text: string;
  report: ContextReport;
}

export function assembleContext(sections: ContextSection[], budgetTokens: number): AssembledContext {
  const budget = Math.max(0, Math.floor(budgetTokens));
  const ordered = [...sections].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));

  let remaining = budget;
  const reports: SectionReport[] = [];
  const parts: string[] = [];
  const separatorCost = estimateTokens('\n\n');

  for (const section of ordered) {
    const originalTokens = estimateTokens(section.content);
    if (originalTokens === 0) continue;

    const required = section.required === true;
    const sep = parts.length > 0 ? separatorCost : 0;
    const fullCost = originalTokens + sep;

    if (fullCost <= remaining) {
      parts.push(section.content);
      remaining -= fullCost;
      reports.push({
        id: section.id,
        priority: section.priority,
        required,
        included: true,
        originalTokens,
        tokens: originalTokens,
        truncated: false,
      });
      continue;
    }

    if (required) {
      const room = remaining - (parts.length > 0 ? separatorCost : 0);
      if (room > 0) {
        const clipped = truncateToTokens(section.content, room);
        const tokens = estimateTokens(clipped);
        parts.push(clipped);
        remaining = Math.max(0, remaining - separatorCost - tokens);
        reports.push({
          id: section.id,
          priority: section.priority,
          required,
          included: true,
          originalTokens,
          tokens,
          truncated: true,
        });
        continue;
      }
    }

    reports.push({
      id: section.id,
      priority: section.priority,
      required,
      included: false,
      originalTokens,
      tokens: 0,
      truncated: false,
    });
  }

  const text = parts.join('\n\n');
  const used = estimateTokens(text);
  return {
    text,
    report: {
      budget,
      used,
      sections: reports,
      dropped: reports.filter((r) => !r.included).map((r) => r.id),
      truncated: reports.filter((r) => r.truncated).map((r) => r.id),
    },
  };
}
