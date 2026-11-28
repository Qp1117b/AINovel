// ║  节点：变量操作                                                 ║
// ║  type: util.variable                                            ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/util/variable
 */

import type { NodeSpec, ExecutionContext, NodeInstance } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'util.variable',
  category: 'utility',
  name: '变量操作',
  description: '读取或修改变量',
  inputs: [
    { id: 'key', name: '键', type: 'string', direction: 'input', required: true },
    { id: 'value', name: '值', type: 'any', direction: 'input', required: false }
  ],
  outputs: [
    { id: 'result', name: '结果', type: 'any', direction: 'output' }
  ],
  params: [
    { id: 'operation', name: '操作', type: 'select', options: ['get', 'set', 'increment', 'decrement', 'delete'], default: 'get' },
    { id: 'initialValue', name: '初始值', type: 'json', default: null }
  ],
  defaultParams: {
    operation: 'get',
    initialValue: null
  }
};

const variableStore = new Map<string, unknown>();

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const key = ctx.getPortValue(node.id, 'key') as string | undefined;
  const value = ctx.getPortValue(node.id, 'value');
  const { operation, initialValue } = node.params;

  if (!key) {
    throw new Error('Key is required for variable operation');
  }

  let result: unknown;

  switch (operation) {
    case 'get':
      result = variableStore.has(key) ? variableStore.get(key) : initialValue;
      break;
    case 'set':
      variableStore.set(key, value);
      result = value;
      break;
    case 'increment': {
      const current = variableStore.has(key) ? variableStore.get(key) as number : (initialValue as number) || 0;
      const newVal = current + 1;
      variableStore.set(key, newVal);
      result = newVal;
      break;
    }
    case 'decrement': {
      const current = variableStore.has(key) ? variableStore.get(key) as number : (initialValue as number) || 0;
      const newVal = current - 1;
      variableStore.set(key, newVal);
      result = newVal;
      break;
    }
    case 'delete':
      variableStore.delete(key);
      result = undefined;
      break;
    default:
      result = variableStore.get(key);
  }

  ctx.setPortValue(node.id, 'result', result);
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
