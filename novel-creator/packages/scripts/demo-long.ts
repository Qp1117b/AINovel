/**
 * 演示：长篇模式连写 3 章，打印每章的预算账与检索命中。
 * 用法：npm run demo:long
 */

import { LongFormService } from '../src/app/long-form-service.ts';
import { Engine, EntityArchive } from '../src/core/index.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import { MemoryRepo } from '../src/storage/repo.ts';
import { longStory } from '../src/templates/long-story.ts';

const archive = new EntityArchive();
archive.upsert({ name: '林风', type: '主角', facts: ['左臂有旧伤', '能听见墓碑下的第二次敲击'] });
archive.upsert({ name: '苏婉婉', type: '女主', facts: ['持有半枚铜镜', '不相信林风已死'] });

const repo = new MemoryRepo();
const host = new MockHost({
  respond: (request) => {
    if (!request.prompt.includes('设定管理员')) return undefined;
    return JSON.stringify([
      { name: '林风', type: '主角', facts: ['听见墓碑下的第二次敲击', `最近线索：${request.prompt.slice(-18)}`] },
      { name: '苏婉婉', type: '女主', facts: ['持有半枚铜镜'] },
    ]);
  },
});
const engine = new Engine({
  registry: createDefaultRegistry(),
  host,
  prices: [{ provider: 'mock', model: '*', inputPerMTok: 1, outputPerMTok: 2 }],
});
const service = new LongFormService(repo, engine, {
  workflow: longStory,
  projectId: 'demo-long',
  projectTitle: '无限死亡系统',
  worldbook: '墓碑试炼：每夜子时墓碑会移动；地下传来的敲击若被回应，试炼开始。',
  budgetTokens: 900,
  archive,
  extractEntities: true,
});

const instructions = [
  '林风第一次走进墓碑试炼，听见地下传来第二次敲击。',
  '苏婉婉在墓碑前追问林风左臂旧伤的来历。',
  '碑面裂开，深渊之主的声音从裂缝里叫出林风的名字。',
];

for (const instruction of instructions) {
  const result = await service.nextChapter({ instruction });
  const report = result.contextReport;
  console.log(`\n第 ${result.chapter?.index ?? '?'} 章  ${result.summary.status}`);
  console.log(`指令：${instruction}`);
  console.log(
    `上下文：${report?.used ?? 0}/${report?.budget ?? 0} tokens` +
      ` · 截断 ${report?.truncated.join(',') || '无'}` +
      ` · 丢弃 ${report?.dropped.join(',') || '无'}`,
  );
  console.log(`检索命中：${result.retrievedIds.join(' / ') || '无'}`);
  console.log(
    `正文：${result.chapter?.content.length ?? 0} 字 · 成本 ¥${(result.summary.usage.cost ?? 0).toFixed(6)}` +
      ` · 实体 +${result.entitiesAdded}（档案 ${archive.size}）`,
  );
}

console.log(`\n章节总数：${(await repo.listChapters('demo-long')).length}  运行记录：${(await repo.listRuns('demo-long')).length}`);
