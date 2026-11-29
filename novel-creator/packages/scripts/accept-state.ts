/**
 * 验收：状态事件自动抽取 + 章节日志
 * 用法：npm run accept:state
 *
 * 检查五件事：
 *   1. 写完一章后，规则抽取自动把事件写进该章日志；
 *   2. 记忆快照折叠出人物/物品/地点/关系，伏笔进 thread 列表；
 *   3. 重复抽取幂等，不会把同一事件写两遍；
 *   4. 第二章只增量新增，不回改第一章；
 *   5. 报告写盘，便于人工复核。
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { LongFormService } from '../src/app/long-form-service.ts';
import { Engine } from '../src/core/index.ts';
import { EntityArchive } from '../src/core/entities.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import { longStory } from '../src/templates/long-story.ts';
import { MemoryRepo } from '../src/storage/repo.ts';

const OUT = join(process.cwd(), 'accept-out');
const PRICES = [{ provider: 'mock', model: '*', inputPerMTok: 1, outputPerMTok: 2 }];

const CHAPTER_ONE = [
  '林风在石碑前倒下，死了。',
  '苏婉婉接过玉佩，指尖发凉。',
  '苏婉婉走进旧档案室，尘土在光里翻。',
  '林风与苏婉婉决裂。',
  '伏笔：钟声为什么每晚响三下。',
].join('\n');

const CHAPTER_TWO = ['苏婉婉在档案室里找到半页旧账。', '玉佩碎了。', '苏婉婉失忆了。'].join('\n');

function judge(label: string, ok: boolean, detail: string): boolean {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} — ${detail}`);
  return ok;
}

let round = 0;
const repo = new MemoryRepo();
const host = new MockHost({
  respond: () => {
    round += 1;
    return round === 1 ? CHAPTER_ONE : CHAPTER_TWO;
  },
});
const engine = new Engine({ registry: createDefaultRegistry(), host, prices: PRICES });
const archive = new EntityArchive();
archive.upsert({ name: '林风', type: '主角', facts: ['左臂有旧伤'] });
const service = new LongFormService(repo, engine, {
  workflow: longStory,
  projectId: 'accept-state',
  projectTitle: '墓碑试炼',
  budgetTokens: 1600,
  archive,
  autoStateEvents: true,
});

const first = await service.nextChapter({ instruction: '林风第一次走进墓碑试炼。' });
const second = await service.nextChapter({ instruction: '苏婉婉独自回到档案室。' });

const results: boolean[] = [];
results.push(judge('第一章自动抽事件', (first.stateEvents?.added ?? 0) >= 4, `+${first.stateEvents?.added} · ${first.stateEvents?.summary ?? ''}`));
results.push(judge('第二章增量抽事件', (second.stateEvents?.added ?? 0) >= 2, `+${second.stateEvents?.added} · ${second.stateEvents?.summary ?? ''}`));

const chapterOne = await service.extractChapterStateEvents(1, { dryRun: true });
const oneEvents = chapterOne?.chapter?.stateEvents ?? [];
results.push(judge('事件落在对应章', oneEvents.every((event) => event.chapter === 1), `第 1 章 ${oneEvents.length} 条`));

const dry = await service.extractChapterStateEvents(1, { dryRun: true });
const again = await service.extractChapterStateEvents(1);
results.push(judge('重复抽取幂等', (again?.added ?? -1) === 0 && (dry?.extraction.events.length ?? 0) >= 1, `re-add=${again?.added} · 候选 ${dry?.extraction.events.length}`));

const snapshot = service.memorySnapshot();
const rendered = snapshot.entries.map((entry) => `${entry.kind}:${entry.key}=${entry.value}`);
const threads = snapshot.threads.map((thread) => `${thread.key}=${thread.value}`);
results.push(judge('快照含人物/物品/位置', rendered.includes('fact:林风=死亡') && rendered.some((line) => line.startsWith('item:玉佩')) && rendered.some((line) => line.startsWith('place:苏婉婉')), rendered.slice(0, 6).join(' · ')));
results.push(judge('伏笔进 thread', threads.some((line) => line.includes('钟声')), threads.join(' · ') || '无'));

await mkdir(OUT, { recursive: true });
await writeFile(
  join(OUT, 'state-events.json'),
  JSON.stringify(
    {
      schema: 'novel-creator/state-accept@1',
      first: first.stateEvents,
      second: second.stateEvents,
      chapterOne: oneEvents,
      snapshot: { entries: snapshot.entries, threads: snapshot.threads },
      generatedAt: Date.now(),
    },
    null,
    2,
  ),
  'utf8',
);

console.log(`\n产物：${join(OUT, 'state-events.json')}`);
const ok = results.every(Boolean);
console.log(ok ? 'accept:state PASS' : 'accept:state FAIL');
if (!ok) process.exitCode = 1;
