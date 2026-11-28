import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LongFormService } from '../src/app/long-form-service.ts';
import { Engine, EntityArchive } from '../src/core/index.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import { MemoryRepo } from '../src/storage/repo.ts';
import { longStory } from '../src/templates/long-story.ts';

const PRICES = [{ provider: 'mock', model: '*', inputPerMTok: 1, outputPerMTok: 2 }];

function makeService(repo: MemoryRepo, archive?: EntityArchive): LongFormService {
  const host = new MockHost({
    respond: (request) => {
      if (request.prompt.includes('设定管理员')) {
        return JSON.stringify([{ name: '澪', type: '女主', facts: ['半透明灵魂体'] }]);
      }
      if (request.prompt.includes('连续性审校')) {
        return JSON.stringify({
          issues: [{ severity: 'warn', entity: '澪', message: '本章她触碰了实体，与档案略冲突' }],
        });
      }
      return undefined;
    },
  });
  const engine = new Engine({ registry: createDefaultRegistry(), host, prices: PRICES });
  return new LongFormService(repo, engine, {
    workflow: longStory,
    projectId: 'p4-gate',
    projectTitle: '闸门用例',
    worldbook: '墓碑试炼：敲击被回应即开始。',
    budgetTokens: 900,
    ...(archive ? { archive } : {}),
    extractEntities: true,
    checkConsistency: true,
  });
}

test('半自动闸门：preview 不落章节、不并档案，approve 后才落库', async () => {
  const repo = new MemoryRepo();
  const service = makeService(repo);

  const draft = await service.nextChapter({ instruction: '澪第一次在墓碑前显形。', preview: true });

  assert.equal(draft.summary.status, 'completed');
  assert.equal(draft.pending, true);
  assert.ok(draft.chapter);
  assert.equal(draft.entitiesAdded, 0);
  assert.equal(draft.pendingEntities.length, 1);
  assert.equal((await repo.listChapters('p4-gate')).length, 0);
  assert.deepEqual(await repo.loadEntities('p4-gate'), []);
  assert.equal(service.hasPending, true);

  await assert.rejects(
    () => service.nextChapter({ instruction: '再写一章。', preview: true }),
    /已有待审草稿/,
  );

  const approved = await service.approvePending();
  assert.equal(approved.chapter.index, 1);
  assert.equal(approved.entitiesAdded, 1);
  assert.equal((await repo.listChapters('p4-gate')).length, 1);
  assert.equal((await service.entityArchive.all()).length, 1);
  assert.equal((await repo.loadEntities('p4-gate')).length, 1);
  assert.equal(service.hasPending, false);
});

test('半自动闸门：discard 丢掉草稿，章节与档案都不动', async () => {
  const repo = new MemoryRepo();
  const archive = new EntityArchive();
  archive.upsert({ name: '林风', type: '主角', facts: ['左臂有旧伤'] });
  const service = makeService(repo, archive);

  const draft = await service.nextChapter({ instruction: '澪在墓碑前显形。', preview: true });
  assert.equal(draft.pending, true);
  service.discardPending();

  assert.equal(service.hasPending, false);
  assert.equal((await repo.listChapters('p4-gate')).length, 0);
  assert.equal((await service.entityArchive.all()).length, 1);
  assert.equal(archive.get('澪'), null);
});
