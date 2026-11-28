/**
 * 浏览器仓储：IndexedDB 分表（projects / chapters / runs）
 * 与 packages 的 Repo 接口一致，桌面端换成 better-sqlite3 即可。
 */

import type { EntityRecord } from '@engine/core';
import type { ChapterRecord, ProjectRecord, Repo, RunRecord } from '@engine/repo';

const DB_NAME = 'nc-studio';
const VERSION = 2;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('chapters')) db.createObjectStore('chapters', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('runs')) db.createObjectStore('runs', { keyPath: 'runId' });
      if (!db.objectStoreNames.contains('entities')) db.createObjectStore('entities', { keyPath: 'projectId' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB 打开失败'));
  });
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB 请求失败'));
  });
}

export class IndexedDbRepo implements Repo {
  private readonly dbPromise = openDb();

  private async store(name: string, mode: IDBTransactionMode): Promise<IDBObjectStore> {
    const db = await this.dbPromise;
    return db.transaction(name, mode).objectStore(name);
  }

  async putProject(project: ProjectRecord): Promise<void> {
    await request((await this.store('projects', 'readwrite')).put(project));
  }

  async getProject(id: string): Promise<ProjectRecord | null> {
    const value = await request<ProjectRecord | undefined>((await this.store('projects', 'readonly')).get(id));
    return value ?? null;
  }

  async listProjects(): Promise<ProjectRecord[]> {
    const all = await request<ProjectRecord[]>((await this.store('projects', 'readonly')).getAll());
    return all.sort((a, b) => b.createdAt - a.createdAt);
  }

  async putChapter(chapter: ChapterRecord): Promise<void> {
    await request((await this.store('chapters', 'readwrite')).put(chapter));
  }

  async listChapters(projectId: string): Promise<ChapterRecord[]> {
    const all = await request<ChapterRecord[]>((await this.store('chapters', 'readonly')).getAll());
    return all.filter((c) => c.projectId === projectId).sort((a, b) => a.index - b.index);
  }

  async putRun(run: RunRecord): Promise<void> {
    await request((await this.store('runs', 'readwrite')).put(run));
  }

  async listRuns(projectId: string): Promise<RunRecord[]> {
    const all = await request<RunRecord[]>((await this.store('runs', 'readonly')).getAll());
    return all.filter((r) => r.projectId === projectId).sort((a, b) => b.startedAt - a.startedAt);
  }

  async loadEntities(projectId: string): Promise<EntityRecord[]> {
    const row = await request<{ projectId: string; records: EntityRecord[] } | undefined>(
      (await this.store('entities', 'readonly')).get(projectId),
    );
    return row?.records ?? [];
  }

  async saveEntities(projectId: string, entities: EntityRecord[]): Promise<void> {
    await request((await this.store('entities', 'readwrite')).put({ projectId, records: entities }));
  }
}
