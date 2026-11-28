/**
 * storage/repo —— 仓储接口与内存实现
 * 浏览器用 IndexedDB、桌面端用 SQLite/JSON 文件实现同一套接口（P3 接 UI 时补）。
 */

import type { LedgerSnapshot } from '../core/ledger.ts';
import type { RunStatus } from '../core/types.ts';

export interface ProjectRecord {
  id: string;
  title: string;
  mode: string;
  createdAt: number;
}

export interface ChapterRecord {
  id: string;
  projectId: string;
  runId: string;
  index: number;
  title: string;
  content: string;
  createdAt: number;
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
}

export class MemoryRepo implements Repo {
  private readonly projects = new Map<string, ProjectRecord>();
  private readonly chapters = new Map<string, ChapterRecord>();
  private readonly runs = new Map<string, RunRecord>();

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
}
