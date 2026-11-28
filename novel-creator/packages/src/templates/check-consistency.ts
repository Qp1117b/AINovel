/**
 * templates/check-consistency —— 辅助运行：审校一章与档案是否矛盾
 * 只报告问题，不改章节、不阻断落库。
 */

import type { Workflow } from '../core/types.ts';

export const checkConsistencyWorkflow: Workflow = {
  id: 'check-consistency',
  name: '一致性审校',
  version: '2.0',
  nodes: [
    {
      id: 'check',
      type: 'llm.check_consistency',
      params: { modelRole: 'review', model: 'mock-1', maxIssues: 10 },
      position: { x: 0, y: 0 },
    },
  ],
  connections: [],
};
