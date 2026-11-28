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
  const pendingRecord = await repo.listChapters('p4-gate');
  assert.equal(pendingRecord.length, 1);
  assert.equal(pendingRecord[0]?.status, 'pending_review');
  assert.equal(pendingRecord[0]?.pendingReview?.issues.length, 1);
  assert.ok(pendingRecord[0]?.pendingReview?.report);
  assert.ok(pendingRecord[0]?.pendingReview?.totalCost !== null);
  assert.deepEqual(await repo.loadEntities('p4-gate'), []);
  assert.equal(service.hasPending, true);

  await assert.rejects(
    () => service.nextChapter({ instruction: '再写一章。', preview: true }),
    /已有待审草稿/,
  );

  const approved = await service.approvePending();
  assert.equal(approved.chapter.index, 1);
  assert.equal(approved.entitiesAdded, 1);
  const approvedRecord = await repo.listChapters('p4-gate');
  assert.equal(approvedRecord.length, 1);
  assert.equal(approvedRecord[0]?.status, 'approved');
  assert.equal(approvedRecord[0]?.pendingReview, undefined);
  assert.equal((await service.entityArchive.all()).length, 1);
  assert.equal((await repo.loadEntities('p4-gate')).length, 1);
  assert.equal(service.hasPending, false);
});

test('半自动闸门：服务重启后仍能找回待审草稿并落库', async () => {
  const repo = new MemoryRepo();
  const first = makeService(repo);
  await first.nextChapter({ instruction: '澪在墓碑前显形。', preview: true });

  const restarted = makeService(repo);
  await restarted.init();
  assert.equal(restarted.hasPending, true);
  const approved = await restarted.approvePending();

  assert.equal(approved.chapter.status, 'approved');
  assert.equal(approved.entitiesAdded, 1);
  assert.equal((await repo.listChapters('p4-gate'))[0]?.status, 'approved');
});

test('人工修订：已发布章节 → revised，草稿不可修订', async () => {
  const repo = new MemoryRepo();
  const service = makeService(repo);
  const first = await service.nextChapter({ instruction: '澪第一次在墓碑前显形。' });
  assert.equal(first.chapter?.status, 'approved');

  const revised = await service.reviseChapter(1, '澪在墓碑前唱了一首没有歌词的歌。');
  assert.equal(revised.status, 'revised');
  assert.match(revised.content, /没有歌词/);
  assert.equal(revised.revisions?.length, 1);
  assert.match(revised.revisions?.[0]?.content ?? '', /显形/);

  const again = await service.reviseChapter(1, '澪把歌唱完，墓碑安静下来。');
  assert.equal(again.revisions?.length, 2);
  assert.match(again.revisions?.[1]?.content ?? '', /没有歌词/);
  assert.equal((await repo.listChapters('p4-gate'))[0]?.status, 'revised');

  const draftService = makeService(new MemoryRepo());
  const draft = await draftService.nextChapter({ instruction: '草稿一章。', preview: true });
  assert.equal(draft.pending, true);
  await assert.rejects(() => draftService.reviseChapter(1, '强行改写'), /尚不可修订/);
});

test('半自动闸门：discard 丢掉草稿，章节与档案都不动', async () => {
  const repo = new MemoryRepo();
  const archive = new EntityArchive();
  archive.upsert({ name: '林风', type: '主角', facts: ['左臂有旧伤'] });
  const service = makeService(repo, archive);

  const draft = await service.nextChapter({ instruction: '澪在墓碑前显形。', preview: true });
  assert.equal(draft.pending, true);
  await service.discardPending();

  assert.equal(service.hasPending, false);
  const records = await repo.listChapters('p4-gate');
  assert.equal(records.length, 1);
  assert.equal(records[0]?.status, 'rejected');
  assert.equal((await service.entityArchive.all()).length, 1);
  assert.equal(archive.get('澪'), null);
});
