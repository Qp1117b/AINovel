/**
 * nodes/story/from-text —— 把带场景标题的生成稿转成故事图
 *
 * 适合“补齐草稿 → 门禁复检”链路：模型按 `## 场景标题` 输出，节点拆成场景并串成主线；
 * 可选把一张图/一段音频挂到首个场景，先跑通 vertical slice。
 */

import { EngineError } from '../../core/errors.ts';
import { isMediaAsset, type MediaAsset } from '../../core/media.ts';
import type { NodeImplementation } from '../../core/registry.ts';
import type { StoryEdge, StoryGraph, StoryScene } from '../../core/story.ts';
import type { NodeSpec } from '../../core/types.ts';

function sectionsOf(text: string, fallbackTitle: string): Array<{ title: string; content: string }> {
  const matches = [...text.matchAll(/^##\s+(.+?)\s*$/gm)];
  if (matches.length === 0) {
    return [{ title: fallbackTitle, content: text.trim() }];
  }
  const sections: Array<{ title: string; content: string }> = [];
  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i]!;
    const start = (match.index ?? 0) + match[0].length;
    const end = i + 1 < matches.length ? (matches[i + 1]!.index ?? text.length) : text.length;
    const title = (match[1] ?? '').trim() || `${fallbackTitle} ${i + 1}`;
    sections.push({ title, content: text.slice(start, end).trim() });
  }
  return sections;
}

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
    const fallbackTitle = ctx.paramOrDefault<string>('title', '补齐稿');
    const sections = sectionsOf(text, fallbackTitle);
    const scenes: StoryScene[] = sections.map((section, index) => ({
      id: `s${index + 1}`,
      title: section.title,
      content: section.content,
    }));
    const first = scenes[0];
    if (!first) throw new EngineError('validation', '生成稿没有可用场景', node.id);

    const image = ctx.inputOptional<unknown>('image');
    const audio = ctx.inputOptional<unknown>('audio');
    const media: MediaAsset[] = [];
    if (isMediaAsset(image, 'image')) media.push({ ...image, role: 'illustration' });
    if (isMediaAsset(audio, 'audio')) media.push({ ...audio, role: 'bgm' });
    if (media.length > 0) first.media = media;

    const edges: StoryEdge[] = scenes.slice(0, -1).map((scene, index) => ({
      id: `e${index + 1}`,
      from: scene.id,
      to: scenes[index + 1]!.id,
      kind: 'auto',
    }));
    const story: StoryGraph = { version: '1.0', entry: first.id, scenes, edges };
    ctx.output('story', story);
    ctx.output('sceneCount', scenes.length);
  },
};

export default implementation;
