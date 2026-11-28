/**
 * storage/json-file —— 桌面端单文件仓储（P3 之前的持久化落点）
 * 写入用「临时文件 + rename」，避免半截 JSON。
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { EngineError } from '../core/errors.ts';
import type { EntityRecord } from '../core/entities.ts';
import type { ChapterRecord, ProjectRecord, Repo, RunRecord } from './repo.ts';

interface Snapshot {
  version: 1;
  projects: ProjectRecord[];
  chapters: ChapterRecord[];
  runs: RunRecord[];
  entities: Record<string, EntityRecord[]>;
}

const EMPTY: Snapshot = { version: 1, projects: [], chapters: [], runs: [], entities: {} };

function isSnapshot(value: unknown): value is Snapshot {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return rec['version'] === 1 && Array.isArray(rec['projects']) && Array.isArray(rec['chapters']) && Array.isArray(rec['runs']);
}

export class JsonFileRepo implements Repo {
  private readonly filePath: string;
  private data: Snapshot = structuredClone(EMPTY);
  private loaded = false;
  private queue: Promise<void> = Promise.resolve();

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  private async load(): Promise<void> {
    if (this.loaded) return;
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (!isSnapshot(parsed)) {
        throw new EngineError('validation', `仓储文件结构不合法：${this.filePath}`);
      }
      this.data = {
        version: 1,
        projects: parsed.projects,
        chapters: parsed.chapters,
        runs: parsed.runs,
        entities: parsed.entities ?? {},
      };
    } catch (e) {
      const err = e as NodeJS.ErrnoException;
      if (err.code === 'ENOENT') {
        this.data = structuredClone(EMPTY);
      } else if (e instanceof EngineError) {
        throw e;
      } else {
        throw new EngineError('validation', `读取仓储文件失败：${this.filePath}`, null, e);
      }
    }
    this.loaded = true;
  }

  private flush(): Promise<void> {
    const snapshot = structuredClone(this.data);
    this.queue = this.queue.then(async () => {
      await mkdir(dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      await writeFile(tmp, JSON.stringify(snapshot, null, 2), 'utf8');
      await rename(tmp, this.filePath);
    });
    return this.queue;
  }

  async putProject(project: ProjectRecord): Promise<void> {
    await this.load();
    this.data.projects = this.data.projects.filter((p) => p.id !== project.id).concat({ ...project });
    await this.flush();
  }

  async getProject(id: string): Promise<ProjectRecord | null> {
    await this.load();
    return this.data.projects.find((p) => p.id === id) ?? null;
  }

  async listProjects(): Promise<ProjectRecord[]> {
    await this.load();
    return [...this.data.projects].sort((a, b) => b.createdAt - a.createdAt);
  }

  async putChapter(chapter: ChapterRecord): Promise<void> {
    await this.load();
    this.data.chapters = this.data.chapters.filter((c) => c.id !== chapter.id).concat({ ...chapter });
    await this.flush();
  }

  async listChapters(projectId: string): Promise<ChapterRecord[]> {
    await this.load();
    return this.data.chapters
      .filter((c) => c.projectId === projectId)
      .sort((a, b) => a.index - b.index);
  }

  async putRun(run: RunRecord): Promise<void> {
    await this.load();
    this.data.runs = this.data.runs.filter((r) => r.runId !== run.runId).concat({ ...run });
    await this.flush();
  }

  async listRuns(projectId: string): Promise<RunRecord[]> {
    await this.load();
    return this.data.runs
      .filter((r) => r.projectId === projectId)
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  async loadEntities(projectId: string): Promise<EntityRecord[]> {
    await this.load();
    return structuredClone(this.data.entities[projectId] ?? []);
  }

  async saveEntities(projectId: string, entities: EntityRecord[]): Promise<void> {
    await this.load();
    this.data.entities[projectId] = structuredClone(entities);
    await this.flush();
  }
}
