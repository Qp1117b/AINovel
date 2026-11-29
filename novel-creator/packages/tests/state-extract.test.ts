import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  extractStateEvents,
  mergeStateEvents,
  parseStateEventsJson,
  stateExtractPrompt,
} from '../src/core/state-extract.ts';

const CHAPTER = `林风死了。
苏婉婉接过玉佩，手指发紧。
苏婉婉走进旧档案室。
林风与苏婉婉决裂。
玉佩碎了。
苏婉婉失忆了。
伏笔：钟声为什么每晚响三下。
这段只是气氛描写，没有状态变化。`;

test('规则抽取：死亡/物品/位移/关系/伏笔各自成型', () => {
  const result = extractStateEvents(CHAPTER, { chapter: 3 });
  const byKind = (kind: string) => result.events.filter((event) => event.kind === kind);
  assert.equal(result.schema, 'novel-creator/state-extraction@1');
  assert.equal(result.chapter, 3);
  assert.deepEqual(byKind('fact').map((event) => `${event.key}:${event.value}`), ['林风:死亡', '苏婉婉:失忆']);
  assert.deepEqual(byKind('item').map((event) => `${event.key}:${event.value}`), ['玉佩:在苏婉婉手上', '玉佩:遗失']);
  assert.deepEqual(byKind('place').map((event) => `${event.key}:${event.value}`), ['苏婉婉:旧档案室']);
  assert.deepEqual(byKind('relation').map((event) => `${event.key}:${event.value}`), ['林风↔苏婉婉:决裂']);
  const thread = byKind('thread')[0]!;
  assert.match(thread.value, /钟声/);
  assert.equal(thread.closed, undefined);
  assert.ok(result.report.sentences >= 7);
  assert.ok(result.report.rules.includes('death'));
});

test('事件 id 稳定、source=extract、去重同键同值', () => {
  const twice = `林风死了。林风死了。林风身死。林风死了。`;
  const result = extractStateEvents(twice, { chapter: 1 });
  assert.equal(result.events.filter((event) => event.key === '林风' && event.value === '死亡').length, 1);
  assert.equal(result.events[0]!.id, 'ev-1-1');
  assert.equal(result.events[0]!.source, 'extract');
});

test('超过上限按出现顺序截断并记 dropped', () => {
  const text = ['甲一', '乙二', '丙三', '丁四', '戊五', '己六'].map((name) => `${name}死了。`).join('');
  const result = extractStateEvents(text, { chapter: 2, maxEvents: 3 });
  assert.equal(result.events.length, 3);
  assert.equal(result.report.matched, 6);
  assert.equal(result.report.dropped, 3);
});

test('合并日志：同章同键同值跳过，不同章保留', () => {
  const first = extractStateEvents('林风死了。', { chapter: 1 }).events;
  const repeat = extractStateEvents('林风死了。', { chapter: 1 }).events;
  const later = extractStateEvents('林风死了。', { chapter: 2 }).events;
  const merged = mergeStateEvents(first, [...repeat, ...later]);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged.map((event) => event.chapter), [1, 2]);
});

test('解析模型输出：代码围栏、坏条目单条丢弃、kind 白名单', () => {
  const raw = '好的，结果如下：\n```json\n[\n{"kind":"fact","key":"林风","value":"死亡"},\n{"kind":"乱写","key":"x","value":"y"},\n{"kind":"item","key":"","value":"z"},\n{"kind":"thread","key":"钟声","value":"为什么响三下","closed":true}\n]\n```';
  const parsed = parseStateEventsJson(raw, { chapter: 7 });
  assert.equal(parsed.events.length, 2);
  assert.equal(parsed.warnings.length, 2);
  assert.equal(parsed.events[0]!.chapter, 7);
  assert.equal(parsed.events[1]!.closed, true);
  assert.equal(parsed.events[0]!.source, 'extract');
  assert.throws(() => parseStateEventsJson('{"a":1}'), /不是数组/);
});

test('死亡句主语被动作隔开时用已知实体反查，避免吞成「林风在石」', () => {
  const result = extractStateEvents('林风在石碑前倒下，死了。', { chapter: 1, knownKeys: ['苏婉婉', '林风'] });
  assert.deepEqual(result.events.map((event) => `${event.key}=${event.value}`), ['林风=死亡']);
  const reported = extractStateEvents('林风说苏婉婉死了。', { chapter: 1, knownKeys: ['林风', '苏婉婉'] });
  assert.deepEqual(
    reported.events.map((event) => `${event.key}=${event.value}`),
    ['苏婉婉=死亡'],
    '转述句里死的是苏婉婉，不是说话人林风',
  );
});

test('提示词只要求事件，带上章号与已知实体', () => {
  const prompt = stateExtractPrompt('正文', { chapter: 5, knownKeys: ['林风', '苏婉婉'] });
  assert.match(prompt.system, /只输出 JSON 数组/);
  assert.match(prompt.system, /fact/);
  assert.match(prompt.user, /第 5 章/);
  assert.match(prompt.user, /林风、苏婉婉/);
});
