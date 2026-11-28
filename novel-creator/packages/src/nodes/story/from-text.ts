/**
 * nodes/story/from-text —— 把带场景标题的生成稿转成故事图
 *
 * 适合“补齐草稿 → 门禁复检”链路：模型按 `## 场景标题` 输出，节点拆成场景并串成主线；
 * 可选把一张图/一段音频挂到首个场景，先跑通 vertical slice。
 */

import { EngineError } from '../../core/errors.ts';
import type { NodeImplementation } from '../../core/registry.ts';
import { storyFromText } from '../../core/story-from-text.ts';
import type { NodeSpec } from '../../core/types.ts';

const spec: NodeSpec = {
  type: 'story.from_text',
  category: 'utility',
  name: '文本转故事图',
  description: '按“## 场景标题”拆分生成稿，串成主线；可挂一张图/一段音频做样片',
  inputs: [
    { id: 'text', name: '生成稿', type: 'string', required: true },
    { id: 'image', name: '首场景插图', type: 'image' },
    { id: 'audio', name: '首场景音频', type: 'audio' },
  ],
  outputs: [
    { id: 'story', name: '故事图', type: 'object', required: true },
    { id: 'sceneCount', name: '场景数', type: 'number', required: true },
  ],
  params: [{ id: 'title', name: '缺省场景标题', type: 'string', default: '补齐稿' }],
  implVersion: '1',
};

const implementation: NodeImplementation = {
  spec,
  async compute(node, ctx) {
    const text = ctx.input<string>('text').trim();
    if (!text) throw new EngineError('validation', '生成稿为空，无法转成故事图', node.id);
    const story = storyFromText(text, {
      title: ctx.paramOrDefault<string>('title', '补齐稿'),
      image: ctx.inputOptional<unknown>('image'),
      audio: ctx.inputOptional<unknown>('audio'),
    });
    ctx.output('story', story);
    ctx.output('sceneCount', story.scenes.length);
  },
};

export default implementation;
