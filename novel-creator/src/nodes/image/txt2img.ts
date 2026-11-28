// ║  节点：文生图                                                   ║
// ║  type: image.txt2img                                            ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/image/txt2img
 */

import type { NodeSpec, ExecutionContext, NodeInstance, APIResponse } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'image.txt2img',
  category: 'image',
  name: '文生图',
  description: '根据文本提示词生成图片',
  inputs: [
    { id: 'prompt', name: '提示词', type: 'string', direction: 'input', required: true },
    { id: 'negativePrompt', name: '反向提示词', type: 'string', direction: 'input', required: false }
  ],
  outputs: [
    { id: 'image', name: '图片', type: 'image', direction: 'output' }
  ],
  params: [
    { id: 'apiConfigId', name: 'API配置', type: 'string', default: '' },
    { id: 'width', name: '宽度', type: 'number', default: 512 },
    { id: 'height', name: '高度', type: 'number', default: 512 },
    { id: 'steps', name: '采样步数', type: 'number', default: 30 },
    { id: 'cfgScale', name: '引导强度', type: 'number', default: 7 },
    { id: 'seed', name: '随机种子', type: 'number', default: -1 }
  ],
  defaultParams: {
    apiConfigId: '',
    width: 512,
    height: 512,
    steps: 30,
    cfgScale: 7,
    seed: -1
  }
};

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const prompt = ctx.getPortValue(node.id, 'prompt') as string | undefined;
  const negativePrompt = ctx.getPortValue(node.id, 'negativePrompt') as string | undefined;
  const { width, height, steps, cfgScale, seed } = node.params;

  if (!prompt) {
    throw new Error('Prompt is required for image generation');
  }

  const seedValue = seed === -1 ? Math.floor(Math.random() * 2147483647) : seed;

  const apiResponse = await ctx.callAPI('image', {
    mode: 'txt2img',
    prompt,
    negative_prompt: negativePrompt || '',
    width,
    height,
    steps,
    cfg_scale: cfgScale,
    seed: seedValue
  });

  const response = apiResponse as APIResponse;
  ctx.setPortValue(node.id, 'image', response.image || '');
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
