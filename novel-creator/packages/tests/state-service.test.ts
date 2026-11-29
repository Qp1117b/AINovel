import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LongFormService } from '../src/app/long-form-service.ts';
import { Engine } from '../src/core/index.ts';
import { EntityArchive } from '../src/core/entities.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import { longStory } from '../src/templates/long-story.ts';
import { MemoryRepo } from '../src/storage/repo.ts';

const PRICES = [{ provider: 'mock', model: '*', inputPerMTok: 1, outputPerMTok: 2 }];
const TEXT = '林风死了。苏婉婉接过玉佩。苏婉婉走进旧档案室。伏笔：钟声为什么每晚响三下。';

function build(autoStateEvents: boolean) {
  const repo = new MemoryRepo();
  const host = new MockHost({ respond: () => TEXT });
  const engine = new Engine({ registry: createDefaultRegistry(), host, prices: PRICES });
  const archive = new EntityArchive();
  archive.upsert({ name: '林风', type: '主角', facts: ['左臂有旧伤'] });
  const service = new LongFormService(repo, engine, {
    workflow: longStory,
    projectId: 'p-state',
    projectTitle: '墓碑试炼',
    budgetTokens: 1200,
    archive,
    autoStateEvents,
  });
  return { service };
}

test('util.state_extract 节点：正文进，事件与报告出', async () => {
  const workflow = {
    id: 'state-extract',
    name: '状态抽取',
    version: '2.0',
    nodes: [
      { id: 'text', type: 'util.constant', params: { value: TEXT } },
      { id: 'extract', type: 'util.state_extract', params: { maxEvents: 10, chapter: 3 } },
    ],
    connections: [
      { from: 'text:text', to: 'extract:text' },
    ],
  };
  const engine = new Engine({ registry: createDefaultRegistry(), host: new MockHost() });
  const summary = await engine.run(workflow as never);
  assert.equal(summary.status, 'completed');
  const events = summary.outputs['extract']?.['events'] as Array<Record<string, unknown>>;
  const report = summary.outputs['extract']?.['report'] as Record<string, unknown>;
  assert.ok(Array.isArray(events) && events.length >= 4);
  assert.ok(events.some((event) => event['key'] === '林风' && event['value'] === '死亡'));
  assert.ok(events.every((event) => event['chapter'] === 3));
  assert.equal(report['sentences'], 4);
  assert.ok((report['rules'] as string[]).includes('death'));
});

test('长篇服务：开启 autoStateEvents 后章节事件自动落日志', async () => {
  const { service } = build(true);
  const result = await service.nextChapter({ instruction: '林风在墓碑试炼里死了一次。' });
  assert.equal(result.summary.status, 'completed');
  assert.ok(result.stateEvents, '应回报抽取摘要');
  assert.ok((result.stateEvents?.added ?? 0) >= 4, `事件数 ${result.stateEvents?.added}`);
  assert.match(result.stateEvents?.summary ?? '', /林风=死亡/);

  const snapshot = service.memorySnapshot();
  const entries = snapshot.entries.map((entry) => `${entry.kind}:${entry.key}:${entry.value}`);
  assert.ok(entries.includes('fact:林风:死亡'), entries.join(' | '));
});

test('长篇服务：手动抽取支持 dryRun，重复写入幂等', async () => {
  const { service } = build(false);
  await service.nextChapter({ instruction: '林风走进旧档案室。' });

  const dry = await service.extractChapterStateEvents(1, { dryRun: true });
  assert.ok(dry && dry.extraction.events.length >= 4);
  assert.equal(dry?.added, 0);
  assert.equal(dry?.chapter?.stateEvents?.length ?? 0, 0);

  const first = await service.extractChapterStateEvents(1);
  assert.ok((first?.added ?? 0) >= 4);
  const second = await service.extractChapterStateEvents(1);
  assert.equal(second?.added, 0, '同章同事件重复写入应被幂等跳过');
  assert.equal(second?.chapter?.stateEvents?.length, first?.chapter?.stateEvents?.length);
});

test('手动补录与删除：写进日志、可按 id 删、空键拒绝', async () => {
  const { service } = build(false);
  await service.nextChapter({ instruction: '林风走进旧档案室。' });

  const added = await service.addStateEvent(1, { kind: 'flag', key: '林风', value: '被钟声标记' });
  const events = added?.stateEvents ?? [];
  assert.ok(events.some((event) => event.key === '林风' && event.value === '被钟声标记' && event.source === 'manual'));

  await assert.rejects(() => service.addStateEvent(1, { kind: 'flag', key: ' ', value: 'x' }), /不能为空/);
  await assert.rejects(() => service.addStateEvent(99, { kind: 'flag', key: 'a', value: 'b' }), /找不到第 99 章/);

  const manual = events.find((event) => event.source === 'manual')!;
  const removed = await service.removeStateEvent(1, manual.id!);
  assert.ok(!(removed?.stateEvents ?? []).some((event) => event.id === manual.id));
  const noop = await service.removeStateEvent(1, 'ev-does-not-exist');
  assert.equal(noop?.stateEvents?.length, removed?.stateEvents?.length);
});
test('没开 autoStateEvents 时回报 null，日志不被改写', async () => {
  const { service } = build(false);
  const result = await service.nextChapter({ instruction: '林风死了。' });
  assert.equal(result.stateEvents, null);
  assert.equal(service.memorySnapshot().entries.length, 0);
});

test('探针接真实运行时：turn 取下章编号，粘性/冷却按 loreState 统计', async () => {
  const repo = new MemoryRepo();
  const host = new MockHost({ respond: () => TEXT });
  const engine = new Engine({ registry: createDefaultRegistry(), host, prices: PRICES });
  const archive = new EntityArchive();
  archive.upsert({ name: '林风', type: '主角', facts: ['左臂有旧伤'] });
  const service = new LongFormService(repo, engine, {
    workflow: longStory,
    projectId: 'p-probe',
    projectTitle: '墓碑试炼',
    budgetTokens: 1200,
    archive,
    lorebook: [
      { id: 'p1', name: '钟声', content: '钟声每夜响三次。', keys: ['钟声'], effect: { sticky: 3 } },
      { id: 'p2', name: '无关键词', content: '墓碑谷常年大雾，铃铛是路标。' },
    ],
  });

  const empty = await service.probeLore('他走进墓碑谷。', { mode: 'normal', budgetTokens: 800 });
  assert.equal(empty.turn, 1, '还没写章节时探针指向第 1 章');
  assert.equal(empty.sticky, 0);
  assert.deepEqual(empty.explain.rows.map((row) => row.id).sort(), ['p1', 'p2']);
  assert.equal(empty.explain.rows.find((row) => row.id === 'p2')?.status, 'no-match');

  const fallback = await service.probeLore('他走进墓碑谷。', { keywordFallback: true });
  assert.equal(fallback.explain.rows.find((row) => row.id === 'p2')?.reason, 'fallback');

  await service.nextChapter({ instruction: '林风听见钟声。' });
  const second = await service.probeLore('钟声又响了。', { mode: 'continue' });
  assert.equal(second.turn, 2);
  assert.ok(second.sticky >= 1, `粘性 ${second.sticky}`);
  assert.equal(second.explain.rows.find((row) => row.id === 'p1')?.status, 'hit');
});

test('项目级关键词兜底：设置落库后，探针与下一章注入一起生效', async () => {
  const repo = new MemoryRepo();
  const host = new MockHost({ respond: () => TEXT });
  const engine = new Engine({ registry: createDefaultRegistry(), host, prices: PRICES });
  const archive = new EntityArchive();
  const service = new LongFormService(repo, engine, {
    workflow: longStory,
    projectId: 'p-lore-settings',
    projectTitle: '墓碑试炼',
    budgetTokens: 1200,
    archive,
    lorebook: [{ id: 'nokey', name: '谷中钟声', content: '墓碑谷的钟声每夜响三次，铃铛挂在老槐树上。' }],
  });

  await service.nextChapter({ instruction: '林风走进墓碑谷。' });
  assert.deepEqual(service.lorebookSettings, {});

  const saved = await service.setLorebookSettings({ keywordFallback: true });
  assert.equal(saved.keywordFallback, true);
  assert.equal((await repo.getProject('p-lore-settings'))?.loreSettings?.keywordFallback, true);

  const probe = await service.probeLore('他走进墓碑谷，听见钟声。', { mode: 'continue' });
  assert.equal(probe.explain.rows[0]?.reason, 'fallback');

  const chapter = await service.nextChapter({ instruction: '他继续往雾里走，钟声又响了。', mode: 'continue' });
  assert.ok((chapter.lorebook?.names ?? []).includes('谷中钟声'), String(chapter.lorebook?.names));

  // 重启后仍读得到项目设置
  const revived = new LongFormService(repo, engine, {
    workflow: longStory,
    projectId: 'p-lore-settings',
    projectTitle: '墓碑试炼',
    budgetTokens: 1200,
    archive,
    lorebook: [{ id: 'nokey', name: '谷中钟声', content: '墓碑谷的钟声每夜响三次，铃铛挂在老槐树上。' }],
  });
  await revived.init();
  assert.equal(revived.lorebookSettings.keywordFallback, true);
  const reopened = await revived.probeLore('钟声响起。');
  assert.equal(reopened.explain.rows[0]?.reason, 'fallback');
});

test('长篇链路：触发时机透传到世界书扫描（新章不注入续写专用条目）', async () => {
  const repo = new MemoryRepo();
  const host = new MockHost({ respond: () => TEXT });
  const engine = new Engine({ registry: createDefaultRegistry(), host, prices: PRICES });
  const archive = new EntityArchive();
  archive.upsert({ name: '林风', type: '主角', facts: ['左臂有旧伤'] });
  const service = new LongFormService(repo, engine, {
    workflow: longStory,
    projectId: 'p-trigger',
    projectTitle: '墓碑试炼',
    budgetTokens: 1200,
    archive,
    lorebook: [
      { id: 't1', name: '续写专用', content: '续写时才注入的设定。', keys: ['林风'], triggers: ['continue'] },
      { id: 't2', name: '常规设定', content: '每章都在的设定。', keys: ['林风'] },
    ],
  });

  const first = await service.nextChapter({ instruction: '林风走进墓碑谷。' });
  assert.ok(!(first.lorebook?.names ?? []).includes('续写专用'), String(first.lorebook?.names));
  assert.ok((first.lorebook?.names ?? []).includes('常规设定'));

  const second = await service.nextChapter({ instruction: '林风继续往雾里走。', mode: 'continue' });
  assert.ok((second.lorebook?.names ?? []).includes('续写专用'), String(second.lorebook?.names));
});
