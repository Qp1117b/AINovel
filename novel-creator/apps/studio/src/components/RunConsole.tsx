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
  onRun: () => void;
  onCancel: () => void;
}

export function RunConsole({ running, status, summary, logs, onRun, onCancel }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs.length]);

  return (
    <section className="console">
      <div className="head">
        <button className="primary" onClick={onRun} disabled={running}>
          {running ? '运行中…' : '运行一章'}
        </button>
        <button className="danger" onClick={onCancel} disabled={!running}>
          取消
        </button>
        <span className={`status ${status}`}>{status}</span>
        {summary && (
          <span style={{ color: 'var(--muted)' }}>
            {summary.records.length} 节点 · {summary.durationMs}ms · {summary.usage.inputTokens} 入 /{' '}
            {summary.usage.outputTokens} 出 ·{' '}
            <span style={{ color: 'var(--cost)' }}>
              {summary.usage.cost === null ? '成本待定价' : `¥${summary.usage.cost.toFixed(4)}`}
            </span>
          </span>
        )}
      </div>
      <div className="log" ref={ref}>
        {logs.length === 0 && <div style={{ color: 'var(--muted)' }}>点「运行一章」看一次真实的执行链。</div>}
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
