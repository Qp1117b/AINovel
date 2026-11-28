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
import type { ConsistencyIssue } from '../nodes/llm/check-consistency.ts';
import type { ChapterDraft } from '../core/host-port.ts';
import type { Workflow } from '../core/types.ts';
import { extractEntitiesWorkflow } from '../templates/extract-entities.ts';
import { checkConsistencyWorkflow } from '../templates/check-consistency.ts';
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
  /** 章节落库后自动抽取实体并合并进档案（默认关闭，避免额外花费） */
  extractEntities?: boolean;
  /** 章节落库后做一致性审校（默认关闭） */
  checkConsistency?: boolean;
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
  /** 本章自动抽取并合并的实体数量 */
  entitiesAdded: number;
  /** 抽取失败原因；不拖垮章节 */
  extractionError: string | null;
  /** 一致性问题数量与是否存在 error 级问题 */
  consistencyIssues: number;
  blocking: boolean;
  consistencyFindings: ConsistencyIssue[];
  consistencyError: string | null;
  archiveSize: number;
  /** 本章总花费：主链 + 抽取 + 审校；任一段未定价则为 null */
  totalCost: number | null;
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
    if (this.repo.loadEntities) {
      const records = await this.repo.loadEntities(this.options.projectId);
      for (const record of records) this.archive.upsert(record);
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

    let totalCost = summary.usage.cost;
    let entitiesAdded = 0;
    let extractionError: string | null = null;
    if (chapter && this.options.extractEntities === true) {
      try {
        const extraction = await this.engine.run(extractEntitiesWorkflow, {
          vars: { chapter: chapter.content },
        });
        await this.repo.putRun(buildRunRecord(extraction, this.options.projectId));
        totalCost = addCost(totalCost, extraction.usage.cost);
        const records = extraction.outputs['extract']?.['entities'];
        const valid = Array.isArray(records) ? records.filter(isEntityRecord) : [];
        for (const record of valid) this.archive.upsert(record);
        entitiesAdded = valid.length;
        if (valid.length > 0 && this.repo.saveEntities) {
          await this.repo.saveEntities(this.options.projectId, this.archive.all());
        }
        if (extraction.status !== 'completed') {
          extractionError = extraction.error
            ? `${extraction.error.kind}: ${extraction.error.message}`
            : '实体抽取未完成';
        }
      } catch (e) {
        extractionError = e instanceof Error ? e.message : String(e);
      }
    }

    const report = summary.outputs[contextNode.id]?.['report'];

    let consistencyIssues = 0;
    let blocking = false;
    let consistencyFindings: ConsistencyIssue[] = [];
    let consistencyError: string | null = null;
    if (chapter && this.options.checkConsistency === true) {
      try {
        const review = await this.engine.run(checkConsistencyWorkflow, {
          vars: { chapter: chapter.content, memory: this.archive.render() },
        });
        await this.repo.putRun(buildRunRecord(review, this.options.projectId));
        totalCost = addCost(totalCost, review.usage.cost);
        const issues = review.outputs['check']?.['issues'];
        consistencyFindings = Array.isArray(issues) ? issues.filter(isConsistencyIssue) : [];
        consistencyIssues = consistencyFindings.length;
        blocking = review.outputs['check']?.['blocking'] === true;
        if (review.status !== 'completed') {
          consistencyError = review.error
            ? `${review.error.kind}: ${review.error.message}`
            : '一致性审校未完成';
        }
      } catch (e) {
        consistencyError = e instanceof Error ? e.message : String(e);
      }
    }

    return {
      summary,
      chapter,
      contextReport: isContextReport(report) ? report : null,
      retrievedIds: hits.map((h) => h.id),
      entitiesAdded,
      extractionError,
      consistencyIssues,
      blocking,
      consistencyFindings,
      consistencyError,
      archiveSize: this.archive.size,
      totalCost,
    };
  }
}

function addCost(current: number | null, extra: number | null): number | null {
  if (current === null || extra === null) return null;
  return current + extra;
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

function isEntityRecord(value: unknown): value is EntityRecord {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec['name'] === 'string' &&
    rec['name'] !== '' &&
    typeof rec['type'] === 'string' &&
    Array.isArray(rec['facts']) &&
    rec['facts'].every((f) => typeof f === 'string')
  );
}

function isConsistencyIssue(value: unknown): value is ConsistencyIssue {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    (rec['severity'] === 'error' || rec['severity'] === 'warn') &&
    typeof rec['entity'] === 'string' &&
    typeof rec['message'] === 'string'
  );
}
