/**
 * 验收：设定注入 + 分层记忆
 * 用法：npm run accept:memory
 * 检查四件事：
 *   1. 结构化设定只在命中时进上下文（lorebook 段），没命中就是空；
 *   2. 前情摘要从第 2 章开始出现（digest 段），且不越预算；
 *   3. 状态事件追加后可折叠成快照，重复 id 不重复入账；
 *   4. 折叠到指定章能复现当时状态（回滚依据）。
 */

import { LongFormService } from '../src/app/long-form-service.ts';
import { Engine } from '../src/core/index.ts';
import type { LoreEntry } from '../src/core/lorebook.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import { MemoryRepo } from '../src/storage/repo.ts';
import { longStory } from '../src/templates/long-story.ts';

const CHAPTERS = 4;
const BUDGET = 1200;
const PROJECT = 'accept-memory';

class AcceptanceFailure extends Error {}

function ensure(condition: boolean, message: string): void {
  if (!condition) throw new AcceptanceFailure(message);
}

const lorebook: LoreEntry[] = [
  { id: 'canon', name: '试炼规则', strategy: 'constant', content: '子时墓碑移动一次；回应地下敲击三次即失败。' },
  { id: 'grave', name: '墓碑谷', keys: ['墓碑'], content: '墓碑谷终年大雾，雾起时方向会错乱。', effect: { sticky: 1 } },
  { id: 'jade', name: '玉佩', keys: ['玉佩'], content: '玉佩内侧刻着「归」字，遇雾发烫。' },
  { id: 'archive', name: '旧档案室', keys: ['档案'], recursion: { delayUntil: 1 }, content: '登记簿写着所有死过一次的人。' },
];

const host = new MockHost({ respond: () => undefined });
const engine = new Engine({
  registry: createDefaultRegistry(),
  host,
  prices: [{ provider: 'mock', model: '*', inputPerTok: 0.000001, outputPerTok: 0.000002 }],
});
const repo = new MemoryRepo();
const service = new LongFormService(repo, engine, {
  workflow: longStory,
  projectId: PROJECT,
  projectTitle: '记忆验收',
  worldbook: '墓碑试炼：每夜子时墓碑会移动。',
  lorebook,
  lorebookBudget: 400,
  budgetTokens: BUDGET,
  recentDigests: 2,
});

const rows: string[] = [];
const instructions = [
  '第 1 夜：林风在墓碑谷听见地下第一次敲击。',
  '第 2 夜：苏婉婉拿出玉佩，雾突然浓了。',
  '第 3 夜：两人回到档案室翻登记簿。',
  '第 4 夜：风停了，林风决定不再回应敲击。',
];

for (let index = 1; index <= CHAPTERS; index += 1) {
  const instruction = instructions[index - 1] ?? '';
  const result = await service.nextChapter({ instruction });
  const report = result.contextReport;

  ensure(result.summary.status === 'completed', `第 ${index} 章未完成：${result.summary.status}`);
  ensure(report !== null, `第 ${index} 章没有预算报告`);
  ensure(report.used <= report.budget, `第 ${index} 章超预算：${report.used}/${report.budget}`);
  ensure(result.lorebook !== null, `第 ${index} 章没有世界书求值`);
  ensure((result.lorebook?.activated ?? 0) >= 1, `第 ${index} 章一条设定都没进`);

  const sectionIds = report.sections.filter((section) => section.included).map((section) => section.id);
  ensure(sectionIds.includes('lorebook'), `第 ${index} 章上下文缺 lorebook 段`);
  if (index >= 2) ensure(sectionIds.includes('digest'), `第 ${index} 章上下文缺 digest 段`);

  const sticky = result.lorebook?.names.includes('墓碑谷') ?? false;
  ensure(index === 1 || sticky, `第 ${index} 章墓碑谷没有靠粘性留住`);

  rows.push(
    `第 ${index} 夜 · 设定 ${result.lorebook?.activated}/${result.lorebook?.candidates}` +
      `（${result.lorebook?.tokens ?? 0}/${result.lorebook?.budget ?? 0} tokens）` +
      ` · 命中 ${result.lorebook?.names.join('/') || '—'}` +
      ` · 段 ${sectionIds.join('>')}` +
      ` · 上下文 ${report.used}/${report.budget}`,
  );
}

const chapters = await repo.listChapters(PROJECT);
ensure(chapters.length === CHAPTERS, `章节数 ${chapters.length} ≠ ${CHAPTERS}`);
ensure(chapters.every((chapter) => (chapter.digest ?? '').trim() !== ''), '存在没有摘要的章节');

// 事件日志：追加 → 折叠 → 回滚
const first = chapters[0];
ensure(first !== undefined, '缺少第 1 章');
const recorded = await service.recordStateEvents(1, [
  { chapter: 1, kind: 'fact', key: '林风', value: '守墓人，左臂有旧伤' },
  { chapter: 1, kind: 'thread', key: '敲击声', value: '每夜一次，无人回应' },
]);
ensure(recorded !== null, '状态事件没有写回章节');

const again = await service.recordStateEvents(1, [
  { chapter: 1, kind: 'fact', key: '林风', value: '重复入账不该生效' },
]);
ensure((again?.stateEvents?.length ?? 0) === 2, `事件重复入账：${again?.stateEvents?.length}`);

const snapshot = service.memorySnapshot();
ensure(snapshot.entries.length === 1, `快照条目数 ${snapshot.entries.length} ≠ 1`);
ensure(snapshot.threads.length === 1, `伏笔数 ${snapshot.threads.length} ≠ 1`);
ensure(snapshot.conflicts.length === 0, `意外冲突 ${snapshot.conflicts.length}`);

await service.recordStateEvents(2, [
  { chapter: 2, kind: 'fact', key: '林风', value: '手上有玉佩的温度' },
  { chapter: 2, kind: 'thread', key: '敲击声', value: '已回应一次', closed: true },
]);
const latest = service.memorySnapshot();
ensure(latest.entries[0]?.value === '手上有玉佩的温度', '最新状态没有覆盖旧值');
ensure(latest.threads.length === 0 && latest.closedThreads === 1, '伏笔没有回收');

const rollback = service.memorySnapshot(1);
ensure(rollback.entries[0]?.value === '守墓人，左臂有旧伤', '折叠到第 1 章没有复现当时状态');

console.log(rows.join('\n'));
console.log(
  `\n记忆：事件 ${latest.events} 条 → 状态 ${latest.entries.length} 条、回收伏笔 ${latest.closedThreads} 个、` +
    `折叠到第 1 章可得「${rollback.entries[0]?.value ?? '—'}」。`,
);
console.log('PASS：设定按命中注入、前情摘要进上下文、状态事件可折叠可回滚。');
