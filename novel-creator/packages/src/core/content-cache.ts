/**
 * core/content-cache —— 跨运行内容复用
 *
 * checkpoint 负责“这次运行崩了以后从哪继续”，content cache 负责
 * “同一份输入以前算过，别再花一次钱”。两者故意分开：
 * 断点按 runId 隔离，缓存按 scope（run/project/global）共享。
 */

import type { UsageDraft } from './types.ts';

export interface ContentCacheEntry {
  key: string;
  nodeType: string;
  outputs: Record<string, unknown>;
  usage: UsageDraft | null;
  createdAt: number;
  expiresAt: number | null;
  /** 实际模型/路由，用于解释“为什么这次没花钱” */
  meta?: Record<string, unknown>;
}

export interface ContentCacheStats {
  size: number;
  hits: number;
  misses: number;
  evictions: number;
}

export interface ContentCache {
  get(key: string): Promise<ContentCacheEntry | undefined>;
  set(entry: ContentCacheEntry): Promise<void>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
  stats(): ContentCacheStats;
}

export interface MemoryContentCacheOptions {
  maxEntries?: number;
  defaultTtlMs?: number;
  now?: () => number;
}

/**
 * 进程内 LRU + TTL。工作台刷新页面即失效，但一次会话里的多次重跑、
 * 并行分支去重、失败重试都能复用。需要跨进程持久化时替换成同接口实现即可。
 */
export class MemoryContentCache implements ContentCache {
  private readonly entries = new Map<string, ContentCacheEntry>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private readonly now: () => number;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(options: MemoryContentCacheOptions = {}) {
    this.maxEntries = Math.max(0, options.maxEntries ?? 500);
    this.defaultTtlMs = Math.max(0, options.defaultTtlMs ?? 0);
    this.now = options.now ?? Date.now;
  }

  async get(key: string): Promise<ContentCacheEntry | undefined> {
    const entry = this.entries.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    if (entry.expiresAt !== null && entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      this.misses += 1;
      return undefined;
    }
    // Map 的插入顺序当 LRU：命中后移到末尾
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.hits += 1;
    return entry;
  }

  async set(entry: ContentCacheEntry): Promise<void> {
    if (this.maxEntries === 0) return;
    const expiresAt =
      entry.expiresAt !== null
        ? entry.expiresAt
        : this.defaultTtlMs > 0
          ? this.now() + this.defaultTtlMs
          : null;
    this.entries.delete(entry.key);
    this.entries.set(entry.key, { ...entry, expiresAt });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
      this.evictions += 1;
    }
  }

  async delete(key: string): Promise<void> {
    this.entries.delete(key);
  }

  async clear(): Promise<void> {
    this.entries.clear();
  }

  stats(): ContentCacheStats {
    return {
      size: this.entries.size,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
    };
  }
}
