import { test } from 'node:test';
import assert from 'node:assert/strict';

import { UsageLedger, type PriceRule } from '../src/core/index.ts';

const prices: PriceRule[] = [{ provider: 'mock', model: 'm1', inputPerMTok: 3, outputPerMTok: 6 }];

test('成本按每百万 token 单价计算', () => {
  const ledger = new UsageLedger(prices);
  const record = ledger.record(
    { inputTokens: 1_000_000, outputTokens: 500_000, provider: 'mock', model: 'm1' },
    100,
  );

  assert.equal(record.cost, 3 + 3);
  assert.equal(ledger.snapshot().cost, 6);
});

test('未定价模型 cost 为 null，并被列出而不是猜 0', () => {
  const ledger = new UsageLedger(prices);
  const record = ledger.record(
    { inputTokens: 100, outputTokens: 100, provider: 'mock', model: 'unknown' },
    10,
    );
  assert.equal(record.cost, null);
  assert.deepEqual(ledger.snapshot().unknownModels, ['mock/unknown']);
  assert.equal(ledger.snapshot().cost, null);
});

test('预算：达到上限标记 exceeded，达到比例标记 warning', () => {
  const ledger = new UsageLedger(prices, { limit: 10, warnRatio: 0.5 });
  ledger.record({ inputTokens: 1_000_000, outputTokens: 0, provider: 'mock', model: 'm1' }, 1);

  assert.equal(ledger.isWarning, false);
  ledger.record({ inputTokens: 1_000_000, outputTokens: 0, provider: 'mock', model: 'm1' }, 1);
  assert.equal(ledger.isWarning, true);
  assert.equal(ledger.isExceeded, false);

  ledger.record({ inputTokens: 2_000_000, outputTokens: 0, provider: 'mock', model: 'm1' }, 1);
  assert.equal(ledger.isExceeded, true);
  assert.throws(() => ledger.assertWithinBudget(), /超过上限/);
});
