// ║  节点：条件分支                                                 ║
// ║  type: control.branch                                            ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module nodes/control/branch
 */

import type { NodeSpec, ExecutionContext, NodeInstance } from '../../core/types';
import { registerNode } from '../../core/node-registry';

const SPEC: NodeSpec = {
  type: 'control.branch',
  category: 'control',
  name: '条件分支',
  description: '根据条件选择执行路径',
  inputs: [
    { id: 'condition', name: '条件', type: 'string', direction: 'input', required: true },
    { id: 'trueInput', name: 'True分支', type: 'any', direction: 'input', required: false },
    { id: 'falseInput', name: 'False分支', type: 'any', direction: 'input', required: false }
  ],
  outputs: [
    { id: 'trueOutput', name: 'True输出', type: 'any', direction: 'output' },
    { id: 'falseOutput', name: 'False输出', type: 'any', direction: 'output' }
  ],
  params: [
    { id: 'conditionType', name: '条件类型', type: 'select', 
      options: ['contains', 'equals', 'regex', 'exists', 'custom'], default: 'contains' },
    { id: 'pattern', name: '匹配模式', type: 'string', default: '' }
  ],
  defaultParams: {
    conditionType: 'contains',
    pattern: ''
  }
};

function evaluateCondition(condition: string, type: string, pattern: string): boolean {
  switch (type) {
    case 'contains':
      return condition.includes(pattern);
    case 'equals':
      return condition === pattern;
    case 'regex':
      try {
        return new RegExp(pattern).test(condition);
      } catch {
        return false;
      }
    case 'exists':
      return condition != null && condition !== '';
    case 'custom':
      return false;
    default:
      return false;
  }
}

async function compute(node: NodeInstance, ctx: ExecutionContext): Promise<void> {
  const condition = ctx.getPortValue(node.id, 'condition') as string | undefined;
  const trueInput = ctx.getPortValue(node.id, 'trueInput');
  const falseInput = ctx.getPortValue(node.id, 'falseInput');
  const { conditionType, pattern } = node.params;

  const result = condition
    ? evaluateCondition(condition, conditionType as string, pattern as string)
    : false;

  ctx.setPortValue(node.id, 'trueOutput', result ? trueInput : undefined);
  ctx.setPortValue(node.id, 'falseOutput', result ? undefined : falseInput);
}

export function register(): void {
  registerNode({ ...SPEC, compute });
}

export { SPEC };
