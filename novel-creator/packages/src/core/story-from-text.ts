/**
 * core/story-from-text —— 把带场景标题的纯文本拆成 StoryGraph
 *
 * 约定：`## 场景标题` 分场；没有标题时整段作为单场景。
 * 这是“样片 → 故事图”的最小入口，工作流节点与工作台合并面板共用。
 */

import type { MediaAsset } from './media.ts';
import { isMediaAsset } from './media.ts';
import type { StoryEdge, StoryGraph, StoryScene } from './story.ts';

export interface StoryFromTextOptions {
  /** 没有 `##` 标题时使用的场景名 */
  title?: string;
  /** 场景 id 前缀，默认 s；合并时可用 m 等避免撞车 */
  idPrefix?: string;
  /** 挂到首场景的插图 / 音频 */
  image?: unknown;
  audio?: unknown;
}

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

export function storyFromText(text: string, options: StoryFromTextOptions = {}): StoryGraph {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('生成稿为空，无法转成故事图');
  const prefix = options.idPrefix ?? 's';
  const fallbackTitle = options.title?.trim() || '补齐稿';
  const sections = sectionsOf(trimmed, fallbackTitle);
  const scenes: StoryScene[] = sections.map((section, index) => ({
    id: `${prefix}${index + 1}`,
    title: section.title,
    content: section.content,
  }));
  const first = scenes[0];
  if (!first) throw new Error('生成稿没有可用场景');

  const media: MediaAsset[] = [];
  if (isMediaAsset(options.image, 'image')) media.push({ ...options.image, role: 'illustration' });
  if (isMediaAsset(options.audio, 'audio')) media.push({ ...options.audio, role: 'bgm' });
  if (media.length > 0) first.media = media;

  const edges: StoryEdge[] = scenes.slice(0, -1).map((scene, index) => ({
    id: `${prefix}e${index + 1}`,
    from: scene.id,
    to: scenes[index + 1]!.id,
    kind: 'auto',
  }));
  return { version: '1.0', entry: first.id, scenes, edges };
}
