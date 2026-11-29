/**
 * storage/repo —— 仓储接口与内存实现
 * 浏览器用 IndexedDB、桌面端用 SQLite/JSON 文件实现同一套接口（P3 接 UI 时补）。
 */

import type { ChapterState } from '../core/chapter-state.ts';
import type { CharacterCard } from '../core/character-card.ts';
import type { CharacterFunctionBinding } from '../core/function-binding.ts';
import type { ContextReport } from '../core/context-budget.ts';
import type { EntityRecord } from '../core/entities.ts';
import type { LedgerSnapshot } from '../core/ledger.ts';
import type { LoreEntry, LoreSettings } from '../core/lorebook.ts';
import type { MediaAsset } from '../core/media.ts';
import type { StateEvent } from '../core/memory.ts';
import type { FormatProfiles } from '../core/format-settings.ts';
import type { ChapterFormat, StoryGraph } from '../core/story.ts';
import type { RunStatus } from '../core/types.ts';

export interface ProjectRecord {
  id: string;
  title: string;
  mode: string;
  createdAt: number;
  /** 项目角色库：纪要原文为事实源，最多保留 24 张 */
  characterCards?: CharacterCard[];
  /** 角色函数到外部 HTTP 桥的显式绑定，最多 64 条 */
  functionBindings?: CharacterFunctionBinding[];
  /** 项目世界书（与酒馆 World Info 双向兼容） */
  lorebook?: LoreEntry[];
  /** 项目级世界书默认值（关键词兜底、向量阈值等） */
  loreSettings?: LoreSettings;
}

export interface StoredConsistencyIssue {
  severity: 'error' | 'warn';
  entity: string;
  message: string;
}

export interface DraftReview {
  issues: StoredConsistencyIssue[];
  blocking: boolean;
  report: ContextReport | null;
  totalCost: number | null;
}

export interface ChapterRevision {
  content: string;
  title: string;
  at: number;
  status?: ChapterState;
}

export type StoryRevisionReason = 'manual' | 'merge' | 'branch' | 'restore';

/** 故事版本保存时冻结的六形态质量快照 */
export interface StoryRevisionFormatQuality {
  score: number;
  status: 'ready' | 'partial' | 'empty';
}

export interface StoryRevisionQuality {
  formats: Record<ChapterFormat, StoryRevisionFormatQuality>;
  ready: number;
  total: number;
}

/** 故事图历史版本：每次保存前把旧图压入，最多保留 20 版 */
export interface StoryRevision {
  id: string;
  at: number;
  reason: StoryRevisionReason;
  /** 保存方给这次变更的摘要，例如“新增 3 场景 / 2 条边” */
  summary?: string;
  /** 旧图六形态审校结果；旧数据可能没有 */
  quality?: StoryRevisionQuality;
  story: StoryGraph;
}

export interface ChapterRecord {
  id: string;
  projectId: string;
  runId: string;
  index: number;
  title: string;
  content: string;
  createdAt: number;
  updatedAt?: number;
  /** 缺省视为 approved，兼容旧数据 */
  status?: ChapterState;
  /** 待审草稿抽取到、但尚未并入档案的实体 */
  pendingEntities?: EntityRecord[];
  /** 待审草稿的审校结果，刷新后仍能还原预算账与问题列表 */
  pendingReview?: DraftReview;
  /** 人工修订前的旧稿（最多保留 20 版） */
  revisions?: ChapterRevision[];
  /** 故事图历史（合并 / 分支 / 回滚前旧图，最多保留 20 版） */
  storyRevisions?: StoryRevision[];
  /** 章节媒体附件：配图 / 配音 / 视频 */
  media?: MediaAsset[];
  /** 本章要产出的实现形态；缺省视为 text */
  formats?: ChapterFormat[];
  /** 章节级故事图；缺省时按单场景正文处理 */
  story?: StoryGraph;
  /** 六种形态各自的画质、精细度、渲染尺寸与专属参数 */
  formatProfiles?: FormatProfiles;
  /** 本章一句摘要，进前情段；缺省时由正文开头兜底 */
  digest?: string;
  /** 本章产生的状态事件（追加式日志，跨章折叠成当前状态） */
  stateEvents?: StateEvent[];
}

export interface RunRecord {
  runId: string;
  projectId: string;
  status: RunStatus;
  startedAt: number;
  finishedAt: number;
  usage: LedgerSnapshot;
  nodeCount: number;
  error: string | null;
}

export interface Repo {
  putProject(project: ProjectRecord): Promise<void>;
  getProject(id: string): Promise<ProjectRecord | null>;
  listProjects(): Promise<ProjectRecord[]>;

  putChapter(chapter: ChapterRecord): Promise<void>;
  listChapters(projectId: string): Promise<ChapterRecord[]>;

  putRun(run: RunRecord): Promise<void>;
  listRuns(projectId: string): Promise<RunRecord[]>;

  /** 实体档案（可选能力：不支持的后端可以只放内存） */
  loadEntities?(projectId: string): Promise<EntityRecord[]>;
  saveEntities?(projectId: string, entities: EntityRecord[]): Promise<void>;
}

export class MemoryRepo implements Repo {
  private readonly projects = new Map<string, ProjectRecord>();
  private readonly chapters = new Map<string, ChapterRecord>();
  private readonly runs = new Map<string, RunRecord>();
  private readonly entities = new Map<string, EntityRecord[]>();

  async putProject(project: ProjectRecord): Promise<void> {
    this.projects.set(project.id, { ...project });
  }

  async getProject(id: string): Promise<ProjectRecord | null> {
    return this.projects.get(id) ?? null;
  }

  async listProjects(): Promise<ProjectRecord[]> {
    return [...this.projects.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  async putChapter(chapter: ChapterRecord): Promise<void> {
    this.chapters.set(chapter.id, { ...chapter });
  }

  async listChapters(projectId: string): Promise<ChapterRecord[]> {
    return [...this.chapters.values()]
      .filter((c) => c.projectId === projectId)
      .sort((a, b) => a.index - b.index);
  }

  async putRun(run: RunRecord): Promise<void> {
    this.runs.set(run.runId, { ...run });
  }

  async listRuns(projectId: string): Promise<RunRecord[]> {
    return [...this.runs.values()]
      .filter((r) => r.projectId === projectId)
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  async loadEntities(projectId: string): Promise<EntityRecord[]> {
    return structuredClone(this.entities.get(projectId) ?? []);
  }

  async saveEntities(projectId: string, entities: EntityRecord[]): Promise<void> {
    this.entities.set(projectId, structuredClone(entities));
  }
}
