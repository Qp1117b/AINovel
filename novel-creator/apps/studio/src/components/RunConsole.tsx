import { useEffect, useRef } from 'react';

import type { RunSummary } from '@engine/core';

export interface LogLine {
  time: string;
  text: string;
  tone: 'plain' | 'ok' | 'warn' | 'err';
}

interface Props {
  running: boolean;
  status: string;
  summary: RunSummary | null;
  logs: LogLine[];
  /** 覆盖 summary 的单章成本（长篇模式含抽取/审校辅助运行） */
  billableCost: number | null | undefined;
  runDisabled: boolean;
  runLabel: string;
  onRun: () => void;
  onCancel: () => void;
}

export function RunConsole({
  running,
  status,
  summary,
  logs,
  billableCost,
  runDisabled,
  runLabel,
  onRun,
  onCancel,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs.length]);

  const cost = billableCost === undefined ? (summary?.usage.cost ?? null) : billableCost;
  const header = summary === null ? null : billableCost === undefined ? '单章成本' : '本章总花费';

  return (
    <section className="console">
      <div className="head">
        <button className="primary" onClick={onRun} disabled={running || runDisabled}>
          {running ? '运行中…' : runLabel}
        </button>
        <button className="danger" onClick={onCancel} disabled={!running}>
          取消
        </button>
        <span className={`status ${status}`}>{status}</span>
        {summary && (
          <span style={{ color: 'var(--muted)' }}>
            {billableCost === undefined ? `${summary.records.length} 节点` : `主链 ${summary.records.length} 节点`} ·{' '}
            {summary.durationMs}ms · {summary.usage.inputTokens} 入 /
            {summary.usage.outputTokens} 出 ·{' '}
            {summary.cacheHits > 0 && <span style={{ color: 'var(--cost)' }}>缓存 {summary.cacheHits} · </span>}
            {summary.checkpointHits > 0 && <span>断点 {summary.checkpointHits} · </span>}
            {(summary.degradedNodes?.length ?? 0) > 0 && (
              <span style={{ color: 'var(--warn)' }}>降级 {summary.degradedNodes.length} · </span>
            )}
            <span style={{ color: 'var(--cost)' }}>
              {cost === null ? `${header}待定价` : `${header} ¥${cost.toFixed(4)}`}
            </span>
          </span>
        )}
      </div>
      <div className="log" ref={ref}>
        {logs.length === 0 && (
          <div style={{ color: 'var(--muted)' }}>点「{runLabel}」看一次真实的执行链。</div>
        )}
        {logs.map((line, i) => (
          <div key={i}>
            <span className="t">{line.time}</span>
            <span className={line.tone}>{line.text}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
