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
  /** 上一章世界书命中摘要，例如「世界书 2/6 命中 · 640/1200 tokens」 */
  lorebook?: string;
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
  lorebook,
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
  const nextIndex = draft?.index ?? (chapter?.index ?? 0) + 1;
  const usedRatio = report ? Math.min(1, report.used / Math.max(1, report.budget)) : 0;

  return (
    <div className="longform">
      <header className="lf-head">
        <div className="lf-title">
          <span className="eyebrow">LONG FORM · CHAPTER {String(nextIndex).padStart(2, '0')}</span>
          <h1>下一章</h1>
          <p>
            档案 {archiveSize} 个实体 · 装配预算 {budget} tokens · {gate ? '先审后落库' : '生成后直接落库'}
          </p>
        </div>
        <label className="gate-toggle">
          <input type="checkbox" checked={gate} onChange={(e) => onGate(e.target.checked)} disabled={pending} />
          <span className="switch" />
          先审后落库
        </label>
      </header>

      {pending && (
        <div className="gate-banner">
          <div className="gate-text">
            <span className="eyebrow warn">REVIEW REQUIRED</span>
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
        <section className="lf-card brief">
          <div className="card-head">
            <h2>本章指令</h2>
            <span>{instruction.length} 字</span>
          </div>
          <textarea
            value={instruction}
            onChange={(e) => onInstruction(e.target.value)}
            rows={4}
            placeholder="这一章要推进什么？"
          />
          <div className="field-row">
            <label className="inline-field">
              <span>上下文预算</span>
              <input
                className="num"
                type="number"
                min={600}
                max={3000}
                step={100}
                value={budget}
                onChange={(e) => onBudget(Number(e.target.value))}
              />
            </label>
            <span className="worldbook-chip">正史 {worldbook.length} 字 · 必保</span>
            {lorebook ? <span className="worldbook-chip lore">{lorebook}</span> : null}
          </div>
        </section>

        <section className="lf-card budget">
          <div className="card-head">
            <h2>上下文预算</h2>
            {report ? (
              <span className={`pill ${usedRatio > 0.9 ? 'warn' : 'ok'}`}>{Math.round(usedRatio * 100)}%</span>
            ) : (
              <span className="pill">未运行</span>
            )}
          </div>
          {report ? (
            <>
              <div className="budget-line">
                <span>{report.used} / {report.budget} tokens</span>
                <span style={{ color: report.used > report.budget * 0.9 ? 'var(--warn)' : 'var(--ok)' }}>
                  丢弃 {report.dropped.length} · 截断 {report.truncated.length}
                </span>
              </div>
              <div className="budget-bar">
                <div style={{ width: `${usedRatio * 100}%` }} />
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
            <div className="empty">运行一章后，这里逐段显示谁进了上下文、谁被截断、谁被丢弃。</div>
          )}
        </section>

        <section className="lf-card prev">
          <div className="card-head">
            <h2>上一章</h2>
            {chapter && <span>CH.{String(chapter.index).padStart(2, '0')}</span>}
          </div>
          {chapter ? (
            <div className="chapter-prose">{chapter.content.slice(0, 600)}</div>
          ) : (
            <div className="empty">还没有章节，写完第一章后这里显示上一章尾部。</div>
          )}
        </section>

        <section className="lf-card consistency">
          <div className="card-head">
            <h2>一致性</h2>
            {findings.length > 0 && (
              <span className={`pill ${blocking ? 'err' : 'warn'}`}>{findings.length} 条</span>
            )}
          </div>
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
        </section>
      </div>
    </div>
  );
}
