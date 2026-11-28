/**
 * nodes/media/video —— 文生视频 / 图生视频
 */

import { EngineError } from '../../core/errors.ts';
import type { GenerateMediaRequest } from '../../core/host-port.ts';
import type { MediaAsset } from '../../core/media.ts';
import { isMediaAsset } from '../../core/media.ts';
import type { NodeImplementation } from '../../core/registry.ts';
import type { NodeSpec } from '../../core/types.ts';

const spec: NodeSpec = {
  type: 'media.video_generate',
  category: 'video',
  name: '视频生成',
  description: '调用 Seedance / Hailuo 等异步视频供应商，轮询完成后输出视频资产',
  inputs: [
    { id: 'prompt', name: '镜头提示词', type: 'string' },
    { id: 'image', name: '首帧图', type: 'image' },
  ],
  outputs: [
    { id: 'video', name: '视频资产', type: 'video', required: true },
    { id: 'url', name: 'URL', type: 'string', required: true },
    { id: 'usage', name: '计费', type: 'object' },
  ],
  params: [
    { id: 'prompt', name: '提示词（无连线时使用）', type: 'text', default: '' },
    { id: 'model', name: '模型（空=资源默认）', type: 'string', default: '' },
    { id: 'duration', name: '时长（秒）', type: 'number', default: 5, min: 1, max: 30 },
    { id: 'ratio', name: '画幅', type: 'string', default: '16:9' },
    { id: 'resolution', name: '分辨率', type: 'string', default: '720p' },
    { id: 'audio', name: '生成音频', type: 'boolean', default: false },
  ],
};

const implementation: NodeImplementation = {
  spec,
  async compute(node, ctx) {
    if (!ctx.host.capabilities().video || typeof ctx.host.generateMedia !== 'function') {
      throw new EngineError('host', '当前宿主未配置视频能力，请先在资源面板设置视频供应商', node.id);
    }
    const prompt = (ctx.inputOptional<string>('prompt') ?? ctx.paramOrDefault<string>('prompt', '')).trim();
    if (!prompt) throw new EngineError('validation', '视频提示词为空：请连接 prompt 或填写参数', node.id);
    const image = ctx.inputOptional<unknown>('image');
    const model = ctx.paramOrDefault<string>('model', '').trim();
    const request: GenerateMediaRequest = {
      kind: 'video',
      prompt,
      duration: ctx.paramOrDefault<number>('duration', 5),
      ratio: ctx.paramOrDefault<string>('ratio', '16:9'),
      resolution: ctx.paramOrDefault<string>('resolution', '720p'),
      signal: ctx.signal,
      onProgress: (message) => ctx.log('info', message),
    };
    if (model) request.model = model;
    if (ctx.paramOrDefault<boolean>('audio', false)) request.emotion = 'audio';
    if (isMediaAsset(image, 'image')) request.imageUrl = image.url;
    const result = await ctx.host.generateMedia(request);
    const asset: MediaAsset = { ...result.asset, role: 'clip' };
    ctx.output('video', asset);
    ctx.output('url', asset.url);
    ctx.output('usage', result.usage);
    ctx.addUsage({ inputTokens: 0, outputTokens: 0, provider: result.usage.provider, model: result.usage.model, units: 1 });
  },
};

export default implementation;
