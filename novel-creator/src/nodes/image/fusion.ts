// ║  节点：融合图                                                   ║
// ║  type: image.fusion                                             ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/image/fusion
 */

import type { NodeSpec, ExecutionContext, NodeInstance, APIResponse } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'image.fusion',
  category: 'image',
  name: '融合图',
  description: '融合多张图片生成新图',
  inputs: [
    { id: 'image1', name: '图片1', type: 'image', direction: 'input', required: true },
    { id: 'image2', name: '图片2', type: 'image', direction: 'input', required: true },
    { id: 'prompt', name: '提示词', type: 'string', direction: 'input', required: false }
  ],
  outputs: [
    { id: 'image', name: '融合图', type: 'image', direction: 'output' }
  ],
  params: [
    { id: 'strength', name: '融合强度', type: 'number', min: 0, max: 1, default: 0.5 }
  ],
  defaultParams: {
    strength: 0.5
  }
};

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const image1 = ctx.getPortValue(node.id, 'image1') as string | undefined;
  const image2 = ctx.getPortValue(node.id, 'image2') as string | undefined;
  const prompt = ctx.getPortValue(node.id, 'prompt') as string | undefined;
  const { strength } = node.params;

  if (!image1 || !image2) {
    throw new Error('Two images are required for fusion');
  }

  const apiResponse = await ctx.callAPI('image', {
    mode: 'fusion',
    images: [image1, image2],
    prompt: prompt || '',
    strength
  });

  const response = apiResponse as APIResponse;
  ctx.setPortValue(node.id, 'image', response.image || '');
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
