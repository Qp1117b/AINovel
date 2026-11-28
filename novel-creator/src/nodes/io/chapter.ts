// ║  节点：章节输出                                                 ║
// ║  type: io.chapter                                               ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/io/chapter
 */

import type { NodeSpec, ExecutionContext, NodeInstance } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'io.chapter',
  category: 'io',
  name: '章节输出',
  description: '输出章节到历史记录',
  inputs: [
    { id: 'content', name: '内容', type: 'string', direction: 'input', required: true },
    { id: 'title', name: '标题', type: 'string', direction: 'input', required: false }
  ],
  outputs: [],
  params: [
    { id: 'chapterNumber', name: '章节号', type: 'number', default: 1 }
  ],
  defaultParams: {
    chapterNumber: 1
  }
};

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const content = ctx.getPortValue(node.id, 'content') as string | undefined;
  const title = ctx.getPortValue(node.id, 'title') as string | undefined;
  const { chapterNumber } = node.params;

  if (!content) {
    throw new Error('Content is required for chapter output');
  }

  ctx.emit('chapterOutput', {
    nodeId: node.id,
    chapterNumber: chapterNumber as number,
    title: title || `第${chapterNumber}章`,
    content
  });
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
