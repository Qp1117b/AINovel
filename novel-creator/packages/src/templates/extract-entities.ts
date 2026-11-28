/**
 * templates/extract-entities —— 辅助运行：从一章正文抽取实体
 * 不落章节、不产生用户可见产物，只把 entities 交给服务层合并进档案。
 */

import type { Workflow } from '../core/types.ts';

export const extractEntitiesWorkflow: Workflow = {
  id: 'extract-entities',
  name: '实体抽取',
  version: '2.0',
  nodes: [
    {
      id: 'extract',
      type: 'llm.extract_entities',
      params: { modelRole: 'extract', model: 'mock-1', maxEntities: 8 },
      position: { x: 0, y: 0 },
    },
  ],
  connections: [],
};
