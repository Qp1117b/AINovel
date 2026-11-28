/**
 * nodes/llm/generate —— 文本生成
 * 只通过 ctx.host.generateText 出站，节点本身不知道是酒馆还是桌面端。
 */

import { EngineError } from '../../core/errors.ts';
import type { GenerateTextRequest } from '../../core/host-port.ts';
import type { NodeImplementation } from '../../core/registry.ts';
import type { NodeSpec } from '../../core/types.ts';

const spec: NodeSpec = {
  type: 'llm.generate',
  category: 'llm',
  name: '文本生成',
  description: '调用宿主文本模型，返回生成结果与用量',
  inputs: [
    { id: 'prompt', name: '提示词', type: 'string', required: true },
    { id: 'system', name: '系统提示', type: 'string' },
  ],
  outputs: [
    { id: 'text', name: '正文', type: 'string', required: true },
    { id: 'usage', name: '用量', type: 'object' },
  ],
  params: [
    {
      id: 'modelRole',
      name: '模型角色',
      type: 'select',
      default: '',
      options: ['', 'draft', 'review', 'extract'],
    },
    { id: 'model', name: '模型', type: 'string', default: 'mock-1' },
    { id: 'temperature', name: '温度', type: 'number', default: 0.7, min: 0, max: 2 },
    { id: 'maxTokens', name: '最大 Token', type: 'number', default: 2000, min: 1, max: 32000 },
    { id: 'system', name: '系统提示', type: 'string', default: '' },
  ],
  implVersion: '2',
};

const implementation: NodeImplementation = {
  spec,
  async compute(node, ctx) {
    if (!ctx.host.capabilities().text) {
      throw new EngineError('host', '当前宿主不支持文本生成', node.id);
    }

    const prompt = ctx.input<string>('prompt');
    const system =
      ctx.inputOptional<string>('system') ?? ctx.paramOrDefault<string>('system', '') ?? '';
    const model = ctx.paramOrDefault<string>('model', 'mock-1');
    const modelRole = (ctx.paramOrDefault<string>('modelRole', '') ?? '').trim();
    const temperature = ctx.paramOrDefault<number>('temperature', 0.7);
    const maxTokens = ctx.paramOrDefault<number>('maxTokens', 2000);

    const request: GenerateTextRequest = {
      prompt,
      model,
      temperature,
      maxTokens,
      signal: ctx.signal,
      onToken: (delta) => ctx.stream(delta),
    };
    if (modelRole !== '') request.modelRole = modelRole;
    if (system !== undefined && system !== '') request.system = system;

    const result = await ctx.host.generateText(request);

    ctx.output('text', result.text);
    ctx.output('usage', result.usage);
    ctx.addUsage(result.usage);
  },
};

export default implementation;
