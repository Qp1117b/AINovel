import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LongFormService } from '../src/app/long-form-service.ts';
import { Engine } from '../src/core/index.ts';
import { EntityArchive } from '../src/core/entities.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import { extractEntitiesWorkflow } from '../src/templates/extract-entities.ts';
import { longStory } from '../src/templates/long-story.ts';
import { MemoryRepo } from '../src/storage/repo.ts';

const PRICES = [{ provider: 'mock', model: '*', inputPerMTok: 1, outputPerMTok: 2 }];

function extractHost(json: string): MockHost {
  return new MockHost({
    respond: (request) => (request.prompt.includes('设定管理员') ? json : undefined),
  });
}

test('实体抽取节点：能从代码块里的 JSON 抽出实体', async () => {
  const host = extractHost('```json\n[{"name":"林风","type":"主角","facts":["左臂有旧伤"]}]\n```');
  const engine = new Engine({ registry: createDefaultRegistry(), host, prices: PRICES });

  const summary = await engine.run(extractEntitiesWorkflow, {
    vars: { chapter: '林风在墓碑前停下，左臂旧伤又在疼。' },
  });

  assert.equal(summary.status, 'completed');
  const entities = summary.outputs['extract']?.['entities'];
  assert.ok(Array.isArray(entities));
  assert.equal(entities.length, 1);
  assert.equal((entities[0] as { name: string }).name, '林风');
});

test('实体抽取节点：坏 JSON 降级为空数组，不拖垮运行', async () => {
  const host = extractHost('模型今天不想输出 JSON');
  const engine = new Engine({ registry: createDefaultRegistry(), host, prices: PRICES });

  const summary = await engine.run(extractEntitiesWorkflow, {
    vars: { chapter: '随便一章正文。' },
  });

  assert.equal(summary.status, 'completed');
  assert.deepEqual(summary.outputs['extract']?.['entities'], []);
});

test('长篇服务：开启自动抽取后档案增长，并跨服务实例持久化', async () => {
  const repo = new MemoryRepo();
  const host = new MockHost({
    respond: (request) =>
      request.prompt.includes('设定管理员')
        ? JSON.stringify([{ name: '林风', type: '主角', facts: ['能听见墓碑下的第二次敲击'] }])
        : undefined,
  });
  const engine = new Engine({ registry: createDefaultRegistry(), host, prices: PRICES });

  const archive = new EntityArchive();
  const service = new LongFormService(repo, engine, {
    workflow: longStory,
    projectId: 'p4-extract',
    projectTitle: '抽取用例',
    budgetTokens: 900,
    archive,
    extractEntities: true,
  });

  const first = await service.nextChapter({ instruction: '林风听见墓碑下的第二次敲击。' });
  assert.equal(first.summary.status, 'completed');
  assert.equal(first.entitiesAdded, 1);
  assert.equal(first.archiveSize, 1);
  assert.equal(first.extractionError, null);
  assert.ok(first.totalCost !== null);
  assert.ok(first.totalCost > (first.summary.usage.cost ?? 0));
  assert.ok(archive.get('林风'));

  const persisted = await repo.loadEntities?.('p4-extract');
  assert.equal(persisted?.length, 1);
  assert.deepEqual(persisted?.[0]?.facts, ['能听见墓碑下的第二次敲击']);

  // 新服务实例：从仓储恢复档案，而不是从零开始
  const restoredArchive = new EntityArchive();
  const restored = new LongFormService(repo, engine, {
    workflow: longStory,
    projectId: 'p4-extract',
    projectTitle: '抽取用例',
    budgetTokens: 900,
    archive: restoredArchive,
  });
  await restored.init();
  assert.ok(restoredArchive.get('林风'));

  const second = await restored.nextChapter({ instruction: '苏婉婉追问墓碑下的声音。' });
  assert.equal(second.summary.status, 'completed');
  assert.ok((second.contextReport?.used ?? 0) > 0);
});
