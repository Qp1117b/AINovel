/**
 * app/chapter-service —— 一章 = 一次运行 + 一次落库
 * UI 之后只需要调这个服务，不直接碰引擎或仓储。
 */

import type { Engine, RunSummary } from '../core/engine.ts';
import type { ChapterDraft } from '../core/host-port.ts';
import type { MediaAsset } from '../core/media.ts';
import { isMediaAsset } from '../core/media.ts';
import { defaultFormatProfiles, normalizeFormatProfiles, type FormatProfiles } from '../core/format-settings.ts';
import { defaultStory } from '../core/story.ts';
import type { Workflow } from '../core/types.ts';
import type { ChapterRecord, ProjectRecord, Repo, RunRecord } from '../storage/repo.ts';

export interface RunChapterOptions {
  workflow: Workflow;
  projectId: string;
  projectTitle: string;
  chapterIndex?: number;
  chapterTitle?: string;
  runId?: string;
  resume?: boolean;
  signal?: AbortSignal;
  maxConcurrency?: number;
  /** 新章节六形态初始规格；缺省用内置标准档 */
  formatProfiles?: FormatProfiles;
  /** 忽略内容缓存，强制重新生成 */
  bypassCache?: boolean;
}

export interface RunChapterResult {
  summary: RunSummary;
  chapter: ChapterRecord | null;
}

function asChapter(value: unknown, fallbackIndex: number, fallbackTitle: string): ChapterDraft | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const rec = value as Record<string, unknown>;
  if (typeof rec['content'] !== 'string' || rec['content'].trim() === '') return null;
  const media = Array.isArray(rec['media'])
    ? rec['media'].filter((item): item is MediaAsset => isMediaAsset(item))
    : [];
  return {
    index: typeof rec['index'] === 'number' ? rec['index'] : fallbackIndex,
    title: typeof rec['title'] === 'string' && rec['title'] !== '' ? rec['title'] : fallbackTitle,
    content: rec['content'],
    ...(media.length > 0 ? { media } : {}),
  };
}

export class ChapterService {
  private readonly repo: Repo;
  private readonly engine: Engine;

  constructor(repo: Repo, engine: Engine) {
    this.repo = repo;
    this.engine = engine;
  }

  async runChapter(options: RunChapterOptions): Promise<RunChapterResult> {
    const chapterIndex = options.chapterIndex ?? 1;
    const chapterTitle = options.chapterTitle ?? `第 ${chapterIndex} 章`;

    const project: ProjectRecord = {
      id: options.projectId,
      title: options.projectTitle,
      mode: options.workflow.name,
      createdAt: Date.now(),
    };
    if (!(await this.repo.getProject(options.projectId))) {
      await this.repo.putProject(project);
    }

    const summary = await this.engine.run(options.workflow, {
      ...(options.runId ? { runId: options.runId } : {}),
      ...(options.resume !== undefined ? { resume: options.resume } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.maxConcurrency !== undefined ? { maxConcurrency: options.maxConcurrency } : {}),
      cacheNamespace: options.projectId,
      ...(options.bypassCache === true ? { bypassCache: true } : {}),
    });

    const chapterNode = summary.records.find((r) => r.nodeType === 'io.chapter' && r.status !== 'failed');
    const draft = chapterNode ? asChapter(summary.outputs[chapterNode.nodeId]?.['chapter'], chapterIndex, chapterTitle) : null;

    let chapter: ChapterRecord | null = null;
    if (draft) {
      const index = options.chapterIndex ?? draft.index;
      const title = options.chapterTitle ?? draft.title;
      chapter = {
        id: `${options.projectId}:${index}`,
        projectId: options.projectId,
        runId: summary.runId,
        index,
        title,
        content: draft.content,
        ...(draft.media && draft.media.length > 0 ? { media: draft.media } : {}),
        formats: ['text'],
        story: defaultStory(draft.content, title),
        formatProfiles: normalizeFormatProfiles(options.formatProfiles ?? defaultFormatProfiles()),
        createdAt: Date.now(),
        status: 'approved',
      };
      await this.repo.putChapter(chapter);
    }

    const run: RunRecord = {
      runId: summary.runId,
      projectId: options.projectId,
      status: summary.status,
      startedAt: summary.startedAt,
      finishedAt: summary.finishedAt,
      usage: summary.usage,
      nodeCount: summary.records.length,
      error: summary.error ? `${summary.error.kind}: ${summary.error.message}` : null,
    };
    await this.repo.putRun(run);

    return { summary, chapter };
  }
}
