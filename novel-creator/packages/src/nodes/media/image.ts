/**
 * nodes/media/image —— 文生图 / 参考图生图
 * 供应商细节在 host/media；节点只声明能力与参数。
 */

import { EngineError } from '../../core/errors.ts';
import type { GenerateMediaRequest } from '../../core/host-port.ts';
import type { MediaAsset } from '../../core/media.ts';
import { isMediaAsset } from '../../core/media.ts';
import type { NodeImplementation } from '../../core/registry.ts';
import type { NodeSpec } from '../../core/types.ts';

const spec: NodeSpec = {
  type: 'media.image_generate',
  category: 'image',
  name: '图像生成',
  description: '调用图像供应商生成插画；可接参考图，输出资产引用与 URL',
  inputs: [
    { id: 'prompt', name: '画面提示词', type: 'string' },
    { id: 'reference', name: '参考图', type: 'image' },
  ],
  outputs: [
    { id: 'image', name: '图像资产', type: 'image', required: true },
    { id: 'url', name: 'URL', type: 'string', required: true },
    { id: 'usage', name: '计费', type: 'object' },
  ],
  params: [
    { id: 'prompt', name: '提示词（无连线时使用）', type: 'text', default: '' },
    { id: 'model', name: '模型（空=资源默认）', type: 'string', default: '' },
    { id: 'size', name: '尺寸', type: 'string', default: '1024x1024' },
    { id: 'negativePrompt', name: '避免元素', type: 'text', default: '' },
    { id: 'seed', name: '种子（0=随机）', type: 'number', default: 0, min: 0, max: 2147483647 },
  ],
};

const implementation: NodeImplementation = {
  spec,
  async compute(node, ctx) {
    if (!ctx.host.capabilities().image || typeof ctx.host.generateMedia !== 'function') {
      throw new EngineError('host', '当前宿主未配置图像能力，请先在资源面板设置图像供应商', node.id);
    }
    const prompt = (ctx.inputOptional<string>('prompt') ?? ctx.paramOrDefault<string>('prompt', '')).trim();
    if (!prompt) throw new EngineError('validation', '图像提示词为空：请连接 prompt 或填写参数', node.id);
    const reference = ctx.inputOptional<unknown>('reference');
    const model = ctx.paramOrDefault<string>('model', '').trim();
    const seed = ctx.paramOrDefault<number>('seed', 0);
    const request: GenerateMediaRequest = {
      kind: 'image',
      prompt,
      size: ctx.paramOrDefault<string>('size', '1024x1024'),
      negativePrompt: ctx.paramOrDefault<string>('negativePrompt', ''),
      signal: ctx.signal,
      onProgress: (message) => ctx.log('info', message),
    };
    if (model) request.model = model;
    if (seed > 0) request.seed = seed;
    if (isMediaAsset(reference, 'image')) request.imageUrl = reference.url;
    const result = await ctx.host.generateMedia(request);
    const asset: MediaAsset = { ...result.asset, role: 'illustration' };
    ctx.output('image', asset);
    ctx.output('url', asset.url);
    ctx.output('usage', result.usage);
    ctx.addUsage({ inputTokens: 0, outputTokens: 0, provider: result.usage.provider, model: result.usage.model, units: 1 });
  },
};

export default implementation;
