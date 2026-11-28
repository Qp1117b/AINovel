/**
 * app/long-form-service —— 长篇章节服务
 * 一次 nextChapter：
 *   实体档案 + 上一章尾部 + BM25 检索片段 → 上下文预算装配 → 生成 → 落库 → 新章节进检索索引
 * 这一层只做编排，预算与截断由 context.assemble 节点负责，保证「可解释」。
 */

import { Bm25Index, snippetAround } from '../core/bm25.ts';
import type { ContextReport } from '../core/context-budget.ts';
import type { Engine, RunSummary } from '../core/engine.ts';
import { EngineError } from '../core/errors.ts';
import { EntityArchive, type EntityRecord } from '../core/entities.ts';
import type { ChapterDraft } from '../core/host-port.ts';
import type { Workflow } from '../core/types.ts';
import type { ChapterRecord, Repo, RunRecord } from '../storage/repo.ts';

export interface LongFormOptions {
  workflow: Workflow;
  projectId: string;
  projectTitle: string;
  /** 世界书/设定，作为 pinned 段（必保） */
  worldbook?: string;
  budgetTokens?: number;
  topK?: number;
  /** 上一章尾部截取字符数 */
  recentChars?: number;
  archive?: EntityArchive;
}

export interface NextChapterOptions {
  instruction: string;
  index?: number;
  title?: string;
  runId?: string;
  resume?: boolean;
  signal?: AbortSignal;
}

export interface NextChapterResult {
  summary: RunSummary;
  chapter: ChapterRecord | null;
  contextReport: ContextReport | null;
  retrievedIds: string[];
}

export class LongFormService {
  private readonly repo: Repo;
  private readonly engine: Engine;
  private readonly options: LongFormOptions;
  private readonly index = new Bm25Index();
  private readonly archive: EntityArchive;
  private chapters: ChapterRecord[] = [];
  private loaded = false;

  constructor(repo: Repo, engine: Engine, options: LongFormOptions) {
    this.repo = repo;
    this.engine = engine;
    this.options = options;
    this.archive = options.archive ?? new EntityArchive();
    if (!options.workflow.nodes.some((n) => n.type === 'context.assemble')) {
      throw new EngineError('validation', '长篇工作流缺少 context.assemble 节点');
    }
  }

  get entityArchive(): EntityArchive {
    return this.archive;
  }

  remember(record: EntityRecord): void {
    this.archive.upsert(record);
  }

  async init(): Promise<void> {
    if (this.loaded) return;
    this.chapters = await this.repo.listChapters(this.options.projectId);
    for (const chapter of this.chapters) {
      this.index.add({ id: `第${chapter.index}章`, text: chapter.content, meta: { index: chapter.index } });
    }
    this.loaded = true;
  }

  async nextChapter(options: NextChapterOptions): Promise<NextChapterResult> {
    await this.init();

    const index = options.index ?? this.chapters.length + 1;
    const title = options.title ?? `第 ${index} 章`;
    const recentChars = this.options.recentChars ?? 1200;

    const previous = [...this.chapters].sort((a, b) => b.index - a.index)[0];
    const recent = previous ? previous.content.slice(-recentChars) : '';

    const hits = this.index.search(options.instruction, this.options.topK ?? 3);
    const retrieved = hits
      .map((hit) => `【${hit.id}】${snippetAround(hit.text, options.instruction)}`)
      .join('\n');

    const workflow = cloneWorkflow(this.options.workflow);
    const contextNode = workflow.nodes.find((n) => n.type === 'context.assemble');
    if (!contextNode) throw new EngineError('validation', '长篇工作流缺少 context.assemble 节点');
    contextNode.params['budgetTokens'] = this.options.budgetTokens ?? contextNode.params['budgetTokens'] ?? 6000;

    const chapterNode = workflow.nodes.find((n) => n.type === 'io.chapter');
    if (!chapterNode) throw new EngineError('validation', '长篇工作流缺少 io.chapter 节点');
    chapterNode.params['index'] = index;
    chapterNode.params['title'] = title;

    if (!(await this.repo.getProject(this.options.projectId))) {
      await this.repo.putProject({
        id: this.options.projectId,
        title: this.options.projectTitle,
        mode: 'long-form',
        createdAt: Date.now(),
      });
    }

    const summary = await this.engine.run(workflow, {
      ...(options.runId ? { runId: options.runId } : {}),
      ...(options.resume !== undefined ? { resume: options.resume } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      vars: {
        instruction: options.instruction,
        pinned: this.options.worldbook ?? '',
        memory: this.archive.render(),
        recent,
        retrieved,
      },
    });

    const draft = extractChapter(summary, chapterNode.id, index, title);
    let chapter: ChapterRecord | null = null;
    if (draft) {
      chapter = {
        id: `${this.options.projectId}:${index}`,
        projectId: this.options.projectId,
        runId: summary.runId,
        index,
        title: draft.title,
        content: draft.content,
        createdAt: Date.now(),
      };
      await this.repo.putChapter(chapter);
      this.chapters.push(chapter);
      this.index.add({ id: `第${index}章`, text: chapter.content, meta: { index } });
    }

    await this.repo.putRun(buildRunRecord(summary, this.options.projectId));

    const report = summary.outputs[contextNode.id]?.['report'];
    return {
      summary,
      chapter,
      contextReport: isContextReport(report) ? report : null,
      retrievedIds: hits.map((h) => h.id),
    };
  }
}

function cloneWorkflow(workflow: Workflow): Workflow {
  return JSON.parse(JSON.stringify(workflow)) as Workflow;
}

function extractChapter(summary: RunSummary, nodeId: string, fallbackIndex: number, fallbackTitle: string): ChapterDraft | null {
  const value = summary.outputs[nodeId]?.['chapter'];
  if (!value || typeof value !== 'object') return null;
  const rec = value as Record<string, unknown>;
  if (typeof rec['content'] !== 'string' || rec['content'].trim() === '') return null;
  return {
    index: typeof rec['index'] === 'number' ? rec['index'] : fallbackIndex,
    title: typeof rec['title'] === 'string' && rec['title'] !== '' ? rec['title'] : fallbackTitle,
    content: rec['content'],
  };
}

function buildRunRecord(summary: RunSummary, projectId: string): RunRecord {
  return {
    runId: summary.runId,
    projectId,
    status: summary.status,
    startedAt: summary.startedAt,
    finishedAt: summary.finishedAt,
    usage: summary.usage,
    nodeCount: summary.records.length,
    error: summary.error ? `${summary.error.kind}: ${summary.error.message}` : null,
  };
}

function isContextReport(value: unknown): value is ContextReport {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return typeof rec['budget'] === 'number' && typeof rec['used'] === 'number' && Array.isArray(rec['sections']);
}
