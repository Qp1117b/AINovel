// ║  工作流模板                                                       ║
// ║  预设工作流帮助用户快速上手                                        ║
// ╚══════════════════════════════════════════════════════════════════╝

import type { Workflow } from '../core/types';

export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  workflow: Omit<Workflow, 'id' | 'metadata'> & { id?: string; metadata?: Partial<Workflow['metadata']> };
}

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    id: 'simple-story',
    name: '简单故事生成',
    description: '使用 LLM 生成一段简短的故事',
    category: '入门',
    icon: '📖',
    workflow: {
      name: '简单故事生成',
      version: '2.0',
      nodes: [
        {
          id: 'user-input-1',
          type: 'io.user-input',
          position: { x: 100, y: 200 },
          params: { prompt: '请写一个关于友情的短故事（200字）' },
          inputs: {},
          outputs: {},
          state: 'idle'
        },
        {
          id: 'llm-gen-1',
          type: 'llm.generate',
          position: { x: 400, y: 200 },
          params: { model: 'gpt-4', temperature: 0.7, maxTokens: 2000 },
          inputs: { prompt: { fromNode: 'user-input-1', fromPort: 'value' } },
          outputs: {},
          state: 'idle'
        },
        {
          id: 'chapter-1',
          type: 'io.chapter',
          position: { x: 700, y: 200 },
          params: { title: '新章节', summary: '' },
          inputs: { content: { fromNode: 'llm-gen-1', fromPort: 'result' } },
          outputs: {},
          state: 'idle'
        }
      ],
      connections: [
        { id: 'c1', from: 'user-input-1:value', to: 'llm-gen-1:prompt' },
        { id: 'c2', from: 'llm-gen-1:result', to: 'chapter-1:content' }
      ]
    }
  },
  {
    id: 'image-story',
    name: '图文故事',
    description: '生成故事并配上插图',
    category: '创作',
    icon: '🎨',
    workflow: {
      name: '图文故事',
      version: '2.0',
      nodes: [
        {
          id: 'user-input-1',
          type: 'io.user-input',
          position: { x: 100, y: 200 },
          params: { prompt: '请写一个小女孩和魔法森林的奇幻故事' },
          inputs: {},
          outputs: {},
          state: 'idle'
        },
        {
          id: 'llm-gen-1',
          type: 'llm.generate',
          position: { x: 400, y: 200 },
          params: { model: 'gpt-4', temperature: 0.8, maxTokens: 3000 },
          inputs: { prompt: { fromNode: 'user-input-1', fromPort: 'value' } },
          outputs: {},
          state: 'idle'
        },
        {
          id: 'txt2img-1',
          type: 'image.txt2img',
          position: { x: 400, y: 380 },
          params: { model: 'stable-diffusion-xl', width: 1024, height: 1024, steps: 30 },
          inputs: { prompt: { fromNode: 'llm-gen-1', fromPort: 'result' } },
          outputs: {},
          state: 'idle'
        },
        {
          id: 'chapter-1',
          type: 'io.chapter',
          position: { x: 700, y: 200 },
          params: { title: '奇幻故事', summary: '' },
          inputs: { content: { fromNode: 'llm-gen-1', fromPort: 'result' }, image: { fromNode: 'txt2img-1', fromPort: 'image' } },
          outputs: {},
          state: 'idle'
        }
      ],
      connections: [
        { id: 'c1', from: 'user-input-1:value', to: 'llm-gen-1:prompt' },
        { id: 'c2', from: 'llm-gen-1:result', to: 'txt2img-1:prompt' },
        { id: 'c3', from: 'llm-gen-1:result', to: 'chapter-1:content' },
        { id: 'c4', from: 'txt2img-1:image', to: 'chapter-1:image' }
      ]
    }
  },
  {
    id: 'roleplay-chat',
    name: '角色扮演对话',
    description: '与角色进行互动对话',
    category: '互动',
    icon: '💬',
    workflow: {
      name: '角色扮演对话',
      version: '2.0',
      nodes: [
        {
          id: 'roles-1',
          type: 'llm.roles',
          position: { x: 100, y: 100 },
          params: { systemPrompt: '你是一个友善的AI助手，名叫小精灵。' },
          inputs: {},
          outputs: {},
          state: 'idle'
        },
        {
          id: 'user-input-1',
          type: 'io.user-input',
          position: { x: 100, y: 280 },
          params: { prompt: '请输入你想说的话' },
          inputs: {},
          outputs: {},
          state: 'idle'
        },
        {
          id: 'memory-1',
          type: 'io.memory',
          position: { x: 350, y: 280 },
          params: { mode: 'all', maxItems: 10 },
          inputs: { input: { fromNode: 'user-input-1', fromPort: 'value' } },
          outputs: {},
          state: 'idle'
        },
        {
          id: 'template-1',
          type: 'llm.template',
          position: { x: 350, y: 100 },
          params: { template: '角色设定：{{system}}\n\n历史记录：{{memory}}\n\n用户：{{input}}\n\n助手：' },
          inputs: { system: { fromNode: 'roles-1', fromPort: 'system' }, memory: { fromNode: 'memory-1', fromPort: 'output' }, input: { fromNode: 'user-input-1', fromPort: 'value' } },
          outputs: {},
          state: 'idle'
        },
        {
          id: 'llm-gen-1',
          type: 'llm.generate',
          position: { x: 600, y: 200 },
          params: { model: 'gpt-4', temperature: 0.9, maxTokens: 2000 },
          inputs: { prompt: { fromNode: 'template-1', fromPort: 'output' } },
          outputs: {},
          state: 'idle'
        }
      ],
      connections: [
        { id: 'c1', from: 'user-input-1:value', to: 'memory-1:input' },
        { id: 'c2', from: 'roles-1:system', to: 'template-1:system' },
        { id: 'c3', from: 'memory-1:output', to: 'template-1:memory' },
        { id: 'c4', from: 'user-input-1:value', to: 'template-1:input' },
        { id: 'c5', from: 'template-1:output', to: 'llm-gen-1:prompt' }
      ]
    }
  },
  {
    id: 'voice-over',
    name: '语音朗读',
    description: '将文本转换为语音朗读',
    category: '音频',
    icon: '🎙',
    workflow: {
      name: '语音朗读',
      version: '2.0',
      nodes: [
        {
          id: 'user-input-1',
          type: 'io.user-input',
          position: { x: 100, y: 200 },
          params: { prompt: '请输入要朗读的文本' },
          inputs: {},
          outputs: {},
          state: 'idle'
        },
        {
          id: 'llm-gen-1',
          type: 'llm.generate',
          position: { x: 350, y: 200 },
          params: { model: 'gpt-4', temperature: 0.7, maxTokens: 2000 },
          inputs: { prompt: { fromNode: 'user-input-1', fromPort: 'value' } },
          outputs: {},
          state: 'idle'
        },
        {
          id: 'voice-1',
          type: 'audio.voice',
          position: { x: 600, y: 200 },
          params: { voiceId: 'elevenlabs_default', speed: 1.0 },
          inputs: { text: { fromNode: 'llm-gen-1', fromPort: 'result' } },
          outputs: {},
          state: 'idle'
        }
      ],
      connections: [
        { id: 'c1', from: 'user-input-1:value', to: 'llm-gen-1:prompt' },
        { id: 'c2', from: 'llm-gen-1:result', to: 'voice-1:text' }
      ]
    }
  },
  {
    id: 'branching-story',
    name: '分支故事',
    description: '根据选择产生不同分支的故事',
    category: '高级',
    icon: '🌳',
    workflow: {
      name: '分支故事',
      version: '2.0',
      nodes: [
        {
          id: 'user-input-1',
          type: 'io.user-input',
          position: { x: 100, y: 200 },
          params: { prompt: '故事开头：勇敢的冒险者来到分岔路口...', inputMode: 'select', options: ['左边的森林', '右边的山洞', '中间的桥梁'] },
          inputs: {},
          outputs: {},
          state: 'idle'
        },
        {
          id: 'branch-1',
          type: 'control.branch',
          position: { x: 400, y: 200 },
          params: { branches: ['左边的森林', '右边的山洞', '中间的桥梁'] },
          inputs: { input: { fromNode: 'user-input-1', fromPort: 'value' } },
          outputs: {},
          state: 'idle'
        },
        {
          id: 'llm-gen-left',
          type: 'llm.generate',
          position: { x: 650, y: 80 },
          params: { model: 'gpt-4', temperature: 0.8, maxTokens: 2000 },
          inputs: { prompt: { fromNode: 'user-input-1', fromPort: 'value' } },
          outputs: {},
          state: 'idle'
        },
        {
          id: 'llm-gen-right',
          type: 'llm.generate',
          position: { x: 650, y: 200 },
          params: { model: 'gpt-4', temperature: 0.8, maxTokens: 2000 },
          inputs: { prompt: { fromNode: 'user-input-1', fromPort: 'value' } },
          outputs: {},
          state: 'idle'
        },
        {
          id: 'llm-gen-mid',
          type: 'llm.generate',
          position: { x: 650, y: 320 },
          params: { model: 'gpt-4', temperature: 0.8, maxTokens: 2000 },
          inputs: { prompt: { fromNode: 'user-input-1', fromPort: 'value' } },
          outputs: {},
          state: 'idle'
        },
        {
          id: 'merge-1',
          type: 'control.merge',
          position: { x: 900, y: 200 },
          params: { mode: 'first' },
          inputs: { input1: { fromNode: 'llm-gen-left', fromPort: 'result' }, input2: { fromNode: 'llm-gen-right', fromPort: 'result' }, input3: { fromNode: 'llm-gen-mid', fromPort: 'result' } },
          outputs: {},
          state: 'idle'
        },
        {
          id: 'chapter-1',
          type: 'io.chapter',
          position: { x: 1150, y: 200 },
          params: { title: '分支故事', summary: '' },
          inputs: { content: { fromNode: 'merge-1', fromPort: 'output' } },
          outputs: {},
          state: 'idle'
        }
      ],
      connections: [
        { id: 'c1', from: 'user-input-1:value', to: 'branch-1:input' },
        { id: 'c2', from: 'branch-1:output1', to: 'llm-gen-left:prompt' },
        { id: 'c3', from: 'branch-1:output2', to: 'llm-gen-right:prompt' },
        { id: 'c4', from: 'branch-1:output3', to: 'llm-gen-mid:prompt' },
        { id: 'c5', from: 'llm-gen-left:result', to: 'merge-1:input1' },
        { id: 'c6', from: 'llm-gen-right:result', to: 'merge-1:input2' },
        { id: 'c7', from: 'llm-gen-mid:result', to: 'merge-1:input3' },
        { id: 'c8', from: 'merge-1:output', to: 'chapter-1:content' }
      ]
    }
  }
];

export function getTemplatesByCategory(): Record<string, WorkflowTemplate[]> {
  const result: Record<string, WorkflowTemplate[]> = {};
  for (const t of WORKFLOW_TEMPLATES) {
    if (!result[t.category]) result[t.category] = [];
    result[t.category].push(t);
  }
  return result;
}

export function getTemplate(id: string): WorkflowTemplate | undefined {
  return WORKFLOW_TEMPLATES.find(t => t.id === id);
}