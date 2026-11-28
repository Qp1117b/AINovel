// ║  节点：语音克隆                                                 ║
// ║  type: audio.voice                                              ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/audio/voice
 */

import type { NodeSpec, ExecutionContext, NodeInstance, APIResponse } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'audio.voice',
  category: 'audio',
  name: '语音克隆',
  description: '克隆声音并生成语音',
  inputs: [
    { id: 'text', name: '文本', type: 'string', direction: 'input', required: true },
    { id: 'sample', name: '样本音频', type: 'audio', direction: 'input', required: true }
  ],
  outputs: [
    { id: 'audio', name: '克隆语音', type: 'audio', direction: 'output' }
  ],
  params: [
    { id: 'voiceId', name: '声音ID', type: 'string', default: '' }
  ],
  defaultParams: {
    voiceId: ''
  }
};

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const text = ctx.getPortValue(node.id, 'text') as string | undefined;
  const sample = ctx.getPortValue(node.id, 'sample') as string | undefined;
  const { voiceId } = node.params;

  if (!text) {
    throw new Error('Text is required for voice cloning');
  }

  if (!sample && !voiceId) {
    throw new Error('Either sample audio or voiceId is required');
  }

  const apiResponse = await ctx.callAPI('audio', {
    mode: 'voice-cloning',
    text,
    sample,
    voiceId: voiceId || undefined
  });

  const response = apiResponse as APIResponse;
  ctx.setPortValue(node.id, 'audio', response.audio || '');
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
