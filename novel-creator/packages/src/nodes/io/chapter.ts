/**
 * nodes/io/chapter —— 章节落盘
 * 产物是结构化 Chapter 对象，正文不再塞回提示词或世界书文本里。
 */

import { EngineError } from '../../core/errors.ts';
import type { NodeImplementation } from '../../core/registry.ts';
import type { ChapterDraft } from '../../core/host-port.ts';
import type { NodeSpec } from '../../core/types.ts';

const spec: NodeSpec = {
  type: 'io.chapter',
  category: 'io',
  name: '章节产出',
  description: '把正文落成章节对象并交给宿主持久化',
  inputs: [{ id: 'content', name: '正文', type: 'string', required: true }],
  outputs: [{ id: 'chapter', name: '章节', type: 'object', required: true }],
  params: [
    { id: 'index', name: '章节序号', type: 'number', default: 1, min: 1 },
    { id: 'title', name: '章节标题', type: 'string', default: '第一章' },
  ],
};

const implementation: NodeImplementation = {
  spec,
  async compute(node, ctx) {
    const content = ctx.input<string>('content');
    const index = ctx.paramOrDefault<number>('index', 1);
    const title = ctx.paramOrDefault<string>('title', `第 ${index} 章`);

    if (!ctx.host.saveChapter) {
      throw new EngineError('host', '当前宿主不支持章节落盘', node.id);
    }

    const chapter: ChapterDraft = { index, title, content };
    await ctx.host.saveChapter(chapter);
    ctx.output('chapter', chapter);
  },
};

export default implementation;
