import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ChapterService } from '../src/app/chapter-service.ts';
import { Engine } from '../src/core/index.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import { simpleStory } from '../src/templates/simple-story.ts';
import { JsonFileRepo } from '../src/storage/json-file.ts';
import { MemoryRepo } from '../src/storage/repo.ts';

test('MemoryRepo：项目/章节/运行按正确顺序读回', async () => {
  const repo = new MemoryRepo();
  await repo.putProject({ id: 'p1', title: '执念岛', mode: 'simple', createdAt: 1 });
  await repo.putChapter({ id: 'p1:2', projectId: 'p1', runId: 'r2', index: 2, title: '第二章', content: 'b', createdAt: 2 });
  await repo.putChapter({ id: 'p1:1', projectId: 'p1', runId: 'r1', index: 1, title: '第一章', content: 'a', createdAt: 1 });
  await repo.putRun({
    runId: 'r1',
    projectId: 'p1',
    status: 'completed',
    startedAt: 10,
    finishedAt: 20,
    usage: { inputTokens: 1, outputTokens: 2, cost: 0.1, unknownModels: [], calls: 1, exceeded: false, warning: false },
    nodeCount: 3,
    error: null,
  });

  assert.equal((await repo.getProject('p1'))?.title, '执念岛');
  assert.equal((await repo.getProject('missing')), null);
  assert.deepEqual(
    (await repo.listChapters('p1')).map((c) => c.index),
    [1, 2],
  );
  assert.equal((await repo.listRuns('p1')).length, 1);
});

test('JsonFileRepo：跨实例持久化，坏文件不静默吞掉', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nc-repo-'));
  const file = join(dir, 'store.json');

  try {
    const first = new JsonFileRepo(file);
    await first.putProject({ id: 'p2', title: '墓碑试炼', mode: 'interactive', createdAt: 5 });
    await first.putChapter({ id: 'p2:1', projectId: 'p2', runId: 'r', index: 1, title: '一', content: '正文', createdAt: 6 });

    const second = new JsonFileRepo(file);
    assert.equal((await second.getProject('p2'))?.title, '墓碑试炼');
    assert.equal((await second.listChapters('p2'))[0]?.content, '正文');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('JsonFileRepo：实体档案跨实例持久化', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nc-entity-'));
  const file = join(dir, 'store.json');

  try {
    const first = new JsonFileRepo(file);
    await first.saveEntities('p3', [
      { name: '林风', type: '主角', facts: ['左臂有旧伤'] },
      { name: '苏婉婉', type: '女主', facts: ['持有半枚铜镜'] },
    ]);

    const second = new JsonFileRepo(file);
    const records = await second.loadEntities('p3');
    assert.equal(records.length, 2);
    assert.deepEqual(records.find((r) => r.name === '林风')?.facts, ['左臂有旧伤']);
    assert.deepEqual(await second.loadEntities('missing'), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ChapterService：跑完一章同时落章节、落运行记录', async () => {
  const repo = new MemoryRepo();
  const host = new MockHost();
  const engine = new Engine({ registry: createDefaultRegistry(), host });
  const service = new ChapterService(repo, engine);

  const result = await service.runChapter({
    workflow: simpleStory,
    projectId: 'novel-1',
    projectTitle: '无限死亡系统',
    chapterIndex: 3,
    chapterTitle: '墓碑试炼',
  });

  assert.equal(result.summary.status, 'completed');
  assert.ok(result.chapter, '应产出章节');
  assert.equal(result.chapter?.index, 3);
  assert.equal(result.chapter?.title, '墓碑试炼');
  assert.match(result.chapter?.content ?? '', /模拟正文/);

  const chapters = await repo.listChapters('novel-1');
  const runs = await repo.listRuns('novel-1');
  assert.equal(chapters.length, 1);
  assert.equal(runs.length, 1);
  assert.equal(runs[0]?.status, 'completed');
  assert.ok((runs[0]?.usage.calls ?? 0) >= 1);
  assert.equal((await repo.getProject('novel-1'))?.title, '无限死亡系统');
});
