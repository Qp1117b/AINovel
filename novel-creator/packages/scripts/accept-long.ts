/**
 * 验收：长篇模式连写 10 章，检查「上下文不越预算、实体不漂移、成本可合账」。
 * 用法：npm run accept:long
 * 说明：跑在 MockHost 上，验证的是引擎/服务链路，不是真实模型的文风。
 */

import { LongFormService } from '../src/app/long-form-service.ts';
import { Engine, EntityArchive } from '../src/core/index.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import { MemoryRepo } from '../src/storage/repo.ts';
import { longStory } from '../src/templates/long-story.ts';

const CHAPTERS = 10;
const BUDGET = 900;
const PROJECT = 'accept-long';

class AcceptanceFailure extends Error {}

function ensure(condition: boolean, message: string): void {
  if (!condition) throw new AcceptanceFailure(message);
}

const archive = new EntityArchive();
archive.upsert({ name: '林风', type: '主角', facts: ['左臂有旧伤', '能听见墓碑下的第二次敲击'] });
archive.upsert({ name: '苏婉婉', type: '女主', facts: ['持有半枚铜镜', '不相信林风已死'] });

let extractionCalls = 0;
const host = new MockHost({
  respond: (request) => {
    if (request.prompt.includes('设定管理员')) {
      extractionCalls += 1;
      return JSON.stringify([
        { name: '林风', type: '主角', facts: ['左臂有旧伤', `第 ${extractionCalls} 章仍在追查墓碑`] },
        { name: '苏婉婉', type: '女主', facts: ['持有半枚铜镜'] },
      ]);
    }
    if (request.prompt.includes('连续性审校')) {
      return JSON.stringify({
        issues: [{ severity: 'warn', entity: '苏婉婉', message: '她对铜镜的反应与档案记载略有出入。' }],
      });
    }
    return undefined;
  },
});

const engine = new Engine({
  registry: createDefaultRegistry(),
  host,
  prices: [{ provider: 'mock', model: '*', inputPerMTok: 1, outputPerMTok: 2 }],
});
const repo = new MemoryRepo();
const service = new LongFormService(repo, engine, {
  workflow: longStory,
  projectId: PROJECT,
  projectTitle: '十万次死亡',
  worldbook: '墓碑试炼：每夜子时墓碑会移动；地下传来的敲击若被回应，试炼开始。',
  budgetTokens: BUDGET,
  archive,
  extractEntities: true,
  checkConsistency: true,
});

const rows: string[] = [];
let previousUsed = 0;

for (let i = 1; i <= CHAPTERS; i += 1) {
  const result = await service.nextChapter({
    instruction: `第 ${i} 夜：林风与苏婉婉在墓碑前推进第 ${i} 条线索，确认试炼规则。`,
  });
  const report = result.contextReport;

  ensure(result.summary.status === 'completed', `第 ${i} 章未完成：${result.summary.status}`);
  ensure(result.chapter !== null, `第 ${i} 章没有落库`);
  ensure(result.chapter.index === i, `第 ${i} 章序号漂移：${result.chapter.index}`);
  ensure(report !== null, `第 ${i} 章没有预算报告`);
  ensure(report.used <= report.budget, `第 ${i} 章超出预算：${report.used}/${report.budget}`);
  ensure(archive.size === 2, `第 ${i} 章实体数漂移：${archive.size}`);
  ensure(result.totalCost !== null, `第 ${i} 章成本未定价`);

  rows.push(
    `第 ${String(i).padStart(2)} 章 · 上下文 ${String(report.used).padStart(3)}/${BUDGET}` +
      ` · 截断 ${report.truncated.join(',') || '—'}` +
      ` · 丢弃 ${report.dropped.join(',') || '—'}` +
      ` · 命中 ${result.retrievedIds.join('/') || '—'}` +
      ` · 实体 ${archive.size}` +
      ` · 成本 ¥${result.totalCost.toFixed(6)}`,
  );
  previousUsed = report.used;
}

const chapters = await repo.listChapters(PROJECT);
const runs = await repo.listRuns(PROJECT);

ensure(chapters.length === CHAPTERS, `章节数 ${chapters.length} ≠ ${CHAPTERS}`);
ensure(
  runs.length === CHAPTERS * 3,
  `运行记录 ${runs.length} ≠ ${CHAPTERS * 3}（每章主链+抽取+审校；节点数分布 ${runs.map((r) => r.nodeCount).join(',')}）`,
);
ensure(chapters.every((c) => c.content.trim().length > 0), '存在空章节');
ensure(chapters.every((c, idx) => c.index === idx + 1), '章节顺序不连续');

for (const chapter of chapters) {
  const run = runs.find((r) => r.runId === chapter.runId);
  ensure(run !== undefined && run.usage.cost !== null, `第 ${chapter.index} 章主链成本未落账`);
}

console.log(rows.join('\n'));
console.log(
  `\nPASS：${CHAPTERS} 章连跑，上下文末章 ${previousUsed}/${BUDGET} tokens，` +
    `实体稳定 ${archive.size} 个，运行记录 ${runs.length} 条（主链+抽取+审校）。`,
);
