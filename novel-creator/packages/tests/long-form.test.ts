import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LongFormService } from '../src/app/long-form-service.ts';
import { Engine } from '../src/core/index.ts';
import { defaultFormatProfiles } from '../src/core/format-settings.ts';
import { EntityArchive } from '../src/core/entities.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import { longStory } from '../src/templates/long-story.ts';
import { MemoryRepo } from '../src/storage/repo.ts';

const PRICES = [{ provider: 'mock', model: '*', inputPerMTok: 1, outputPerMTok: 2 }];

function build(budgetTokens: number, formatProfiles?: ReturnType<typeof defaultFormatProfiles>) {
  const repo = new MemoryRepo();
  const host = new MockHost();
  const engine = new Engine({ registry: createDefaultRegistry(), host, prices: PRICES });
  const archive = new EntityArchive();
  archive.upsert({ name: '林风', type: '主角', facts: ['左臂有旧伤'] });
  const service = new LongFormService(repo, engine, {
    workflow: longStory,
    projectId: 'p4',
    projectTitle: '墓碑试炼',
    worldbook: '墓碑试炼设定：每夜子时墓碑会移动，地下有第二次敲击。',
    budgetTokens,
    archive,
    ...(formatProfiles ? { formatProfiles } : {}),
  });
  return { repo, host, engine, archive, service };
}

test('长篇服务：第一章装配成功，章节与运行记录落库', async () => {
  const { repo, host, service } = build(1200);

  const result = await service.nextChapter({
    instruction: '林风第一次走进墓碑试炼，听见地下敲击声。',
  });

  assert.equal(result.summary.status, 'completed');
  assert.equal(result.chapter?.index, 1);
  assert.ok(result.chapter && result.chapter.content.length > 0);
  assert.equal(host.chapters.length, 1, '宿主也收到章节');

  const report = result.contextReport;
  assert.ok(report, '应产出装配报告');
  assert.equal(report?.budget, 1200);
  assert.ok((report?.used ?? 9999) <= 1200);
  assert.equal(report?.sections.find((s) => s.id === 'instruction')?.included, true);
  assert.equal(report?.sections.find((s) => s.id === 'pinned')?.included, true);

  assert.equal((await repo.listChapters('p4')).length, 1);
  assert.equal((await repo.listRuns('p4')).length, 1);
});

test('长篇服务：第二章检索到第一章，且装配预算不超', async () => {
  const { service } = build(1200);
  await service.nextChapter({ instruction: '林风第一次走进墓碑试炼，听见地下敲击声。' });

  const second = await service.nextChapter({
    instruction: '苏婉婉在墓碑前追问林风旧伤的来历。',
    title: '第二章：墓碑前的追问',
  });

  assert.equal(second.summary.status, 'completed');
  assert.equal(second.chapter?.index, 2);
  assert.ok(second.chapter?.content.includes('墓碑'), '正文应包含指令');
  assert.ok(second.retrievedIds.includes('第1章'), `应检索到第1章，实际：${second.retrievedIds.join(',')}`);
  assert.ok((second.contextReport?.used ?? 9999) <= 1200);
  assert.equal(second.contextReport?.sections.find((s) => s.id === 'retrieved')?.included, true);
});

test('长篇服务：预算收紧时先丢检索、再丢上一章，指令与世界书必保', async () => {
  const { service } = build(100);
  await service.nextChapter({ instruction: '林风走进墓碑试炼。' });
  const second = await service.nextChapter({
    instruction: '苏婉婉追问林风墓碑下听见了什么。',
  });

  const report = second.contextReport;
  assert.ok(report);
  assert.ok((report?.used ?? 9999) <= 100);
  assert.ok((report?.dropped.length ?? 0) >= 1, `应有段落被丢弃：${JSON.stringify(report?.dropped)}`);
  assert.equal(report?.sections.find((s) => s.id === 'instruction')?.included, true);
  assert.equal(report?.sections.find((s) => s.id === 'pinned')?.included, true);
});

test('长篇服务：章节形态参数落库并归一化，不影响故事图', async () => {
  const { repo, service } = build(1200);
  const first = await service.nextChapter({ instruction: '林风走进墓碑试炼，听见地下敲击声。' });
  assert.equal(first.chapter?.index, 1);

  const profiles = defaultFormatProfiles();
  profiles.video.width = 9999;
  profiles.video.values.secondsPerShot = 99;
  profiles.video.values.fps = '120';
  profiles.text.values.fontSize = 16;
  profiles.game.gate.minScore = 93;
  profiles.game.gate.allowedStatuses = ['ready', 'partial'];

  const saved = await service.saveFormatProfiles(1, profiles);
  assert.equal(saved.formatProfiles?.video.width, 7680, '超界宽度应夹到上限');
  assert.equal(saved.formatProfiles?.video.values.secondsPerShot, 20, '单镜时长应夹到 20s');
  assert.equal(saved.formatProfiles?.video.values.fps, '30', '非法帧率应回退默认');
  assert.equal(saved.formatProfiles?.text.values.fontSize, 16);
  assert.equal(saved.formatProfiles?.game.gate.minScore, 93, '门禁分数应持久化');
  assert.deepEqual(saved.formatProfiles?.game.gate.allowedStatuses, ['ready', 'partial']);
  assert.equal(saved.story, first.chapter?.story, '保存规格不应改写故事图');

  const stored = (await repo.listChapters('p4')).find((chapter) => chapter.index === 1);
  assert.equal(stored?.formatProfiles?.video.width, 7680, '规格应持久化到章节记录');
  assert.equal(stored?.formatProfiles?.game.gate.minScore, 93, '门禁策略应持久化到章节记录');
});

test('项目形态默认：新章节继承自定义规格；批量应用覆盖全项目并继续继承', async () => {
  const custom = defaultFormatProfiles();
  custom.text.values.fontSize = 18;
  custom.text.gate.minScore = 88;
  custom.video.values.fps = '60';
  const { repo, service } = build(1200, custom);

  const first = await service.nextChapter({ instruction: '林风走进墓碑试炼。' });
  assert.equal(first.chapter?.formatProfiles?.text.values.fontSize, 18, '新章节应继承项目默认字号');
  assert.equal(first.chapter?.formatProfiles?.text.gate.minScore, 88, '新章节应继承项目默认门禁');
  assert.equal(first.chapter?.formatProfiles?.video.values.fps, '60');

  const second = await service.nextChapter({ instruction: '苏婉婉追问墓碑下的敲击声。' });
  assert.equal(second.chapter?.formatProfiles?.text.gate.minScore, 88);

  const next = defaultFormatProfiles();
  next.text.gate.minScore = 94;
  next.game.gate.allowedStatuses = ['ready', 'partial'];
  const count = await service.applyFormatProfilesToAll(next);
  assert.equal(count, 2, '应覆盖已落库的两章');

  const stored = await repo.listChapters('p4');
  assert.ok(stored.every((chapter) => chapter.formatProfiles?.game.gate.allowedStatuses.includes('partial')));
  assert.ok(stored.every((chapter) => chapter.formatProfiles?.text.gate.minScore === 94));

  const third = await service.nextChapter({ instruction: '林风在第三夜听见第二次敲击。' });
  assert.equal(third.chapter?.formatProfiles?.text.gate.minScore, 94, '批量应用后的规格应成为新章节默认');
});

test('断点：runId 相同但运行变量变化时不得复用旧节点', async () => {
  const { engine } = build(1200);

  const first = await engine.run(longStory, {
    runId: 'same',
    vars: { instruction: '林风走进墓碑试炼', pinned: '设定A' },
  });
  assert.equal(first.status, 'completed');

  const second = await engine.run(longStory, {
    runId: 'same',
    resume: true,
    vars: { instruction: '苏婉婉追问旧伤', pinned: '设定B' },
  });

  assert.equal(second.status, 'completed');
  assert.equal(
    second.records.some((r) => r.status === 'reused'),
    false,
    '变量变了还复用会导致上下文错章',
  );
});

test('上下文节点：没有指令也没有运行变量时，运行前就明确失败', async () => {
  const { engine } = build(1200);
  const summary = await engine.run(longStory, { vars: { pinned: '只有设定' } });

  assert.equal(summary.status, 'failed');
  assert.equal(summary.error?.kind, 'missing_input');
  assert.match(summary.error?.message ?? '', /本章指令/);
});

test('长篇服务：章节落盘失败时，不产生章节、不污染检索，但运行记录必须留下', async () => {
  const repo = new MemoryRepo();
  const host = new MockHost({ failSaveChapter: true });
  const engine = new Engine({ registry: createDefaultRegistry(), host, prices: PRICES });
  const service = new LongFormService(repo, engine, {
    workflow: longStory,
    projectId: 'p4-fail',
    projectTitle: '失败用例',
    budgetTokens: 900,
  });

  const result = await service.nextChapter({ instruction: '这一章会落盘失败。' });

  assert.equal(result.summary.status, 'failed');
  assert.equal(result.chapter, null);
  assert.equal((await repo.listChapters('p4-fail')).length, 0);
  assert.equal((await repo.listRuns('p4-fail')).length, 1);
});

test('长篇服务：保存故事图前压入历史，可回滚且回滚本身可撤销', async () => {
  const { repo, service } = build(1200);
  const result = await service.nextChapter({ instruction: '林风走进墓园。' });
  const chapter = result.chapter!;
  const baseStory = chapter.story!;
  const extra = {
    id: 'extra_scene',
    title: '加演',
    content: '这一段是合并进来的样片。',
  };
  const draft = {
    ...baseStory,
    scenes: [...baseStory.scenes, extra],
    edges: [
      ...baseStory.edges,
      { id: 'edge_extra', from: baseStory.scenes.at(-1)!.id, to: extra.id, kind: 'auto' as const },
    ],
  };

  const saved = await service.saveStory(1, draft, { reason: 'merge', summary: '新增 1 场景' });
  assert.equal(saved.story?.scenes.length, baseStory.scenes.length + 1);
  assert.equal(saved.storyRevisions?.length, 1);
  assert.equal(saved.storyRevisions?.[0]?.reason, 'merge');
  assert.equal(saved.storyRevisions?.[0]?.story.scenes.length, baseStory.scenes.length);
  const quality = saved.storyRevisions?.[0]?.quality;
  assert.ok(quality, '版本应冻结六形态质量快照');
  assert.equal(quality.total, 6);
  assert.equal(Object.keys(quality.formats).length, 6);
  assert.ok(quality.formats.text.score > 0);
  assert.ok(quality.formats.text.score <= 100);
  assert.ok(quality.ready >= 0 && quality.ready <= 6);

  const again = await service.saveStory(1, saved.story!, { reason: 'manual' });
  assert.equal(again.storyRevisions?.length, 1, '无变化的保存不产生新版本');

  const rolled = await service.restoreStoryRevision(1, saved.storyRevisions![0]!.id);
  assert.equal(rolled.story?.scenes.length, baseStory.scenes.length);
  assert.equal(rolled.storyRevisions?.[0]?.reason, 'restore');
  assert.equal(rolled.storyRevisions?.[0]?.quality?.total, 6);
  assert.equal(rolled.storyRevisions?.length, 2);

  const persisted = (await repo.listChapters('p4')).find((item) => item.index === 1)!;
  assert.equal(persisted.story?.scenes.length, baseStory.scenes.length, '回滚已落库');
});

test('长篇服务：角色卡按项目保存、重命名保留 id、可删除', async () => {
  const { repo, service } = build(1200);
  const note = `# 苏婉婉

## 身份
姓名：苏婉婉
年龄：19
身份：守墓人
概述：半透明灵魂体。

## 功能
\`\`\`json
[{"id":"guide","name":"引路","inputSchema":{"type":"object"},"outputSchema":{"type":"object"},"permissions":["read"],"sideEffect":"read"}]
\`\`\`

## 接口
\`\`\`json
[{"id":"tools","name":"工具","protocol":"workflow.port","functionIds":["guide"]}]
\`\`\`
`;
  const card = await service.saveCharacterCard(note, { now: 1000 });
  assert.equal(card.name, '苏婉婉');
  assert.match(card.id, /^character\./);
  assert.equal((await service.listCharacterCards()).length, 1);

  const renamedNote = note.replace('姓名：苏婉婉', '姓名：苏婉');
  const renamed = await service.saveCharacterCard(renamedNote, { cardId: card.id, now: 2000 });
  assert.equal(renamed.id, card.id, '重命名保留原 id');
  assert.equal(renamed.name, '苏婉');
  const list = await service.listCharacterCards();
  assert.equal(list.length, 1, '同一 id 覆盖而不是新增');
  assert.equal(list[0]?.name, '苏婉');

  assert.equal(await service.deleteCharacterCard(card.id), true);
  assert.equal((await service.listCharacterCards()).length, 0);
  const project = await repo.getProject('p4');
  assert.equal(project?.characterCards?.length, 0, '删除已落库');
});

test('长篇服务：函数绑定按 profile/function 覆盖并可删除', async () => {
  const { repo, service } = build(1200);
  const base = {
    profileId: 'character.su_wanwan',
    functionId: 'guide_in_graveyard',
    enabled: true,
    endpoint: 'http://127.0.0.1:4319/tools/guide',
    allowSideEffects: ['read'],
    grantedPermissions: ['read:graveyard'],
    updatedAt: 1000,
  };
  const saved = await service.saveFunctionBinding(base);
  assert.equal(saved.profileId, 'character.su_wanwan');
  assert.equal((await service.listFunctionBindings()).length, 1);

  await service.saveFunctionBinding({ ...base, endpoint: 'http://127.0.0.1:4319/tools/guide-v2', updatedAt: 2000 });
  const list = await service.listFunctionBindings();
  assert.equal(list.length, 1, '同 profile/function 覆盖');
  assert.equal(list[0]?.endpoint, 'http://127.0.0.1:4319/tools/guide-v2');

  assert.equal(await service.deleteFunctionBinding(base.profileId, base.functionId), true);
  assert.equal((await service.listFunctionBindings()).length, 0);
  const project = await repo.getProject('p4');
  assert.equal(project?.functionBindings?.length, 0, '删除已落库');
});
