/**
 * templates/simple-story —— 内置最小模板
 * 端口名全部来自 NodeSpec：user_input.result / template.topic / llm.prompt / chapter.content。
 */

import type { Workflow } from '../core/types.ts';

export const simpleStory: Workflow = {
  id: 'simple-story',
  name: '简单故事生成',
  version: '2.0',
  nodes: [
    {
      id: 'topic',
      type: 'io.user_input',
      params: { prompt: '这一章想写什么？', mode: 'text' },
      position: { x: 0, y: 0 },
    },
    {
      id: 'prompt',
      type: 'util.template',
      params: { template: '请围绕「{{topic}}」写一段小说正文，300 字以内，只输出正文。' },
      position: { x: 280, y: 0 },
    },
    {
      id: 'draft',
      type: 'llm.generate',
      params: { modelRole: 'draft', model: 'mock-1', temperature: 0.8, maxTokens: 400 },
      position: { x: 560, y: 0 },
    },
    {
      id: 'chapter',
      type: 'io.chapter',
      params: { index: 1, title: '第一章' },
      position: { x: 840, y: 0 },
    },
  ],
  connections: [
    { from: 'topic:result', to: 'prompt:topic' },
    { from: 'prompt:text', to: 'draft:prompt' },
    { from: 'draft:text', to: 'chapter:content' },
  ],
};
