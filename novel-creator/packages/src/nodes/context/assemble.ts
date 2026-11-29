/**
 * nodes/context/assemble —— 把「指令 + 世界书 + 实体档案 + 上一章 + 检索片段」
 * 按预算装配成一次生成的上下文。装配结果可解释：谁进了、谁被截断、谁被丢弃。
 */

import type { ContextReport } from '../../core/context-budget.ts';
import { assembleContext } from '../../core/context-budget.ts';
import { EngineError } from '../../core/errors.ts';
import type { NodeImplementation } from '../../core/registry.ts';
import type { NodeSpec } from '../../core/types.ts';

const spec: NodeSpec = {
  type: 'context.assemble',
  category: 'utility',
  name: '上下文装配',
  description: '按优先级与 token 预算拼装上下文，输出装配报告',
  inputs: [{ id: 'instruction', name: '本章指令', type: 'string' }],
  outputs: [
    { id: 'context', name: '上下文', type: 'string', required: true },
    { id: 'report', name: '装配报告', type: 'object', required: true },
  ],
  params: [
    { id: 'budgetTokens', name: '上下文预算', type: 'number', default: 8000, min: 200, max: 60000 },
  ],
  implVersion: '2',
  varDeps: ['instruction', 'pinned', 'lorebook', 'canon', 'memory', 'digest', 'recent', 'retrieved'],
  cache: { scope: 'project', version: '1' },
};

const implementation: NodeImplementation = {
  spec,
  async compute(node, ctx) {
    const instruction = (ctx.inputOptional<string>('instruction') ?? ctx.var<string>('instruction') ?? '').trim();
    if (instruction === '') {
      throw new EngineError('missing_input', '上下文装配缺少本章指令：连 instruction 端口，或用运行变量 instruction 注入', node.id);
    }
    const budget = ctx.paramOrDefault<number>('budgetTokens', 8000);

    const sources: { id: string; priority: number; required: boolean; content: string | undefined }[] = [
      { id: 'instruction', priority: 0, required: true, content: instruction },
      { id: 'pinned', priority: 10, required: true, content: ctx.var<string>('pinned') },
      { id: 'lorebook', priority: 15, required: false, content: ctx.var<string>('lorebook') },
      { id: 'canon', priority: 16, required: false, content: ctx.var<string>('canon') },
      { id: 'memory', priority: 20, required: false, content: ctx.var<string>('memory') },
      { id: 'digest', priority: 24, required: false, content: ctx.var<string>('digest') },
      { id: 'recent', priority: 30, required: false, content: ctx.var<string>('recent') },
      { id: 'retrieved', priority: 40, required: false, content: ctx.var<string>('retrieved') },
    ];

    const sections = sources
      .filter((s): s is typeof s & { content: string } => typeof s.content === 'string' && s.content.trim() !== '')
      .map((s) => ({ id: s.id, priority: s.priority, required: s.required, content: s.content.trim() }));

    const { text, report } = assembleContext(sections, budget);

    ctx.output('context', text);
    ctx.output('report', report satisfies ContextReport);
    ctx.log(
      'info',
      `上下文 ${report.used}/${report.budget} tokens，丢弃 ${report.dropped.length} 段，截断 ${report.truncated.length} 段`,
    );
  },
};

export default implementation;
