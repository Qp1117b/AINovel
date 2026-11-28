/**
 * nodes/story/merge —— 把样片故事图并回章节故事图
 *
 * 图不变，只换结构；合并报告写清楚新增/更新/跳过的场景与边。
 */

import { EngineError } from '../../core/errors.ts';
import type { NodeImplementation } from '../../core/registry.ts';
import { mergeStoryDraft, type StoryMergeMode } from '../../core/story-merge.ts';
import type { StoryGraph } from '../../core/story.ts';
import type { NodeSpec } from '../../core/types.ts';

const spec: NodeSpec = {
  type: 'story.merge',
  category: 'utility',
  name: '合并样片故事图',
  description: '把补齐样片并回章节：append 只追加；upsert 同名替换、未匹配追加',
  inputs: [
    { id: 'base', name: '原章节故事图', type: 'object', required: true },
    { id: 'draft', name: '样片故事图', type: 'object', required: true },
  ],
  outputs: [
    { id: 'story', name: '合并后故事图', type: 'object', required: true },
    { id: 'report', name: '合并报告', type: 'object', required: true },
    { id: 'summary', name: '摘要', type: 'string', required: true },
  ],
  params: [
    { id: 'mode', name: '合并模式', type: 'string', default: 'append' },
    { id: 'prefix', name: '新节点前缀', type: 'string', default: 'merge' },
    { id: 'link', name: '接到主线末尾', type: 'boolean', default: true },
  ],
  implVersion: '1',
};

const implementation: NodeImplementation = {
  spec,
  async compute(node, ctx) {
    const base = ctx.input<StoryGraph>('base');
    const draft = ctx.input<StoryGraph>('draft');
    const mode = (ctx.paramOrDefault<string>('mode', 'append') as StoryMergeMode) ?? 'append';
    if (mode !== 'append' && mode !== 'upsert') {
      throw new EngineError('validation', `未知合并模式：${mode}`, node.id);
    }
    let result;
    try {
      result = mergeStoryDraft(base, draft, {
        mode,
        prefix: ctx.paramOrDefault<string>('prefix', 'merge'),
        link: ctx.paramOrDefault<boolean>('link', true),
      });
    } catch (error) {
      throw new EngineError(
        'validation',
        error instanceof Error ? error.message : String(error),
        node.id,
      );
    }
    if (!result.report.valid) {
      throw new EngineError('validation', result.report.summary, node.id);
    }
    ctx.output('story', result.story);
    ctx.output('report', result.report);
    ctx.output('summary', result.report.summary);
  },
};

export default implementation;
