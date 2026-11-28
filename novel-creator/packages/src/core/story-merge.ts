/**
 * core/story-merge —— 把样片故事图并回章节故事图
 *
 * 两种模式：
 *  - append：只追加，原章节一条边都不动，最适合“补齐样片试读”。
 *  - upsert：同名场景替换正文与素材，未匹配场景追加；新增边只从已有场景指向新场景，避免污染原分支。
 *
 * 合并只做结构，不做质量判定；合并后仍需跑门禁。
 */

import type { MediaAsset } from './media.ts';
import {
  mainlineSceneIds,
  validateStory,
  type StoryEdge,
  type StoryGraph,
  type StoryIssue,
  type StoryScene,
} from './story.ts';

export type StoryMergeMode = 'append' | 'upsert';

export interface StoryMergeOptions {
  mode?: StoryMergeMode;
  /** 新场景 id / 新边 id 前缀，默认 merge */
  prefix?: string;
  /** 是否把原主线末尾接到样片入口，默认 true（只在样片入口是新场景时生效） */
  link?: boolean;
}

export interface StoryMergeChange {
  type: 'scene-added' | 'scene-updated' | 'edge-added' | 'edge-skipped';
  sceneId: string;
  title: string;
  detail: string;
}

export interface StoryMergeReport {
  mode: StoryMergeMode;
  beforeScenes: number;
  afterScenes: number;
  addedScenes: number;
  updatedScenes: number;
  matchedScenes: number;
  addedEdges: number;
  skippedDraftEdges: number;
  changes: StoryMergeChange[];
  issues: StoryIssue[];
  valid: boolean;
  summary: string;
}

export interface StoryMergeResult {
  story: StoryGraph;
  report: StoryMergeReport;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function mergeMedia(base: MediaAsset[] | undefined, draft: MediaAsset[] | undefined): MediaAsset[] | undefined {
  if (!base || base.length === 0) return draft ? clone(draft) : undefined;
  if (!draft || draft.length === 0) return clone(base);
  const merged = new Map<string, MediaAsset>();
  for (const asset of base) merged.set(asset.id, asset);
  for (const asset of draft) merged.set(asset.id, asset);
  return [...merged.values()];
}

function uniqueId(used: Set<string>, base: string): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let index = 2;
  while (used.has(`${base}_${index}`)) index += 1;
  const candidate = `${base}_${index}`;
  used.add(candidate);
  return candidate;
}

function edgeKey(from: string, to: string, kind: StoryEdge['kind'], label?: string): string {
  return `${from}|${to}|${kind}|${label ?? ''}`;
}

export function mergeStoryDraft(
  base: StoryGraph,
  draft: StoryGraph,
  options: StoryMergeOptions = {},
): StoryMergeResult {
  const mode = options.mode ?? 'append';
  if (mode !== 'append' && mode !== 'upsert') throw new Error(`未知合并模式：${mode}`);
  const prefix = (options.prefix ?? 'merge').replace(/[^A-Za-z0-9_-]/g, '') || 'merge';
  if (base.scenes.length === 0) throw new Error('原章节没有场景，无法合并');
  if (draft.scenes.length === 0) throw new Error('样片没有场景，无法合并');
  if (validateStory(base).some((issue) => issue.severity === 'error')) {
    throw new Error('原章节故事图结构错误，无法合并');
  }
  if (validateStory(draft).some((issue) => issue.severity === 'error')) {
    throw new Error('样片故事图结构错误，无法合并');
  }

  const story: StoryGraph = clone(base);
  const sceneIds = new Set(story.scenes.map((scene) => scene.id));
  const edgeIds = new Set(story.edges.map((edge) => edge.id));
  const edgeKeys = new Set(story.edges.map((edge) => edgeKey(edge.from, edge.to, edge.kind, edge.label)));
  const changes: StoryMergeChange[] = [];
  const warnings: string[] = [];

  const titleMap = new Map<string, StoryScene>();
  if (mode === 'upsert') {
    for (const scene of story.scenes) {
      const title = scene.title.trim();
      if (title && !titleMap.has(title)) titleMap.set(title, scene);
    }
  }

  const idMap = new Map<string, string>();
  const newSceneIds = new Set<string>();
  let matchedScenes = 0;
  let updatedScenes = 0;

  for (const draftScene of draft.scenes) {
    const matched = mode === 'upsert' ? titleMap.get(draftScene.title.trim()) : undefined;
    if (matched) {
      matchedScenes += 1;
      const nextMedia = mergeMedia(matched.media, draftScene.media);
      const content = draftScene.content;
      const layout = draftScene.layout ?? matched.layout;
      const changed =
        matched.content !== content ||
        (draftScene.layout ?? undefined) !== (matched.layout ?? undefined) ||
        JSON.stringify(matched.media ?? []) !== JSON.stringify(nextMedia ?? []);
      if (changed) {
        matched.content = content;
        if (nextMedia) matched.media = nextMedia;
        else delete matched.media;
        if (layout) matched.layout = layout;
        else delete matched.layout;
        updatedScenes += 1;
        changes.push({
          type: 'scene-updated',
          sceneId: matched.id,
          title: matched.title,
          detail: '同名场景正文/素材已替换',
        });
      }
      idMap.set(draftScene.id, matched.id);
      continue;
    }

    const sceneId = uniqueId(sceneIds, `${prefix}_${draftScene.id}`);
    const scene: StoryScene = {
      ...clone(draftScene),
      id: sceneId,
      title: draftScene.title.trim() || `合并场景 ${story.scenes.length + 1}`,
    };
    story.scenes.push(scene);
    idMap.set(draftScene.id, sceneId);
    newSceneIds.add(sceneId);
    changes.push({
      type: 'scene-added',
      sceneId,
      title: scene.title,
      detail: `追加 ${scene.content.length} 字`,
    });
  }

  let addedEdges = 0;
  let skippedDraftEdges = 0;
  for (const draftEdge of draft.edges) {
    const from = idMap.get(draftEdge.from);
    const to = idMap.get(draftEdge.to);
    if (!from || !to) continue;
    if (mode === 'upsert' && !newSceneIds.has(to)) {
      skippedDraftEdges += 1;
      changes.push({
        type: 'edge-skipped',
        sceneId: to,
        title: story.scenes.find((scene) => scene.id === to)?.title ?? to,
        detail: `样片边 ${draftEdge.id} 指向已有场景，已跳过以保护原分支`,
      });
      continue;
    }
    const key = edgeKey(from, to, draftEdge.kind, draftEdge.label);
    if (edgeKeys.has(key)) {
      skippedDraftEdges += 1;
      continue;
    }
    const edgeId = uniqueId(edgeIds, `${prefix}_${draftEdge.id}`);
    const edge: StoryEdge = { ...clone(draftEdge), id: edgeId, from, to };
    story.edges.push(edge);
    edgeKeys.add(key);
    addedEdges += 1;
  }

  if (options.link !== false) {
    const draftEntry = idMap.get(draft.entry);
    if (draftEntry && newSceneIds.has(draftEntry)) {
      const mainline = mainlineSceneIds(story);
      const tail = mainline.at(-1) ?? story.entry;
      const key = edgeKey(tail, draftEntry, 'auto');
      if (tail && tail !== draftEntry && !edgeKeys.has(key)) {
        const edgeId = uniqueId(edgeIds, `${prefix}_link`);
        story.edges.push({ id: edgeId, from: tail, to: draftEntry, kind: 'auto' });
        edgeKeys.add(key);
        addedEdges += 1;
      }
    }
  }

  const issues = validateStory(story);
  const valid = !issues.some((issue) => issue.severity === 'error');
  if (!valid) warnings.push('合并结果存在结构错误，保存前必须修复');
  const summary = `新增 ${changes.filter((change) => change.type === 'scene-added').length} 场景 / 更新 ${updatedScenes} 场景 / 新增 ${addedEdges} 条边；本章 ${base.scenes.length} → ${story.scenes.length} 场景`;

  return {
    story,
    report: {
      mode,
      beforeScenes: base.scenes.length,
      afterScenes: story.scenes.length,
      addedScenes: changes.filter((change) => change.type === 'scene-added').length,
      updatedScenes,
      matchedScenes,
      addedEdges,
      skippedDraftEdges,
      changes,
      issues,
      valid,
      summary: warnings.length > 0 ? `${summary}；${warnings.join('；')}` : summary,
    },
  };
}
