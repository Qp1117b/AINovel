/**
 * app/long-form-service —— 长篇章节服务
 * 一次 nextChapter：
 *   实体档案 + 上一章尾部 + BM25 检索片段 → 上下文预算装配 → 生成 → 落库 → 新章节进检索索引
 * 这一层只做编排，预算与截断由 context.assemble 节点负责，保证「可解释」。
 */

import { Bm25Index, snippetAround } from '../core/bm25.ts';
import { createCharacterCard, type CharacterCard } from '../core/character-card.ts';
import {
  normalizeFunctionBinding,
  type CharacterFunctionBinding,
} from '../core/function-binding.ts';
import {
  isPublishedChapter,
  isReviewableChapter,
  normalizeChapterState,
  transitionChapter,
} from '../core/chapter-state.ts';
import type { ContextReport } from '../core/context-budget.ts';
import type { Engine, RunSummary } from '../core/engine.ts';
import { EngineError } from '../core/errors.ts';
import { EntityArchive, type EntityRecord } from '../core/entities.ts';
import type { ConsistencyIssue } from '../nodes/llm/check-consistency.ts';
import type { ChapterDraft } from '../core/host-port.ts';
import { auditChapterFormats } from '../core/format-audit.ts';
import { defaultFormatProfiles, normalizeFormatProfiles, type FormatProfiles } from '../core/format-settings.ts';
import {
  describeLorebook,
  emptyLoreState,
  evaluateLorebook,
  explainLorebook,
  type LoreEntry,
  type LoreExplain,
  type LoreResult,
  type LoreSettings,
  type LoreTrigger,
  type LoreState,
} from '../core/lorebook.ts';
import { foldStateEvents, localDigest, renderDigests, renderSnapshot, type ChapterDigest, type MemorySnapshot, type StateEvent } from '../core/memory.ts';
import { extractStateEvents as extractStateEventsFromText, type StateExtraction } from '../core/state-extract.ts';
import type { MediaAsset } from '../core/media.ts';
import { isMediaAsset } from '../core/media.ts';
import { CHAPTER_FORMATS, defaultStory, normalizeFormats, validateStory, type ChapterFormat, type StoryGraph } from '../core/story.ts';
import type { Workflow } from '../core/types.ts';
import { extractEntitiesWorkflow } from '../templates/extract-entities.ts';
import { checkConsistencyWorkflow } from '../templates/check-consistency.ts';
import type {
  ChapterRecord,
  Repo,
  RunRecord,
  StoryRevision,
  StoryRevisionQuality,
  StoryRevisionReason,
} from '../storage/repo.ts';

export interface SaveStoryOptions {
  reason?: StoryRevisionReason;
  summary?: string;
}

export interface LongFormOptions {
  workflow: Workflow;
  projectId: string;
  projectTitle: string;
  /** 世界书/设定，作为 pinned 段（必保） */
  worldbook?: string;
  /** 结构化设定条目：按关键词/递归/预算筛选后再注入，比整段 pinned 更省更准 */
  lorebook?: LoreEntry[];
  /** 世界书预算（token），默认 1200 */
  lorebookBudget?: number;
  /** 章节摘要兜底长度，默认 120 */
  digestChars?: number;
  /** 前情摘要取最近几章，默认 4 */
  recentDigests?: number;
  budgetTokens?: number;
  topK?: number;
  /** 上一章尾部截取字符数 */
  recentChars?: number;
  archive?: EntityArchive;
  /** 章节落库后自动抽取实体并合并进档案（默认关闭，避免额外花费） */
  extractEntities?: boolean;
  /** 章节落库后自动抽取状态事件并写入章节日志（默认关闭；纯规则，不花钱） */
  autoStateEvents?: boolean;
  /** 章节落库后做一致性审校（默认关闭） */
  checkConsistency?: boolean;
  /** 新章节的六形态初始规格；项目级默认，缺省用内置标准档 */
  formatProfiles?: FormatProfiles;
}

export interface NextChapterOptions {
  instruction: string;
  index?: number;
  title?: string;
  runId?: string;
  resume?: boolean;
  signal?: AbortSignal;
  /** 只生成草稿，不写章节、不合并实体；审过后调用 approvePending() */
  preview?: boolean;
  /** 忽略内容缓存，强制重新生成 */
  bypassCache?: boolean;
  /** 本次生成对应的触发时机，默认 normal（新章）；续写传 continue，重写传 rewrite */
  mode?: LoreTrigger;
  /** 覆盖项目级关键词兜底设置（不传则用项目设置） */
  keywordFallback?: boolean;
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
  /** true = 草稿已生成但未落库，等待人工通过 */
  pending: boolean;
  /** 草稿抽取到、但尚未并入档案的实体 */
  pendingEntities: EntityRecord[];
  /** 本章世界书命中情况；没配 lorebook 时为 null */
  lorebook: { activated: number; candidates: number; tokens: number; budget: number; names: string[]; summary: string } | null;
  /** 本章自动抽取的状态事件；没开 autoStateEvents 时为 null */
  stateEvents: { added: number; summary: string } | null;
}

export interface ApprovalResult {
  chapter: ChapterRecord;
  entitiesAdded: number;
  archiveSize: number;
}

/** 以旧故事图 + 当章媒体/形态参数冻结六形态质量，供版本列表对比 */
function storyQualitySnapshot(story: StoryGraph, source: ChapterRecord): StoryRevisionQuality {
  const audits = auditChapterFormats(story, source.media ?? [], source.formatProfiles);
  const formats = {} as StoryRevisionQuality['formats'];
  for (const spec of CHAPTER_FORMATS) {
    const audit = audits[spec.id];
    formats[spec.id] = { score: audit.score, status: audit.status };
  }
  const ready = CHAPTER_FORMATS.filter((spec) => formats[spec.id].status === 'ready').length;
  return { formats, ready, total: CHAPTER_FORMATS.length };
}

export class LongFormService {
  private readonly repo: Repo;
  private readonly engine: Engine;
  private readonly options: LongFormOptions;
  private index = new Bm25Index();
  private readonly archive: EntityArchive;
  private chapters: ChapterRecord[] = [];
  private loaded = false;
  private pendingChapter: { chapter: ChapterRecord; entities: EntityRecord[] } | null = null;
  /** 世界书跨回合效果（粘性/冷却/延迟）；只存内存，重启后退化为无状态 */
  private loreState: LoreState = emptyLoreState();
  private loreSettings: LoreSettings = {};
  private lastLore: LoreResult | null = null;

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

  /** 最近一次世界书求值的一行摘要，供 UI/日志直接显示 */
  get lorebookReport(): string {
    return this.lastLore ? describeLorebook(this.lastLore) : '';
  }

  /**
   * 把事件日志折叠成状态快照（默认折到最新）。
   * 传 chapter 可以复现“当时的状态”，供回滚与审校对照。
   */
  memorySnapshot(uptoChapter: number = Number.POSITIVE_INFINITY): MemorySnapshot {
    const events: StateEvent[] = [];
    for (const chapter of this.chapters) {
      if (chapter.stateEvents) events.push(...chapter.stateEvents);
    }
    return foldStateEvents(events, { uptoChapter });
  }

  /** 追加状态事件到某章；重复 id 直接跳过，日志只增不改 */
  async recordStateEvents(index: number, events: StateEvent[]): Promise<ChapterRecord | null> {
    await this.init();
    const chapter =
      this.chapters.find((item) => item.index === index) ??
      (this.pendingChapter?.chapter.index === index ? this.pendingChapter.chapter : undefined);
    if (!chapter) return null;

    const merged = [...(chapter.stateEvents ?? [])];
    const seen = new Set(
      merged.map((event, position) => event.id ?? `${event.chapter}:${event.kind}:${event.key}:${position}`),
    );
    for (const event of events) {
      const id = event.id ?? `${event.chapter}:${event.kind}:${event.key}`;
      if (seen.has(id)) continue;
      seen.add(id);
      merged.push({ ...event, id });
    }

    const updated: ChapterRecord = { ...chapter, stateEvents: merged, updatedAt: Date.now() };
    await this.repo.putChapter(updated);
    const position = this.chapters.findIndex((item) => item.id === updated.id);
    if (position >= 0) this.chapters[position] = updated;
    if (this.pendingChapter?.chapter.id === updated.id) {
      this.pendingChapter = { ...this.pendingChapter, chapter: updated };
    }
    return updated;
  }

  /**
   * 从某章正文抽状态事件。dryRun=false 时直接写入该章日志（幂等，重复 id 跳过）。
   * 规则抽取不调用模型，所以可以随时在审校前后重跑。
   */
  async extractChapterStateEvents(
    index: number,
    options: { maxEvents?: number; dryRun?: boolean } = {},
  ): Promise<{ chapter: ChapterRecord | null; extraction: StateExtraction; added: number } | null> {
    await this.init();
    const chapter = this.findChapter(index);
    if (!chapter) return null;
    const extraction = extractStateEventsFromText(chapter.content, {
      chapter: chapter.index,
      ...(options.maxEvents ? { maxEvents: options.maxEvents } : {}),
      knownKeys: this.archive
        .all()
        .map((item) => item.name)
        .slice(0, 24),
    });
    const before = chapter.stateEvents?.length ?? 0;
    if (!options.dryRun && extraction.events.length > 0) {
      await this.recordStateEvents(index, extraction.events);
    }
    const after = this.findChapter(index)?.stateEvents?.length ?? before;
    return { chapter: this.findChapter(index) ?? null, extraction, added: after - before };
  }

  /**
   * 手动补录一条状态事件（状态日志面板用）。
   * 规则抽不到的隐喻、跨段指代，靠这里补；id 带 `-m` 前缀，便于和抽取结果区分。
   */
  async addStateEvent(
    index: number,
    input: { kind: StateEvent['kind']; key: string; value: string; closed?: boolean },
  ): Promise<ChapterRecord | null> {
    await this.init();
    const chapter = this.findChapter(index);
    if (!chapter) throw new EngineError('validation', `找不到第 ${index} 章`);
    const key = input.key.trim();
    const value = input.value.trim();
    if (!key || !value) throw new EngineError('validation', '事件的键与值都不能为空');
    return this.recordStateEvents(index, [
      {
        id: `ev-${index}-m${Date.now().toString(36)}`,
        chapter: index,
        kind: input.kind,
        key,
        value,
        ...(input.closed ? { closed: true } : {}),
        at: Date.now(),
        source: 'manual',
      },
    ]);
  }

  /** 删除一条事件：只按 id 删，找不到就是空操作 */
  async removeStateEvent(index: number, eventId: string): Promise<ChapterRecord | null> {
    await this.init();
    const chapter = this.findChapter(index);
    if (!chapter) return null;
    const events = chapter.stateEvents ?? [];
    const rest = events.filter((event) => event.id !== eventId);
    if (rest.length === events.length) return chapter;
    const updated: ChapterRecord = { ...chapter, stateEvents: rest, updatedAt: Date.now() };
    await this.persistChapter(updated);
    return updated;
  }

  /** 记忆段 = 实体稳定事实 + 当前状态快照 */  private buildMemory(uptoChapter: number): string {
    const state = renderSnapshot(this.memorySnapshot(uptoChapter - 1));
    return [this.archive.render(), state].filter((part) => part.trim() !== '').join('\n\n');
  }

  /** 前情段 = 最近若干章摘要（没有 LLM 摘要时用正文开头兜底） */
  private renderDigest(uptoChapter: number): string {
    const digests: ChapterDigest[] = this.chapters
      .filter((chapter) => chapter.index < uptoChapter)
      .map((chapter) => ({
        index: chapter.index,
        title: chapter.title,
        summary: chapter.digest ?? localDigest(chapter.content, this.options.digestChars ?? 120),
      }));
    return renderDigests(digests, { recent: this.options.recentDigests ?? 4 });
  }

  /** 世界书求值：扫描窗口 = 上一章尾部 + 本章指令 */
  private evaluateLore(
    recent: string,
    instruction: string,
    turn: number,
    mode: LoreTrigger = 'normal',
    keywordFallback?: boolean,
  ): LoreResult | null {
    const entries = this.options.lorebook ?? [];
    if (entries.length === 0) return null;
    const result = evaluateLorebook(
      entries,
      { messages: [recent, instruction], turn, state: this.loreState },
      {
        budgetTokens: this.options.lorebookBudget ?? 1200,
        mode,
        ...(this.loreSettings.vectorFallback === false ? { vectorFallback: false } : {}),
        ...(this.loreSettings.vectorThreshold !== undefined
          ? { vectorThreshold: this.loreSettings.vectorThreshold }
          : {}),
        ...((keywordFallback ?? this.loreSettings.keywordFallback) === true ? { keywordFallback: true } : {}),
      },
    );
    this.loreState = result.state;
    this.lastLore = result;
    return result;
  }

  async init(): Promise<void> {
    if (this.loaded) return;
    const all = await this.repo.listChapters(this.options.projectId);
    this.chapters = all.filter((chapter) => isPublishedChapter(chapter.status));
    for (const chapter of this.chapters) {
      this.index.add({ id: `第${chapter.index}章`, text: chapter.content, meta: { index: chapter.index } });
    }
    const draft = all
      .filter((chapter) => isReviewableChapter(chapter.status))
      .sort((a, b) => b.index - a.index)[0];
    if (draft) {
      this.pendingChapter = {
        chapter: { ...draft, status: 'pending_review' },
        entities: draft.pendingEntities ?? [],
      };
    }
    if (this.repo.loadEntities) {
      const records = await this.repo.loadEntities(this.options.projectId);
      for (const record of records) this.archive.upsert(record);
    }
    // 项目里存过世界书就以项目为准（导入/停用要跨刷新保留）
    const project = await this.repo.getProject(this.options.projectId);
    if (project?.lorebook && project.lorebook.length > 0) this.options.lorebook = project.lorebook;
    if (project?.loreSettings) this.loreSettings = { ...project.loreSettings };
    this.loaded = true;
  }

  /** 当前世界书条目（导入、面板、导出共用） */
  get lorebookEntries(): LoreEntry[] {
    return this.options.lorebook ?? [];
  }

  /** 项目级世界书默认值 */
  get lorebookSettings(): LoreSettings {
    return { ...this.loreSettings };
  }

  /** 合并并落库项目级世界书默认值 */
  async setLorebookSettings(patch: LoreSettings): Promise<LoreSettings> {
    await this.init();
    const merged: LoreSettings = { ...this.loreSettings, ...patch };
    for (const key of Object.keys(merged) as Array<keyof LoreSettings>) {
      if (merged[key] === undefined) delete merged[key];
    }
    this.loreSettings = merged;
    const project = await this.repo.getProject(this.options.projectId);
    if (project) await this.repo.putProject({ ...project, loreSettings: merged });
    return { ...merged };
  }

  /** 运行时世界书状态快照（粘性/冷却/延迟），面板预览要跟真实链路对齐 */
  get loreStateSnapshot(): LoreState {
    return {
      stickyUntil: { ...this.loreState.stickyUntil },
      cooldownUntil: { ...this.loreState.cooldownUntil },
      delayFrom: { ...this.loreState.delayFrom },
    };
  }

  /** 下一章的回合号（= 已发布章数 + 1），用于预览 */
  get nextTurn(): number {
    return this.chapters.length + 1;
  }

  /**
   * 命中预览：用**当前运行时状态**跑一次 explain，而不是空状态。
   * 这样“预览里命中/跳过”和下一章真正注入的结果一致（粘性、冷却、延迟都算进去）。
   */
  async probeLore(
    text: string,
    options: {
      mode?: LoreTrigger;
      character?: { name: string; tags: string[] };
      budgetTokens?: number;
      keywordFallback?: boolean;
    } = {},
  ): Promise<{ explain: LoreExplain; turn: number; sticky: number; cooldown: number }> {
    await this.init();
    const turn = this.nextTurn;
    const explain = explainLorebook(
      this.options.lorebook ?? [],
      { messages: [text], turn, state: this.loreState },
      {
        budgetTokens: options.budgetTokens ?? this.options.lorebookBudget ?? 1200,
        mode: options.mode ?? 'normal',
        ...(this.loreSettings.vectorFallback === false ? { vectorFallback: false } : {}),
        ...(this.loreSettings.vectorThreshold !== undefined
          ? { vectorThreshold: this.loreSettings.vectorThreshold }
          : {}),
        ...((options.keywordFallback ?? this.loreSettings.keywordFallback) === true
          ? { keywordFallback: true }
          : {}),
        ...(options.character ? { character: options.character } : {}),
      },
    );
    const sticky = Object.values(this.loreState.stickyUntil).filter((until) => until >= turn).length;
    const cooldown = Object.values(this.loreState.cooldownUntil).filter((until) => until > turn).length;
    return { explain, turn, sticky, cooldown };
  }

  /** 替换世界书并落到项目记录；返回实际保存的条目 */
  async setLorebook(entries: LoreEntry[]): Promise<LoreEntry[]> {
    await this.init();
    this.options.lorebook = entries;
    const project = await this.repo.getProject(this.options.projectId);
    if (project) await this.repo.putProject({ ...project, lorebook: entries });
    return entries;
  }

  async nextChapter(options: NextChapterOptions): Promise<NextChapterResult> {
    await this.init();

    const index = options.index ?? this.chapters.length + 1;
    const title = options.title ?? `第 ${index} 章`;
    const recentChars = this.options.recentChars ?? 1200;

    const previous = [...this.chapters].sort((a, b) => b.index - a.index)[0];
    const recent = previous ? previous.content.slice(-recentChars) : '';

    const lore = this.evaluateLore(
      recent,
      options.instruction,
      index,
      options.mode ?? 'normal',
      options.keywordFallback,
    );
    const memory = this.buildMemory(index);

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
        lorebook: lore?.text ?? '',
        memory,
        digest: this.renderDigest(index),
        recent,
        retrieved,
      },
      cacheNamespace: this.options.projectId,
      ...(options.bypassCache === true ? { bypassCache: true } : {}),
    });

    const preview = options.preview === true;
    if (this.pendingChapter) {
      throw new EngineError('validation', '已有待审草稿，请先通过或丢弃');
    }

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
        ...(draft.media && draft.media.length > 0 ? { media: draft.media } : {}),
        digest: localDigest(draft.content, this.options.digestChars ?? 120),
        formats: ['text'],
        story: defaultStory(draft.content, draft.title),
        formatProfiles: normalizeFormatProfiles(this.options.formatProfiles ?? defaultFormatProfiles()),
        createdAt: Date.now(),
        status: 'draft',
      };
      if (!preview) {
        chapter.status = transitionChapter(transitionChapter('draft', 'submit'), 'approve');
        await this.repo.putChapter(chapter);
        this.chapters.push(chapter);
        this.index.add({ id: `第${index}章`, text: chapter.content, meta: { index } });
      }
    }

    await this.repo.putRun(buildRunRecord(summary, this.options.projectId));

    let totalCost = summary.usage.cost;
    let entitiesAdded = 0;
    let extracted: EntityRecord[] = [];
    let extractionError: string | null = null;
    if (chapter && this.options.extractEntities === true) {
      try {
        const extraction = await this.engine.run(extractEntitiesWorkflow, {
          vars: { chapter: chapter.content },
        });
        await this.repo.putRun(buildRunRecord(extraction, this.options.projectId));
        totalCost = addCost(totalCost, extraction.usage.cost);
        const records = extraction.outputs['extract']?.['entities'];
        extracted = Array.isArray(records) ? records.filter(isEntityRecord) : [];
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
        // 审校对照的是“本章之前”的档案：草稿里的新事实还没并进去，才不会自己证明自己。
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

    if (chapter && !preview) {
      for (const record of extracted) this.archive.upsert(record);
      entitiesAdded = extracted.length;
      if (extracted.length > 0 && this.repo.saveEntities) {
        await this.repo.saveEntities(this.options.projectId, this.archive.all());
      }
    }
    let stateEvents: NextChapterResult['stateEvents'] = null;
    if (chapter && this.options.autoStateEvents === true) {
      try {
        const extraction = extractStateEventsFromText(chapter.content, {
          chapter: chapter.index,
          knownKeys: this.archive
            .all()
            .map((item) => item.name)
            .slice(0, 24),
        });
        if (!preview && extraction.events.length > 0) {
          await this.recordStateEvents(chapter.index, extraction.events);
        }
        stateEvents = {
          added: extraction.events.length,
          summary: extraction.events.map((event) => `${event.key}=${event.value}`).join('、'),
        };
      } catch (e) {
        stateEvents = { added: 0, summary: `状态抽取失败：${e instanceof Error ? e.message : String(e)}` };
      }
    }
    if (chapter && preview) {
      chapter.status = transitionChapter('draft', 'submit');
      chapter.pendingEntities = extracted;
      chapter.pendingReview = {
        issues: consistencyFindings,
        blocking,
        report: isContextReport(report) ? report : null,
        totalCost,
      };
      await this.repo.putChapter(chapter);
      this.pendingChapter = { chapter, entities: extracted };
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
      pending: preview && chapter !== null,
      pendingEntities: preview ? extracted : [],
      lorebook: lore
        ? {
            activated: lore.report.activated,
            candidates: lore.report.candidates,
            tokens: lore.report.tokens,
            budget: lore.report.budget,
            names: lore.hits.map((hit) => hit.name),
            summary: describeLorebook(lore),
          }
        : null,
      stateEvents,
    };
  }

  /** 半自动闸门：人工通过后，才写章节、并入实体档案 */
  async approvePending(): Promise<ApprovalResult> {
    await this.init();
    const pending = this.pendingChapter;
    if (!pending) throw new EngineError('validation', '没有待审草稿');

    const current = normalizeChapterState(pending.chapter.status);
    const reviewable = current === 'draft' ? transitionChapter(current, 'submit') : current;
    const next = transitionChapter(reviewable, 'approve');
    const chapter: ChapterRecord = { ...pending.chapter, status: next };
    delete chapter.pendingEntities;
    delete chapter.pendingReview;

    await this.repo.putChapter(chapter);
    this.chapters.push(chapter);
    this.index.add({
      id: `第${chapter.index}章`,
      text: chapter.content,
      meta: { index: chapter.index },
    });
    for (const record of pending.entities) this.archive.upsert(record);
    if (pending.entities.length > 0 && this.repo.saveEntities) {
      await this.repo.saveEntities(this.options.projectId, this.archive.all());
    }
    this.pendingChapter = null;

    return {
      chapter,
      entitiesAdded: pending.entities.length,
      archiveSize: this.archive.size,
    };
  }

  async discardPending(): Promise<void> {
    await this.init();
    const pending = this.pendingChapter;
    if (!pending) return;
    const current = normalizeChapterState(pending.chapter.status);
    const reviewable = current === 'draft' ? transitionChapter(current, 'submit') : current;
    const rejected: ChapterRecord = {
      ...pending.chapter,
      status: transitionChapter(reviewable, 'reject'),
    };
    await this.repo.putChapter(rejected);
    this.pendingChapter = null;
  }

  /** 人工修订已发布章节：approved / revised → revised，并重建检索索引 */
  async reviseChapter(index: number, content: string, title?: string): Promise<ChapterRecord> {
    await this.init();
    const chapter = this.chapters.find((item) => item.index === index);
    if (!chapter) {
      if (this.pendingChapter?.chapter.index === index) {
        throw new EngineError('validation', `第 ${index} 章尚不可修订：pending_review`);
      }
      throw new EngineError('validation', `找不到第 ${index} 章`);
    }
    if (content.trim() === '') throw new EngineError('validation', '修订正文不能为空');

    const current = normalizeChapterState(chapter.status);
    if (!isPublishedChapter(current)) {
      throw new EngineError('validation', `第 ${index} 章尚不可修订：${current}`);
    }
    const updated: ChapterRecord = {
      ...chapter,
      content,
      title: title?.trim() ? title.trim() : chapter.title,
      status: transitionChapter(current, 'revise'),
      updatedAt: Date.now(),
      revisions: [
        ...(chapter.revisions ?? []),
        { content: chapter.content, title: chapter.title, at: Date.now(), status: current },
      ].slice(-20),
    };
    await this.repo.putChapter(updated);

    const position = this.chapters.findIndex((item) => item.id === chapter.id);
    if (position >= 0) this.chapters[position] = updated;
    this.rebuildIndex();
    return updated;
  }

  /** 把配图/配音/视频挂到章节；同类型默认替换，避免重复堆积 */
  async attachMedia(index: number, asset: MediaAsset, replace = true): Promise<ChapterRecord> {
    await this.init();
    const wrapper = this.pendingChapter;
    const pending = wrapper?.chapter;
    if (wrapper && pending && pending.index === index) {
      const media = replace ? [...(pending.media ?? []).filter((item) => item.kind !== asset.kind), asset] : [...(pending.media ?? []), asset];
      const updated: ChapterRecord = { ...pending, media, updatedAt: Date.now() };
      await this.repo.putChapter(updated);
      wrapper.chapter = updated;
      return updated;
    }

    const chapter = this.chapters.find((item) => item.index === index);
    if (!chapter) throw new EngineError('validation', `找不到第 ${index} 章，无法挂载媒体`);
    const media = replace ? [...(chapter.media ?? []).filter((item) => item.kind !== asset.kind), asset] : [...(chapter.media ?? []), asset];
    const updated: ChapterRecord = { ...chapter, media, updatedAt: Date.now() };
    await this.repo.putChapter(updated);
    const position = this.chapters.findIndex((item) => item.id === chapter.id);
    if (position >= 0) this.chapters[position] = updated;
    return updated;
  }

  /** 删除章节媒体附件 */
  async removeMedia(index: number, mediaId: string): Promise<ChapterRecord> {
    await this.init();
    const wrapper = this.pendingChapter;
    const pending = wrapper?.chapter;
    const source = pending?.index === index ? pending : this.chapters.find((item) => item.index === index);
    if (!source) throw new EngineError('validation', `找不到第 ${index} 章，无法删除媒体`);
    const updated: ChapterRecord = {
      ...source,
      media: (source.media ?? []).filter((item) => item.id !== mediaId),
      updatedAt: Date.now(),
    };
    await this.repo.putChapter(updated);
    if (wrapper && pending?.index === index) wrapper.chapter = updated;
    else {
      const position = this.chapters.findIndex((item) => item.id === source.id);
      if (position >= 0) this.chapters[position] = updated;
    }
    return updated;
  }

  /** 设置本章要产出的实现形态（六选多） */
  async setFormats(index: number, formats: ChapterFormat[]): Promise<ChapterRecord> {
    await this.init();
    const source = this.findChapter(index);
    if (!source) throw new EngineError('validation', `找不到第 ${index} 章，无法设置形态`);
    const updated: ChapterRecord = {
      ...source,
      formats: normalizeFormats(formats),
      updatedAt: Date.now(),
    };
    await this.persistChapter(updated);
    return updated;
  }

  /** 保存章节故事图；保存前把旧图压入历史版本，最多 20 版 */
  async saveStory(index: number, story: StoryGraph, options: SaveStoryOptions = {}): Promise<ChapterRecord> {
    await this.init();
    const source = this.findChapter(index);
    if (!source) throw new EngineError('validation', `找不到第 ${index} 章，无法保存分支`);
    const errors = validateStory(story).filter((issue) => issue.severity === 'error');
    if (errors.length > 0) {
      throw new EngineError('validation', errors.map((issue) => issue.message).join('；'));
    }
    const current = source.story ?? defaultStory(source.content, source.title);
    if (JSON.stringify(current) === JSON.stringify(story)) return source;

    const now = Date.now();
    const previous = source.storyRevisions?.length ?? 0;
    const revision: StoryRevision = {
      id: `rev_${now}_${previous + 1}`,
      at: now,
      reason: options.reason ?? 'manual',
      ...(options.summary ? { summary: options.summary } : {}),
      quality: storyQualitySnapshot(current, source),
      story: JSON.parse(JSON.stringify(current)) as StoryGraph,
    };
    const updated: ChapterRecord = {
      ...source,
      story,
      storyRevisions: [revision, ...(source.storyRevisions ?? [])].slice(0, 20),
      updatedAt: now,
    };
    await this.persistChapter(updated);
    return updated;
  }

  /** 回滚到某个故事图历史版本；当前图也会先压入历史，回滚本身可撤销 */
  async restoreStoryRevision(index: number, revisionId: string): Promise<ChapterRecord> {
    await this.init();
    const source = this.findChapter(index);
    if (!source) throw new EngineError('validation', `找不到第 ${index} 章，无法回滚故事版本`);
    const target = (source.storyRevisions ?? []).find((revision) => revision.id === revisionId);
    if (!target) throw new EngineError('validation', `找不到故事版本：${revisionId}`);
    const errors = validateStory(target.story).filter((issue) => issue.severity === 'error');
    if (errors.length > 0) {
      throw new EngineError('validation', `版本结构已损坏：${errors.map((issue) => issue.message).join('；')}`);
    }
    const current = source.story ?? defaultStory(source.content, source.title);
    const now = Date.now();
    const revision: StoryRevision = {
      id: `rev_${now}_${(source.storyRevisions?.length ?? 0) + 1}`,
      at: now,
      reason: 'restore',
      summary: `回滚到 ${new Date(target.at).toLocaleString('zh-CN')} 的版本`,
      quality: storyQualitySnapshot(current, source),
      story: JSON.parse(JSON.stringify(current)) as StoryGraph,
    };
    const updated: ChapterRecord = {
      ...source,
      story: JSON.parse(JSON.stringify(target.story)) as StoryGraph,
      storyRevisions: [revision, ...(source.storyRevisions ?? [])].slice(0, 20),
      updatedAt: now,
    };
    await this.persistChapter(updated);
    return updated;
  }

  /** 项目角色库：按最近更新排序 */
  async listCharacterCards(): Promise<CharacterCard[]> {
    await this.init();
    const project = await this.repo.getProject(this.options.projectId);
    return [...(project?.characterCards ?? [])].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /**
   * 保存一张角色卡：以纪要原文为事实源，编译出稳定 id 与姓名。
   * 传入 cardId 时保留原 id（重命名不会分裂成两张卡）；最多 24 张。
   */
  async saveCharacterCard(
    note: string,
    options: { cardId?: string; now?: number } = {},
  ): Promise<CharacterCard> {
    await this.init();
    const card = createCharacterCard(note, {
      ...(options.now !== undefined ? { now: options.now } : {}),
      ...(options.cardId ? { id: options.cardId } : {}),
    });
    const project =
      (await this.repo.getProject(this.options.projectId)) ?? {
        id: this.options.projectId,
        title: this.options.projectTitle,
        mode: 'long',
        createdAt: Date.now(),
      };
    const rest = (project.characterCards ?? []).filter((item) => item.id !== card.id);
    await this.repo.putProject({
      ...project,
      characterCards: [card, ...rest].slice(0, 24),
    });
    return card;
  }

  /** 删除一张角色卡；返回是否真的删掉了 */
  async deleteCharacterCard(id: string): Promise<boolean> {
    await this.init();
    const project = await this.repo.getProject(this.options.projectId);
    if (!project) return false;
    const cards = project.characterCards ?? [];
    const next = cards.filter((card) => card.id !== id);
    if (next.length === cards.length) return false;
    await this.repo.putProject({ ...project, characterCards: next });
    return true;
  }

  /** 项目函数桥绑定 */
  async listFunctionBindings(): Promise<CharacterFunctionBinding[]> {
    await this.init();
    const project = await this.repo.getProject(this.options.projectId);
    return [...(project?.functionBindings ?? [])].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** 保存一条函数绑定；同 profile/function 覆盖，最多 64 条 */
  async saveFunctionBinding(input: unknown): Promise<CharacterFunctionBinding> {
    await this.init();
    const binding = normalizeFunctionBinding(input);
    const project =
      (await this.repo.getProject(this.options.projectId)) ?? {
        id: this.options.projectId,
        title: this.options.projectTitle,
        mode: 'long',
        createdAt: Date.now(),
      };
    const rest = (project.functionBindings ?? []).filter(
      (item) => !(item.profileId === binding.profileId && item.functionId === binding.functionId),
    );
    await this.repo.putProject({
      ...project,
      functionBindings: [binding, ...rest].slice(0, 64),
    });
    return binding;
  }

  /** 删除一条函数绑定；返回是否真的删掉了 */
  async deleteFunctionBinding(profileId: string, functionId: string): Promise<boolean> {
    await this.init();
    const project = await this.repo.getProject(this.options.projectId);
    if (!project) return false;
    const bindings = project.functionBindings ?? [];
    const next = bindings.filter(
      (item) => !(item.profileId === profileId && item.functionId === functionId),
    );
    if (next.length === bindings.length) return false;
    await this.repo.putProject({ ...project, functionBindings: next });
    return true;
  }

  /** 保存六形态输出规格；非法值会先归一化，避免坏档进 UI */
  async saveFormatProfiles(index: number, profiles: FormatProfiles): Promise<ChapterRecord> {
    await this.init();
    const source = this.findChapter(index);
    if (!source) throw new EngineError('validation', `找不到第 ${index} 章，无法保存形态参数`);
    const updated: ChapterRecord = {
      ...source,
      formatProfiles: normalizeFormatProfiles(profiles),
      updatedAt: Date.now(),
    };
    await this.persistChapter(updated);
    return updated;
  }

  /** 更新之后新章节使用的六形态初始规格 */
  setDefaultFormatProfiles(profiles: FormatProfiles): void {
    this.options.formatProfiles = normalizeFormatProfiles(profiles);
  }

  /** 把一套六形态规格覆盖到本项目所有已落库章节，并作为新章节默认 */
  async applyFormatProfilesToAll(profiles: FormatProfiles): Promise<number> {
    await this.init();
    const normalized = normalizeFormatProfiles(profiles);
    const all = await this.repo.listChapters(this.options.projectId);
    const updatedById = new Map<string, ChapterRecord>();
    for (const source of all) {
      const updated: ChapterRecord = {
        ...source,
        formatProfiles: normalizeFormatProfiles(normalized),
        updatedAt: Date.now(),
      };
      await this.repo.putChapter(updated);
      updatedById.set(updated.id, updated);
    }
    this.chapters = this.chapters.map((chapter) => updatedById.get(chapter.id) ?? chapter);
    if (this.pendingChapter) {
      this.pendingChapter.chapter = {
        ...this.pendingChapter.chapter,
        formatProfiles: normalizeFormatProfiles(normalized),
      };
    }
    this.options.formatProfiles = normalized;
    return updatedById.size;
  }

  private findChapter(index: number): ChapterRecord | null {
    if (this.pendingChapter?.chapter.index === index) return this.pendingChapter.chapter;
    return this.chapters.find((item) => item.index === index) ?? null;
  }

  private async persistChapter(updated: ChapterRecord): Promise<void> {
    await this.repo.putChapter(updated);
    if (this.pendingChapter?.chapter.index === updated.index) {
      this.pendingChapter.chapter = updated;
      return;
    }
    const position = this.chapters.findIndex((item) => item.id === updated.id);
    if (position >= 0) this.chapters[position] = updated;
  }

  get hasPending(): boolean {
    return this.pendingChapter !== null;
  }

  private rebuildIndex(): void {
    this.index = new Bm25Index();
    for (const chapter of this.chapters) {
      this.index.add({ id: `第${chapter.index}章`, text: chapter.content, meta: { index: chapter.index } });
    }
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
