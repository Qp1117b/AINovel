// ║  节点：JSON 解析                                                ║
// ║  type: util.json_parse                                          ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/util/json-parse
 */

import type { NodeSpec, ExecutionContext, NodeInstance } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'util.json_parse',
  category: 'utility',
  name: 'JSON 解析',
  description: '解析 JSON 字符串为对象',
  inputs: [
    { id: 'input', name: '输入', type: 'string', direction: 'input', required: true }
  ],
  outputs: [
    { id: 'result', name: '结果', type: 'object', direction: 'output' }
  ],
  params: [
    { id: 'fallback', name: '失败默认值', type: 'json', default: '{}' }
  ],
  defaultParams: {
    fallback: '{}'
  }
};

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const input = ctx.getPortValue(node.id, 'input') as string | undefined;
  const { fallback } = node.params;

  if (!input) {
    throw new Error('Input string is required');
  }

  try {
    const result = JSON.parse(input);
    ctx.setPortValue(node.id, 'result', result);
  } catch {
    const fallbackObj = typeof fallback === 'string' ? JSON.parse(fallback) : fallback;
    ctx.setPortValue(node.id, 'result', fallbackObj);
  }
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
