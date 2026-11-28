// ║  节点：音乐生成                                                ║
// ║  type: audio.music                                              ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/audio/music
 */

import type { NodeSpec, ExecutionContext, NodeInstance, APIResponse } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'audio.music',
  category: 'audio',
  name: '音乐生成',
  description: '根据描述生成背景音乐',
  inputs: [
    { id: 'prompt', name: '描述', type: 'string', direction: 'input', required: true },
    { id: 'duration', name: '时长(秒)', type: 'any', direction: 'input', required: false }
  ],
  outputs: [
    { id: 'audio', name: '音频', type: 'audio', direction: 'output', required: false }
  ],
  params: [
    { id: 'apiConfigId', name: 'API配置', type: 'string', default: '' }
  ],
  defaultParams: {
    apiConfigId: ''
  }
};

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const prompt = ctx.getPortValue(node.id, 'prompt') as string | undefined;
  const duration = ctx.getPortValue(node.id, 'duration') as number | undefined;
  const { apiConfigId } = node.params;

  if (!prompt) {
    throw new Error('Prompt is required for music generation');
  }

  const apiResponse = await ctx.callAPI('audio', {
    mode: 'music-generation',
    prompt,
    duration: duration || 30
  });

  const response = apiResponse as APIResponse;
  ctx.setPortValue(node.id, 'audio', response.audio || '');
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
