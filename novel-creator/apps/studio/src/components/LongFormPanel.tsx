import type { ContextReport } from '@engine/core';
import type { ChapterRecord } from '@engine/repo';

export interface ConsistencyFinding {
  severity: 'error' | 'warn';
  entity: string;
  message: string;
}

interface Props {
  instruction: string;
  onInstruction: (value: string) => void;
  budget: number;
  onBudget: (value: number) => void;
  worldbook: string;
  report: ContextReport | null;
  findings: ConsistencyFinding[];
  blocking: boolean;
  archiveSize: number;
  chapter: ChapterRecord | null;
  gate: boolean;
  onGate: (value: boolean) => void;
  pending: boolean;
  draft: ChapterRecord | null;
  pendingEntities: number;
  approving: boolean;
  onApprove: () => void;
  onDiscard: () => void;
}

export function LongFormPanel({
  instruction,
  onInstruction,
  budget,
  onBudget,
  worldbook,
  report,
  findings,
  blocking,
  archiveSize,
  chapter,
  gate,
  onGate,
  pending,
  draft,
  pendingEntities,
  approving,
  onApprove,
  onDiscard,
}: Props) {
  return (
    <div className="longform">
      <div className="lf-head">
        <div>
          <div style={{ fontWeight: 700, fontSize: 15 }}>长篇模式 · 下一章</div>
          <div style={{ color: 'var(--muted)', fontSize: 11, marginTop: 2 }}>
            档案 {archiveSize} 个实体 · 装配预算 {budget} tokens
          </div>
        </div>
        <label className="gate-toggle">
          <input type="checkbox" checked={gate} onChange={(e) => onGate(e.target.checked)} disabled={pending} />
          先审后落库
        </label>
      </div>

      {pending && (
        <div className="gate-banner">
          <div className="gate-text">
            <strong>草稿待审</strong>
            <span>
              {draft?.title ?? '未命名'} · {draft?.content.length ?? 0} 字 · 待并入实体 {pendingEntities} 个
            </span>
            <small>通过后才会写章节、合并档案；丢弃则两者都不动。</small>
          </div>
          <div className="gate-actions">
            <button className="primary" onClick={onApprove} disabled={approving}>
              {approving ? '落库中…' : '通过并落库'}
            </button>
            <button className="danger" onClick={onDiscard} disabled={approving}>
              丢弃草稿
            </button>
          </div>
        </div>
      )}

      <div className="lf-grid">
        <div className="lf-col">
          <h3>本章指令</h3>
          <textarea
            value={instruction}
            onChange={(e) => onInstruction(e.target.value)}
            rows={4}
            placeholder="这一章要推进什么？"
          />
          <div className="row" style={{ marginTop: 8 }}>
            <span style={{ color: 'var(--muted)', fontSize: 11 }}>预算</span>
            <input
              className="num"
              type="number"
              min={600}
              max={3000}
              step={100}
              value={budget}
              onChange={(e) => onBudget(Number(e.target.value))}
            />
            <span style={{ color: 'var(--muted)', fontSize: 11 }}>
              世界书 {worldbook.length} 字（必保）
            </span>
          </div>
          <h3 style={{ marginTop: 14 }}>上一章</h3>
          {chapter ? (
            <div className="preview">{chapter.content.slice(0, 600)}</div>
          ) : (
            <div className="empty">还没有章节，写完第一章后这里显示上一章尾部。</div>
          )}
        </div>

        <div className="lf-col">
          <h3>上下文预算账</h3>
          {report ? (
            <>
              <div className="budget-line">
                <span>
                  {report.used} / {report.budget} tokens
                </span>
                <span style={{ color: report.used > report.budget * 0.9 ? 'var(--warn)' : 'var(--ok)' }}>
                  丢弃 {report.dropped.length} · 截断 {report.truncated.length}
                </span>
              </div>
              <div className="budget-bar">
                <div style={{ width: `${Math.min(100, (report.used / Math.max(1, report.budget)) * 100)}%` }} />
              </div>
              <div className="section-list">
                {report.sections.map((section) => (
                  <div className="section-row" key={section.id}>
                    <span className={section.included ? 'sec-id' : 'sec-id dropped'}>{section.id}</span>
                    <span className="sec-tokens">
                      {section.tokens}/{section.originalTokens}
                    </span>
                    <span className="sec-flag">
                      {!section.included ? '丢弃' : section.truncated ? '截断' : '完整'}
                    </span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="empty">写完一章后，这里逐段显示谁进了上下文、谁被截断、谁被丢弃。</div>
          )}

          <h3 style={{ marginTop: 14 }}>一致性</h3>
          {findings.length === 0 ? (
            <div className="empty">本章没有发现与档案矛盾的地方。</div>
          ) : (
            <div className="issues">
              {findings.map((issue, i) => (
                <div className={`issue ${issue.severity}`} key={i}>
                  <span className="tag">{issue.severity === 'error' ? '阻断' : '提示'}</span>
                  <span className="who">{issue.entity}</span>
                  {issue.message}
                </div>
              ))}
              {blocking && <div style={{ color: 'var(--err)', fontSize: 11 }}>存在 error 级问题，建议人工复核。</div>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
