// ║  节点：音频编辑                                                 ║
// ║  type: audio.edit                                               ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/audio/edit
 */

import type { NodeSpec, ExecutionContext, NodeInstance, APIResponse } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'audio.edit',
  category: 'audio',
  name: '音频编辑',
  description: '编辑音频文件',
  inputs: [
    { id: 'audio', name: '音频', type: 'audio', direction: 'input', required: true },
    { id: 'command', name: '编辑命令', type: 'string', direction: 'input', required: false }
  ],
  outputs: [
    { id: 'audio', name: '编辑后音频', type: 'audio', direction: 'output' }
  ],
  params: [
    { id: 'tool', name: '工具', type: 'select', options: ['trim', 'fade', 'volume', 'concat'], default: 'trim' }
  ],
  defaultParams: {
    tool: 'trim'
  }
};

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const audio = ctx.getPortValue(node.id, 'audio') as string | undefined;
  const command = ctx.getPortValue(node.id, 'command') as string | undefined;
  const { tool } = node.params;

  if (!audio) {
    throw new Error('Audio is required for editing');
  }

  const apiResponse = await ctx.callAPI('audio', {
    mode: 'audio-editing',
    audio,
    tool,
    command: command || ''
  });

  const response = apiResponse as APIResponse;
  ctx.setPortValue(node.id, 'audio', response.audio || '');
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
