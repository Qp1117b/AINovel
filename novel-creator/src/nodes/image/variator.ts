// ║  节点：变体图                                                   ║
// ║  type: image.variator                                           ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/image/variator
 */

import type { NodeSpec, ExecutionContext, NodeInstance, APIResponse } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'image.variator',
  category: 'image',
  name: '变体图',
  description: '基于原图生成变体',
  inputs: [
    { id: 'image', name: '原图', type: 'image', direction: 'input', required: true },
    { id: 'prompt', name: '提示词', type: 'string', direction: 'input', required: false }
  ],
  outputs: [
    { id: 'image', name: '变体图', type: 'image', direction: 'output' }
  ],
  params: [
    { id: 'strength', name: '变化强度', type: 'number', min: 0, max: 1, default: 0.5 },
    { id: 'seed', name: '随机种子', type: 'number', default: -1 }
  ],
  defaultParams: {
    strength: 0.5,
    seed: -1
  }
};

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const image = ctx.getPortValue(node.id, 'image') as string | undefined;
  const prompt = ctx.getPortValue(node.id, 'prompt') as string | undefined;
  const { strength, seed } = node.params;

  if (!image) {
    throw new Error('Original image is required for variation');
  }

  const seedValue = seed === -1 ? Math.floor(Math.random() * 2147483647) : seed;

  const apiResponse = await ctx.callAPI('image', {
    mode: 'variation',
    image,
    prompt: prompt || '',
    strength,
    seed: seedValue
  });

  const response = apiResponse as APIResponse;
  ctx.setPortValue(node.id, 'image', response.image || '');
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
