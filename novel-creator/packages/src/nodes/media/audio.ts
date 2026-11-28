/**
 * nodes/media/audio —— 章节旁白 / 角色台词配音
 */

import { EngineError } from '../../core/errors.ts';
import type { GenerateMediaRequest } from '../../core/host-port.ts';
import type { MediaAsset } from '../../core/media.ts';
import type { NodeImplementation } from '../../core/registry.ts';
import type { NodeSpec } from '../../core/types.ts';

const spec: NodeSpec = {
  type: 'media.audio_generate',
  category: 'audio',
  name: '语音合成',
  description: '把正文或台词合成语音，输出音频资产与 URL',
  inputs: [
    { id: 'text', name: '朗读文本', type: 'string' },
    { id: 'reference', name: '音色参考', type: 'audio' },
  ],
  outputs: [
    { id: 'audio', name: '音频资产', type: 'audio', required: true },
    { id: 'url', name: 'URL', type: 'string', required: true },
    { id: 'usage', name: '计费', type: 'object' },
  ],
  params: [
    { id: 'text', name: '文本（无连线时使用）', type: 'text', default: '' },
    { id: 'model', name: '模型（空=资源默认）', type: 'string', default: '' },
    { id: 'voiceId', name: '音色 ID', type: 'string', default: '' },
    { id: 'speed', name: '语速', type: 'number', default: 1, min: 0.5, max: 2 },
    { id: 'emotion', name: '情绪', type: 'string', default: '' },
    { id: 'format', name: '格式', type: 'string', default: 'mp3' },
  ],
};

const implementation: NodeImplementation = {
  spec,
  async compute(node, ctx) {
    if (!ctx.host.capabilities().audio || typeof ctx.host.generateMedia !== 'function') {
      throw new EngineError('host', '当前宿主未配置音频能力，请先在资源面板设置语音供应商', node.id);
    }
    const text = (ctx.inputOptional<string>('text') ?? ctx.paramOrDefault<string>('text', '')).trim();
    if (!text) throw new EngineError('validation', '朗读文本为空：请连接 text 或填写参数', node.id);
    const model = ctx.paramOrDefault<string>('model', '').trim();
    const voiceId = ctx.paramOrDefault<string>('voiceId', '').trim();
    const emotion = ctx.paramOrDefault<string>('emotion', '').trim();
    const request: GenerateMediaRequest = {
      kind: 'audio',
      prompt: text,
      speed: ctx.paramOrDefault<number>('speed', 1),
      format: ctx.paramOrDefault<string>('format', 'mp3'),
      signal: ctx.signal,
      onProgress: (message) => ctx.log('info', message),
    };
    if (model) request.model = model;
    if (voiceId) request.voiceId = voiceId;
    if (emotion) request.emotion = emotion;
    const result = await ctx.host.generateMedia(request);
    const asset: MediaAsset = { ...result.asset, role: 'voiceover' };
    ctx.output('audio', asset);
    ctx.output('url', asset.url);
    ctx.output('usage', result.usage);
    ctx.addUsage({ inputTokens: 0, outputTokens: 0, provider: result.usage.provider, model: result.usage.model, units: 1 });
  },
};

export default implementation;
