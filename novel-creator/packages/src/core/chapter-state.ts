/**
 * core/chapter-state —— 章节生命周期状态机
 * 只允许表格里的迁移；非法迁移直接抛错，避免 UI/服务各自猜状态。
 *   draft → pending_review → approved ⇄ revised
 *                      ↘ rejected
 * rejected 是终态；重写会生成一条新的 draft。
 */

import { EngineError } from './errors.ts';

export type ChapterState = 'draft' | 'pending_review' | 'approved' | 'revised' | 'rejected';

export type ChapterEvent = 'submit' | 'approve' | 'reject' | 'revise';

const TABLE: Record<ChapterState, Partial<Record<ChapterEvent, ChapterState>>> = {
  draft: { submit: 'pending_review' },
  pending_review: { approve: 'approved', reject: 'rejected' },
  approved: { revise: 'revised' },
  revised: { revise: 'revised' },
  rejected: {},
};

export function transitionChapter(from: ChapterState, event: ChapterEvent): ChapterState {
  const next = TABLE[from][event];
  if (!next) {
    throw new EngineError('validation', `非法章节状态迁移：${from} --${event}-->`);
  }
  return next;
}

/** 旧数据没有 status 时按已发布处理 */
export function normalizeChapterState(status: ChapterState | undefined): ChapterState {
  return status ?? 'approved';
}

export function isPublishedChapter(status: ChapterState | undefined): boolean {
  const state = normalizeChapterState(status);
  return state === 'approved' || state === 'revised';
}

export function isReviewableChapter(status: ChapterState | undefined): boolean {
  const state = normalizeChapterState(status);
  return state === 'draft' || state === 'pending_review';
}
