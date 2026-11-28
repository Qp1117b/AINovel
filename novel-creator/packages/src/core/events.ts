/**
 * core/events —— 引擎事件
 * UI 只订阅事件，不读引擎内部状态。
 */

import type { EngineErrorInfo } from './errors.ts';
import type { RunStatus } from './types.ts';

export type EngineEvent =
  | { type: 'run.start'; runId: string; nodeCount: number }
  | { type: 'run.finish'; runId: string; status: RunStatus; durationMs: number }
  | { type: 'node.start'; runId: string; nodeId: string; nodeType: string; attempt: number }
  | { type: 'node.retry'; nodeId: string; attempt: number; delayMs: number; reason: string }
  | { type: 'node.complete'; nodeId: string; nodeType: string; outputs: string[]; ms: number; cost: number | null }
  | { type: 'node.reuse'; nodeId: string; source: 'checkpoint' | 'cache'; cacheKey?: string }
  | { type: 'node.degraded'; nodeId: string; nodeType: string; error: EngineErrorInfo; outputs: string[] }
  | { type: 'node.error'; nodeId: string; nodeType: string; error: EngineErrorInfo }
  | { type: 'usage'; inputTokens: number; outputTokens: number; cost: number | null; warning: boolean }
  | { type: 'token'; nodeId: string; delta: string };

export type EventSink = (event: EngineEvent) => void;
