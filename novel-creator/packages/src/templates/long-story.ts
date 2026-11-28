/**
 * templates/long-story —— 长篇章节模板
 * 本章指令/世界书/实体档案/上一章/检索片段都由运行变量注入，
 * 统一进 context.assemble 按预算装配，再交给生成节点。
 */

import type { Workflow } from '../core/types.ts';

export const longStory: Workflow = {
  id: 'long-story',
  name: '长篇章节（预算上下文）',
  version: '2.0',
  nodes: [
    {
      id: 'context',
      type: 'context.assemble',
      params: { budgetTokens: 6000 },
      position: { x: 0, y: 0 },
    },
    {
      id: 'draft',
      type: 'llm.generate',
      params: {
        modelRole: 'draft',
        model: 'mock-1',
        temperature: 0.8,
        maxTokens: 900,
        system:
          '你是中文小说作者。只输出下一章正文，不要解释、不要复述资料、不要向用户提问；保持人物、地点与已有事实一致。',
      },
      position: { x: 280, y: 0 },
    },
    {
      id: 'chapter',
      type: 'io.chapter',
      params: { index: 1, title: '第一章' },
      position: { x: 560, y: 0 },
    },
  ],
  connections: [
    { from: 'context:context', to: 'draft:prompt' },
    { from: 'draft:text', to: 'chapter:content' },
  ],
};
