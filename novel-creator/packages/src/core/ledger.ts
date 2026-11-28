/**
 * core/ledger —— 成本账本
 * 不猜价：没配价格的模型 cost=null，并在快照里列出来。
 */

import { EngineError } from './errors.ts';
import type { UsageDraft, UsageRecord } from './types.ts';

export interface PriceRule {
  provider: string;
  model: string;
  /** 每百万输入 token 的价格（人民币） */
  inputPerMTok: number;
  outputPerMTok: number;
  /** 媒体类按次计价（人民币/次）；文本规则留空 */
  perCall?: number;
}

export interface BudgetConfig {
  /** 单次运行上限；null 表示不限 */
  limit: number | null;
  /** 达到上限的比例时给出预警 */
  warnRatio: number;
}

export interface LedgerSnapshot {
  inputTokens: number;
  outputTokens: number;
  cost: number | null;
  unknownModels: string[];
  calls: number;
  exceeded: boolean;
  warning: boolean;
}

const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

export class UsageLedger {
  private readonly prices: PriceRule[];
  private readonly budget: BudgetConfig;
  private inputTokens = 0;
  private outputTokens = 0;
  private knownCost = 0;
  private hasUnpriced = false;
  private readonly unknown = new Set<string>();
  private calls = 0;

  constructor(prices: PriceRule[], budget: BudgetConfig = { limit: null, warnRatio: 0.8 }) {
    this.prices = prices;
    this.budget = budget;
  }

  private priceFor(provider: string, model: string): PriceRule | undefined {
    return (
      this.prices.find((p) => p.provider === provider && p.model === model) ??
      this.prices.find((p) => p.provider === provider && p.model === '*') ??
      this.prices.find((p) => p.provider === '*' && p.model === model) ??
      this.prices.find((p) => p.provider === '*' && p.model === '*')
    );
  }

  record(draft: UsageDraft, ms: number): UsageRecord {
    this.calls += 1;
    this.inputTokens += draft.inputTokens;
    this.outputTokens += draft.outputTokens;

    const price = this.priceFor(draft.provider, draft.model);
    const units = draft.units ?? 0;
    let cost: number | null = null;
    if (price && (units === 0 || price.perCall !== undefined)) {
      cost = round6(
        (draft.inputTokens / 1_000_000) * price.inputPerMTok +
          (draft.outputTokens / 1_000_000) * price.outputPerMTok +
          units * (price.perCall ?? 0),
      );
      this.knownCost += cost;
    } else {
      this.hasUnpriced = true;
      this.unknown.add(`${draft.provider}/${draft.model}`);
    }

    return { ...draft, cost, ms };
  }

  get spent(): number | null {
    return this.hasUnpriced ? null : round6(this.knownCost);
  }

  get isExceeded(): boolean {
    if (this.budget.limit === null) return false;
    return this.knownCost > 0 && this.knownCost >= this.budget.limit;
  }

  get isWarning(): boolean {
    if (this.budget.limit === null || this.hasUnpriced) return false;
    return this.knownCost >= this.budget.limit * this.budget.warnRatio;
  }

  /** 运行中用于硬停的检查 */
  assertWithinBudget(): void {
    if (this.isExceeded) {
      throw new EngineError(
        'budget',
        `本次运行已花费 ¥${round6(this.knownCost)}，超过上限 ¥${this.budget.limit ?? 0}；已暂停，等待确认`,
      );
    }
  }

  snapshot(): LedgerSnapshot {
    return {
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      cost: this.spent,
      unknownModels: [...this.unknown].sort(),
      calls: this.calls,
      exceeded: this.isExceeded,
      warning: this.isWarning,
    };
  }
}
