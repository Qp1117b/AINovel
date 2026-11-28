/**
 * core/story —— 章节级故事图
 *
 * 六种实现形态共享一张图：
 *   章节 → 场景（Scene）→ 选择/自动边（Edge）→ 场景
 *
 * 正文、图像、音频、视频、游戏运行时都只是这张图的派生表现，
 * 不各自维护一份剧情。旧章节没有 story 时由 defaultStory() 包成单场景。
 */

import type { MediaAsset } from './media.ts';

export type ChapterFormat = 'text' | 'illustrated' | 'interactive' | 'galgame' | 'video' | 'game';

export interface ChapterFormatSpec {
  id: ChapterFormat;
  name: string;
  short: string;
  description: string;
  /** 该形态的最小媒体能力；空数组表示纯文本 */
  media: Array<'image' | 'audio' | 'video'>;
  runtime: 'reader' | 'branch' | 'galgame' | 'timeline' | 'game';
}

export const CHAPTER_FORMATS: readonly ChapterFormatSpec[] = [
  {
    id: 'text',
    name: '文本小说',
    short: '文本',
    description: '线性正文；章节内也可以有选择分支。',
    media: [],
    runtime: 'reader',
  },
  {
    id: 'illustrated',
    name: '有图富文本小说',
    short: '有图',
    description: '正文按场景插入插图、立绘或富文本卡片。',
    media: ['image'],
    runtime: 'reader',
  },
  {
    id: 'interactive',
    name: '互动小说',
    short: '互动',
    description: '选择驱动分支，带变量、条件与结局收敛。',
    media: ['image'],
    runtime: 'branch',
  },
  {
    id: 'galgame',
    name: '多媒体小说（Galgame）',
    short: 'Galgame',
    description: '背景、立绘、CG、BGM、配音、选项与存档。',
    media: ['image', 'audio'],
    runtime: 'galgame',
  },
  {
    id: 'video',
    name: '视频',
    short: '视频',
    description: '场景拆镜头，生成分镜、旁白、字幕与时间线。',
    media: ['image', 'audio', 'video'],
    runtime: 'timeline',
  },
  {
    id: 'game',
    name: '游戏',
    short: '游戏',
    description: '叙事向可玩运行时；Blender / Godot 作为长期导出方向。',
    media: ['image', 'audio', 'video'],
    runtime: 'game',
  },
] as const;

export function chapterFormatSpec(id: ChapterFormat): ChapterFormatSpec {
  return CHAPTER_FORMATS.find((item) => item.id === id) ?? CHAPTER_FORMATS[0]!;
}

export function normalizeFormats(value: unknown): ChapterFormat[] {
  if (!Array.isArray(value)) return ['text'];
  const known = value.filter((item): item is ChapterFormat =>
    CHAPTER_FORMATS.some((spec) => spec.id === item),
  );
  const unique = [...new Set(known)];
  return unique.length > 0 ? unique : ['text'];
}

export type StoryEdgeKind = 'choice' | 'auto';

export interface StoryVariable {
  id: string;
  name: string;
  type: 'number' | 'boolean' | 'string';
  initial: number | boolean | string;
}

export interface StoryEffect {
  variable: string;
  op: 'set' | 'add' | 'toggle';
  value?: number | boolean | string;
}

export interface StoryScene {
  id: string;
  title: string;
  content: string;
  /** 该场景的媒体；role 决定插图 / 背景 / 立绘 / CG / 配音等 */
  media?: MediaAsset[];
  /** 可选布局提示，供有图 / Galgame / 视频共用 */
  layout?: 'prose' | 'image-top' | 'image-full' | 'split';
}

export interface StoryEdge {
  id: string;
  from: string;
  to: string;
  kind: StoryEdgeKind;
  /** choice 显示的选择文案；auto 可留空 */
  label?: string;
  condition?: string;
  effects?: StoryEffect[];
}

export interface StoryGraph {
  version: '1.0';
  entry: string;
  scenes: StoryScene[];
  edges: StoryEdge[];
  variables?: StoryVariable[];
}

export interface StoryIssue {
  severity: 'error' | 'warn';
  message: string;
  sceneId?: string;
  edgeId?: string;
}

export function defaultStory(content: string, title = '本章'): StoryGraph {
  return {
    version: '1.0',
    entry: 'scene_1',
    scenes: [{ id: 'scene_1', title, content }],
    edges: [],
  };
}

/** 旧章节没有 story 时，包成单场景；有 story 但结构坏掉时也回退，避免 UI 崩 */
export function ensureStory(story: StoryGraph | undefined, content: string, title = '本章'): StoryGraph {
  if (!story) return defaultStory(content, title);
  const errors = validateStory(story).filter((issue) => issue.severity === 'error');
  return errors.length > 0 ? defaultStory(content, title) : story;
}

export function validateStory(graph: StoryGraph): StoryIssue[] {
  const issues: StoryIssue[] = [];
  if (graph.version !== '1.0') issues.push({ severity: 'error', message: 'story.version 必须为 1.0' });
  if (graph.scenes.length === 0) {
    issues.push({ severity: 'error', message: '故事至少需要一个场景' });
    return issues;
  }

  const sceneIds = new Set<string>();
  for (const scene of graph.scenes) {
    if (!scene.id.trim()) {
      issues.push({ severity: 'error', message: '场景 id 不能为空', sceneId: scene.id });
      continue;
    }
    if (sceneIds.has(scene.id)) {
      issues.push({ severity: 'error', message: `场景 id 重复：${scene.id}`, sceneId: scene.id });
    }
    sceneIds.add(scene.id);
  }

  if (!sceneIds.has(graph.entry)) {
    issues.push({ severity: 'error', message: `入口场景不存在：${graph.entry}` });
  }

  const edgeIds = new Set<string>();
  for (const edge of graph.edges) {
    if (!edge.id.trim()) {
      issues.push({ severity: 'error', message: '边 id 不能为空', edgeId: edge.id });
    } else if (edgeIds.has(edge.id)) {
      issues.push({ severity: 'error', message: `边 id 重复：${edge.id}`, edgeId: edge.id });
    }
    edgeIds.add(edge.id);
    if (!sceneIds.has(edge.from)) {
      issues.push({ severity: 'error', message: `边起点不存在：${edge.from}`, edgeId: edge.id });
    }
    if (!sceneIds.has(edge.to)) {
      issues.push({ severity: 'error', message: `边终点不存在：${edge.to}`, edgeId: edge.id });
    }
    if (edge.kind === 'choice' && !(edge.label ?? '').trim()) {
      issues.push({ severity: 'error', message: `选择边缺少文案：${edge.id}`, edgeId: edge.id });
    }
  }

  const variableIds = new Set<string>();
  for (const variable of graph.variables ?? []) {
    if (!variable.id.trim()) {
      issues.push({ severity: 'error', message: '变量 id 不能为空' });
    } else if (variableIds.has(variable.id)) {
      issues.push({ severity: 'error', message: `变量 id 重复：${variable.id}` });
    }
    variableIds.add(variable.id);
  }

  if (sceneIds.has(graph.entry)) {
    const reachable = reachableSceneIds(graph);
    for (const scene of graph.scenes) {
      if (!reachable.has(scene.id)) {
        issues.push({ severity: 'warn', message: `场景不可达：${scene.id}`, sceneId: scene.id });
      }
    }
  }

  return issues;
}

export function reachableSceneIds(graph: StoryGraph): Set<string> {
  const reachable = new Set<string>();
  if (!graph.entry) return reachable;
  const outgoing = new Map<string, StoryEdge[]>();
  for (const edge of graph.edges) {
    const list = outgoing.get(edge.from) ?? [];
    list.push(edge);
    outgoing.set(edge.from, list);
  }
  const queue = [graph.entry];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const edge of outgoing.get(id) ?? []) {
      if (!reachable.has(edge.to)) queue.push(edge.to);
    }
  }
  return reachable;
}

export function outgoingEdges(graph: StoryGraph, sceneId: string): StoryEdge[] {
  return graph.edges.filter((edge) => edge.from === sceneId);
}

/**
 * 取一条主线场景序列：优先自动边，其次第一条选择边。
 * 纯文本导出、视频线性成片、游戏主线预览都按这条路走。
 */
export function mainlineSceneIds(graph: StoryGraph): string[] {
  const path: string[] = [];
  const visited = new Set<string>();
  let current = graph.entry;
  while (current && !visited.has(current) && path.length <= graph.scenes.length) {
    const scene = graph.scenes.find((item) => item.id === current);
    if (!scene) break;
    visited.add(current);
    path.push(current);
    const edges = outgoingEdges(graph, current);
    const next = edges.find((edge) => edge.kind === 'auto') ?? edges[0];
    if (!next) break;
    current = next.to;
  }
  return path;
}

/** 主线场景对象，供阅读器、分镜、游戏导出共用 */
export function mainlineScenes(graph: StoryGraph): StoryScene[] {
  return mainlineSceneIds(graph)
    .map((sceneId) => graph.scenes.find((item) => item.id === sceneId))
    .filter((scene): scene is StoryScene => Boolean(scene));
}

/** 纯文本/主线预览：只沿一条路线走，不把所有分支拼在一起 */
export function linearizeStory(graph: StoryGraph): string {
  return mainlineScenes(graph)
    .map((scene) => `## ${scene.title}\n\n${scene.content}`)
    .join('\n\n');
}
