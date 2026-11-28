import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LongFormService } from '../src/app/long-form-service.ts';
import { Engine } from '../src/core/index.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import { checkConsistencyWorkflow } from '../src/templates/check-consistency.ts';
import { longStory } from '../src/templates/long-story.ts';
import { MemoryRepo } from '../src/storage/repo.ts';

const PRICES = [{ provider: 'mock', model: '*', inputPerMTok: 1, outputPerMTok: 2 }];

function reviewHost(json: string): MockHost {
  return new MockHost({
    respond: (request) => (request.prompt.includes('连续性审校') ? json : undefined),
  });
}

test('一致性审校：error 级问题会把 blocking 置为 true', async () => {
  const host = reviewHost(
    JSON.stringify({
      issues: [{ severity: 'error', entity: '林风', message: '档案写着左臂有旧伤，本章却用左手拉弓' }],
    }),
  );
  const engine = new Engine({ registry: createDefaultRegistry(), host, prices: PRICES });

  const summary = await engine.run(checkConsistencyWorkflow, {
    vars: { chapter: '林风用左手拉满弓弦。', memory: '- 林风（主角）：左臂有旧伤' },
  });

  assert.equal(summary.status, 'completed');
  assert.equal((summary.outputs['check']?.['issues'] as unknown[]).length, 1);
  assert.equal(summary.outputs['check']?.['blocking'], true);
});

test('一致性审校：坏 JSON 降级为无问题，不拖垮运行', async () => {
  const host = reviewHost('我没看出问题');
  const engine = new Engine({ registry: createDefaultRegistry(), host, prices: PRICES });

  const summary = await engine.run(checkConsistencyWorkflow, {
    vars: { chapter: '任意正文。', memory: '' },
  });

  assert.equal(summary.status, 'completed');
  assert.deepEqual(summary.outputs['check']?.['issues'], []);
  assert.equal(summary.outputs['check']?.['blocking'], false);
});

test('长篇服务：审校只报告，不撤回已落库章节', async () => {
  const repo = new MemoryRepo();
  const host = new MockHost({
    respond: (request) =>
      request.prompt.includes('连续性审校')
        ? JSON.stringify({
            issues: [{ severity: 'warn', entity: '苏婉婉', message: '本章她对铜镜的反应与档案略不一致' }],
          })
        : undefined,
  });
  const engine = new Engine({ registry: createDefaultRegistry(), host, prices: PRICES });
  const service = new LongFormService(repo, engine, {
    workflow: longStory,
    projectId: 'p4-review',
    projectTitle: '审校用例',
    budgetTokens: 900,
    checkConsistency: true,
  });

  const result = await service.nextChapter({ instruction: '苏婉婉拿出铜镜照向墓碑。' });

  assert.equal(result.summary.status, 'completed');
  assert.equal(result.consistencyIssues, 1);
  assert.equal(result.blocking, false);
  assert.equal(result.consistencyError, null);
  assert.ok(result.totalCost !== null);
  assert.ok(result.totalCost > (result.summary.usage.cost ?? 0));
  assert.equal((await repo.listRuns('p4-review')).length, 2);
  assert.equal((await repo.listChapters('p4-review')).length, 1);
  assert.ok(result.chapter?.content.includes('墓碑'));
});
