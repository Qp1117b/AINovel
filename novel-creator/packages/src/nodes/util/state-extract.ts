/**
 * nodes/util/state_extract —— 从正文抽状态事件
 *
 * 放在「写完一章」之后：正文 → 规则抽取 → events 交给 io.chapter 的 stateEvents，
 * 或交给 util.state_merge 与已有日志合流。规则抽取不需要模型，可离线跑。
 */

import type { NodeImplementation } from '../../core/registry.ts';
import type { NodeSpec } from '../../core/types.ts';
import { DEFAULT_MAX_EVENTS, extractStateEvents } from '../../core/state-extract.ts';
import type { StateEvent } from '../../core/memory.ts';

const spec: NodeSpec = {
  type: 'util.state_extract',
  category: 'utility',
  name: '状态抽取',
  description: '按叙事句式从章节正文抽取状态事件（死亡/受伤/物品/位移/关系/伏笔）',
  inputs: [
    { id: 'text', name: '正文', type: 'string', required: true },
    { id: 'chapter', name: '章号', type: 'number', required: false },
  ],
  outputs: [
    { id: 'events', name: '状态事件', type: 'array', required: true },
    { id: 'report', name: '抽取报告', type: 'object', required: true },
  ],
  params: [
    {
      id: 'chapter',
      name: '默认章号',
      type: 'number',
      default: 1,
      min: 0,
    },
    {
      id: 'maxEvents',
      name: '事件上限',
      type: 'number',
      default: DEFAULT_MAX_EVENTS,
      min: 1,
      max: 200,
    },
  ],
  cache: { scope: 'none', version: '1' },
};

const implementation: NodeImplementation = {
  spec,
  async compute(node, ctx) {
    const text = ctx.input<string>('text');
    const chapterInput = ctx.input<number>('chapter');
    const rawChapter = chapterInput ?? node.params['chapter'] ?? 1;
    const parsedChapter = Number(rawChapter);
    const chapter = Number.isFinite(parsedChapter) ? parsedChapter : 1;
    const maxEvents = Number(node.params['maxEvents'] ?? DEFAULT_MAX_EVENTS);
    const result = extractStateEvents(text, { chapter, maxEvents });
    ctx.output('events', result.events);
    ctx.output('report', result.report);
    const summary = result.events.map((event: StateEvent) => `${event.key}=${event.value}`).join('、');
    ctx.log(
      'info',
      `状态抽取：${result.events.length} 条${summary ? `（${summary}）` : ''} · 句子 ${result.report.sentences} · 命中 ${result.report.matched}${result.report.dropped > 0 ? ` · 截断 ${result.report.dropped}` : ''}`,
    );
  },
};

export default implementation;
