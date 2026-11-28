import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';

import {
  Engine,
  isPublishedChapter,
  isReviewableChapter,
  type ContextReport,
  type EngineEvent,
  type EntityRecord,
  type NodeSpec,
  type RunSummary,
  type Workflow,
} from '@engine/core';
import { createDefaultRegistry } from '@engine/nodes';
import { MockHost } from '@engine/mock';
import { migrateV1Config } from '@engine/migrate';
import { ChapterService } from '@engine/app';
import { LongFormService } from '@engine/long-form';
import { longStory } from '@engine/long-story';
import type { ChapterRecord, RunRecord } from '@engine/repo';
import configJson from '../../../configs/互动小说无图配置.json';

import type { NodeStatus } from './components/CanvasView';
import { Inspector } from './components/Inspector';
import { LongFormPanel, type ConsistencyFinding } from './components/LongFormPanel';
import { RunConsole, type LogLine } from './components/RunConsole';
import { IndexedDbRepo } from './repo/indexeddb';

// 长篇模式不需要 React Flow：把画布拆成按需块，冷开少背一份依赖。
const CanvasView = lazy(async () => {
  const mod = await import('./components/CanvasView');
  return { default: mod.CanvasView };
});

const PROJECT_ID = 'novel-demo';
const PRICES = [{ provider: 'mock', model: '*', inputPerMTok: 1, outputPerMTok: 2 }];
const WORLDBOOK = '墓碑试炼：每夜子时墓碑会移动；地下传来的敲击若被回应，试炼开始。';

type Mode = 'single' | 'long';

function clock(): string {
  return new Date().toLocaleTimeString('zh-CN', { hour12: false });
}

export function App() {
  const [migration] = useState(() => migrateV1Config(configJson));
  const [workflow, setWorkflow] = useState<Workflow>(migration.workflow);
  const [selectedId, setSelectedId] = useState<string | null>(migration.workflow.nodes[0]?.id ?? null);
  const [statuses, setStatuses] = useState<Record<string, NodeStatus>>({});
  const [costs, setCosts] = useState<Record<string, number | null>>({});
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [running, setRunning] = useState(false);
  const [liveText, setLiveText] = useState('');
  const [liveNodeId, setLiveNodeId] = useState<string | null>(null);
  const [chapters, setChapters] = useState<ChapterRecord[]>([]);
  const [runs, setRuns] = useState<RunRecord[]>([]);

  const [mode, setMode] = useState<Mode>(() =>
    new URLSearchParams(location.search).get('mode') === 'long' ? 'long' : 'single',
  );
  const [longInstruction, setLongInstruction] = useState('苏婉婉在墓碑前追问林风左臂旧伤的来历。');
  const [longBudget, setLongBudget] = useState(900);
  const [longReport, setLongReport] = useState<ContextReport | null>(null);
  const [longFindings, setLongFindings] = useState<ConsistencyFinding[]>([]);
  const [longBlocking, setLongBlocking] = useState(false);
  const [longArchive, setLongArchive] = useState(0);
  const [longTotalCost, setLongTotalCost] = useState<number | null>(null);
  const [longEntities, setLongEntities] = useState<EntityRecord[]>([]);
  const [longGate, setLongGate] = useState(true);
  const [longPending, setLongPending] = useState(false);
  const [longDraft, setLongDraft] = useState<ChapterRecord | null>(null);
  const [longPendingEntities, setLongPendingEntities] = useState(0);
  const [longApproving, setLongApproving] = useState(false);
  const [longEditing, setLongEditing] = useState(false);
  const [longEditText, setLongEditText] = useState('');
  const [longSaving, setLongSaving] = useState(false);

  const registry = useMemo(() => createDefaultRegistry(), []);
  const repo = useMemo(() => new IndexedDbRepo(), []);
  const controllerRef = useRef<AbortController | null>(null);
  const longServiceRef = useRef<{ service: LongFormService; budget: number } | null>(null);

  const applyChapterList = (all: ChapterRecord[]): void => {
    setChapters(all.filter((chapter) => isPublishedChapter(chapter.status)));
    const reviewable = all
      .filter((chapter) => isReviewableChapter(chapter.status))
      .sort((a, b) => b.index - a.index)[0];
    if (reviewable) {
      setLongPending(true);
      setLongDraft(reviewable);
      setLongPendingEntities(reviewable.pendingEntities?.length ?? 0);
      const review = reviewable.pendingReview;
      if (review) {
        setLongReport(review.report);
        setLongFindings(review.issues);
        setLongBlocking(review.blocking);
        setLongTotalCost(review.totalCost);
      }
    }
  };

  useEffect(() => {
    void repo.listChapters(PROJECT_ID).then(applyChapterList);
    void repo.listRuns(PROJECT_ID).then(setRuns);
    void (repo.loadEntities?.(PROJECT_ID) ?? Promise.resolve([])).then((records) => {
      setLongEntities(records);
      setLongArchive(records.length);
    });
  }, [repo]);

  const node = workflow.nodes.find((n) => n.id === selectedId) ?? null;
  const spec: NodeSpec | null = node ? (registry.specFor(node) ?? null) : null;
  const cost = selectedId ? (costs[selectedId] ?? null) : null;
  const output = selectedId && summary ? summary.outputs[selectedId] : undefined;
  const status = running
    ? 'running'
    : mode === 'long' && longPending
      ? 'pending_review'
      : (summary?.status ?? 'idle');
  const latestChapter = chapters.length > 0 ? (chapters[chapters.length - 1] ?? null) : null;
  const displayChapter = mode === 'long' ? (longDraft ?? latestChapter) : latestChapter;
  const runCost = mode === 'long' ? longTotalCost : (summary?.usage.cost ?? null);

  const pushLog = (line: Omit<LogLine, 'time'>): void => {
    setLogs((prev) => [...prev.slice(-400), { ...line, time: clock() }]);
  };

  const handleEvent = (event: EngineEvent): void => {
    switch (event.type) {
      case 'run.start':
        pushLog({ text: `▶ run ${event.runId} · ${event.nodeCount} 节点`, tone: 'plain' });
        break;
      case 'node.start':
        setStatuses((prev) => ({ ...prev, [event.nodeId]: 'running' }));
        setLiveText('');
        setLiveNodeId(event.nodeId);
        pushLog({ text: `▶ ${event.nodeId} (${event.nodeType}) 第 ${event.attempt} 次`, tone: 'plain' });
        break;
      case 'node.complete':
        setStatuses((prev) => ({ ...prev, [event.nodeId]: 'done' }));
        if (event.cost !== null) setCosts((prev) => ({ ...prev, [event.nodeId]: event.cost }));
        pushLog({
          text: `✓ ${event.nodeId} ${event.ms}ms${event.cost === null ? '' : ` ¥${event.cost.toFixed(6)}`}`,
          tone: 'ok',
        });
        break;
      case 'node.reuse':
        setStatuses((prev) => ({ ...prev, [event.nodeId]: 'reused' }));
        pushLog({ text: `↺ ${event.nodeId} 命中断点，跳过调用`, tone: 'warn' });
        break;
      case 'node.retry':
        pushLog({ text: `↻ ${event.nodeId} 第 ${event.attempt} 次重试（${event.reason}）`, tone: 'warn' });
        break;
      case 'node.error':
        setStatuses((prev) => ({ ...prev, [event.nodeId]: 'failed' }));
        pushLog({ text: `✗ ${event.nodeId} ${event.error.kind}: ${event.error.message}`, tone: 'err' });
        break;
      case 'token':
        setLiveText((prev) => (prev + event.delta).slice(-2400));
        break;
      case 'usage':
        if (event.warning) pushLog({ text: '⚠ 已接近本次预算上限', tone: 'warn' });
        break;
      case 'run.finish':
        pushLog({ text: `■ ${event.status} · ${event.durationMs}ms`, tone: event.status === 'failed' ? 'err' : 'ok' });
        break;
    }
  };

  const buildEngine = (host: MockHost): Engine =>
    new Engine({
      registry,
      host,
      prices: PRICES,
      budget: { limit: 5, warnRatio: 0.8 },
      onEvent: handleEvent,
    });

  const resetRunState = (): void => {
    setLogs([]);
    setStatuses({});
    setCosts({});
    setSummary(null);
    setLiveText('');
    setLiveNodeId(null);
    setLongTotalCost(null);
  };

  const refreshProject = async (): Promise<void> => {
    const [nextChapters, nextRuns, entities] = await Promise.all([
      repo.listChapters(PROJECT_ID),
      repo.listRuns(PROJECT_ID),
      repo.loadEntities?.(PROJECT_ID) ?? Promise.resolve([]),
    ]);
    applyChapterList(nextChapters);
    setRuns(nextRuns);
    setLongEntities(entities);    setLongArchive(entities.length);
  };

  // 闸门要跨“生成草稿 → 人工通过”两次点击，服务实例必须留着；预算变了才重建。
  const ensureLongService = (): LongFormService => {
    const current = longServiceRef.current;
    if (current && current.budget === longBudget) return current.service;

    const host = new MockHost({
      latencyMs: 90,
      streaming: false,
      respond: (request) => {
        if (request.prompt.includes('设定管理员')) {
          return JSON.stringify([
            {
              name: '林风',
              type: '主角',
              facts: ['听见墓碑下的第二次敲击', '左臂旧伤在子时加重'],
            },
            { name: '苏婉婉', type: '女主', facts: ['持有半枚铜镜'] },
          ]);
        }
        if (request.prompt.includes('连续性审校')) {
          return JSON.stringify({
            issues: [{ severity: 'warn', entity: '苏婉婉', message: '她对铜镜的反应与档案记载略有出入。' }],
          });
        }
        return undefined;
      },
    });
    const service = new LongFormService(repo, buildEngine(host), {
      workflow: longStory,
      projectId: PROJECT_ID,
      projectTitle: '无限死亡系统',
      worldbook: WORLDBOOK,
      budgetTokens: longBudget,
      extractEntities: true,
      checkConsistency: true,
    });
    longServiceRef.current = { service, budget: longBudget };
    return service;
  };

  const runLong = async (controller: AbortController): Promise<void> => {
    const service = ensureLongService();

    const result = await service.nextChapter({
      instruction: longInstruction,
      signal: controller.signal,
      preview: longGate,
    });
    setSummary(result.summary);
    setLongReport(result.contextReport);
    setLongFindings(result.consistencyFindings);
    setLongBlocking(result.blocking);
    setLongArchive(result.archiveSize);
    setLongTotalCost(result.totalCost);
    setLongPending(result.pending);
    setLongDraft(result.pending ? result.chapter : null);
    setLongPendingEntities(result.pendingEntities.length);

    await refreshProject();

    if (result.chapter) {
      pushLog({
        text: result.pending
          ? `草稿待审：${result.chapter.title}（${result.chapter.content.length} 字 · 待并入实体 ${result.pendingEntities.length}）`
          : `已落库：${result.chapter.title}（${result.chapter.content.length} 字 · 实体 +${result.entitiesAdded}）`,
        tone: 'ok',
      });
    }
    if (result.contextReport) {
      pushLog({
        text: `上下文 ${result.contextReport.used}/${result.contextReport.budget}，丢弃 ${result.contextReport.dropped.join(',') || '无'}`,
        tone: 'plain',
      });
    }
    if (result.consistencyIssues > 0) {
      pushLog({ text: `一致性：${result.consistencyIssues} 条问题${result.blocking ? '（有阻断项）' : ''}`, tone: 'warn' });
    }
    if (result.extractionError) pushLog({ text: `实体抽取失败：${result.extractionError}`, tone: 'warn' });
  };

  const runChapter = async (): Promise<void> => {
    if (running) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setRunning(true);
    resetRunState();

    const host = new MockHost({ latencyMs: 90, streaming: true });
    const engine = buildEngine(host);

    const service = new ChapterService(repo, engine);
    try {
      const result = await service.runChapter({
        workflow,
        projectId: PROJECT_ID,
        projectTitle: migration.workflow.name,
        chapterIndex: chapters.length + 1,
        signal: controller.signal,
      });
      setSummary(result.summary);
      await refreshProject();
      if (result.chapter) pushLog({ text: `已落库：${result.chapter.title}（${result.chapter.content.length} 字）`, tone: 'ok' });
    } catch (e) {
      pushLog({ text: `启动失败：${e instanceof Error ? e.message : String(e)}`, tone: 'err' });
    } finally {
      setRunning(false);
      controllerRef.current = null;
    }
  };

  const runCurrent = async (): Promise<void> => {
    if (running) return;
    if (longPending) {
      pushLog({ text: '有草稿待审：先「通过并落库」或「丢弃草稿」', tone: 'warn' });
      return;
    }
    if (mode === 'single') {
      await runChapter();
      return;
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    setRunning(true);
    resetRunState();
    try {
      await runLong(controller);
    } catch (e) {
      pushLog({ text: `长篇运行失败：${e instanceof Error ? e.message : String(e)}`, tone: 'err' });
    } finally {
      setRunning(false);
      controllerRef.current = null;
    }
  };

  const cancel = (): void => {
    controllerRef.current?.abort();
  };

  const approveLong = async (): Promise<void> => {
    if (longApproving) return;
    setLongApproving(true);
    try {
      const approved = await ensureLongService().approvePending();
      setLongPending(false);
      setLongDraft(null);
      setLongPendingEntities(0);
      await refreshProject();
      pushLog({
        text: `已通过落库：${approved.chapter.title}（实体 +${approved.entitiesAdded} · 档案 ${approved.archiveSize}）`,
        tone: 'ok',
      });
    } catch (e) {
      pushLog({ text: `通过失败：${e instanceof Error ? e.message : String(e)}`, tone: 'err' });
    } finally {
      setLongApproving(false);
    }
  };

  const discardLong = async (): Promise<void> => {
    if (longApproving) return;
    setLongApproving(true);
    try {
      await ensureLongService().discardPending();
      setLongPending(false);
      setLongDraft(null);
      setLongPendingEntities(0);
      await refreshProject();
      pushLog({ text: '已丢弃草稿，章节与档案未改动', tone: 'warn' });
    } catch (e) {
      pushLog({ text: `丢弃失败：${e instanceof Error ? e.message : String(e)}`, tone: 'err' });
    } finally {
      setLongApproving(false);
    }
  };

  const startRevision = (): void => {
    if (!displayChapter) return;
    setLongEditText(displayChapter.content);
    setLongEditing(true);
  };

  const cancelRevision = (): void => {
    setLongEditing(false);
    setLongEditText('');
  };

  const saveRevision = async (): Promise<void> => {
    if (!displayChapter || longSaving) return;
    if (longEditText.trim() === '') {
      pushLog({ text: '修订正文不能为空', tone: 'warn' });
      return;
    }
    setLongSaving(true);
    try {
      const revised = await ensureLongService().reviseChapter(displayChapter.index, longEditText);
      await refreshProject();
      setLongEditing(false);
      setLongEditText('');
      pushLog({ text: `已保存修订：第 ${revised.index} 章（${revised.content.length} 字）`, tone: 'ok' });
    } catch (e) {
      pushLog({ text: `修订失败：${e instanceof Error ? e.message : String(e)}`, tone: 'err' });
    } finally {
      setLongSaving(false);
    }
  };

  const applyParams = (nodeId: string, params: Record<string, unknown>): void => {
    setWorkflow((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => (n.id === nodeId ? { ...n, params } : n)),
    }));
    pushLog({ text: `参数已更新：${nodeId}（下一次运行生效）`, tone: 'plain' });
  };

  return (
    <div className="nc-studio">
      <header className="topbar">
        <div className="brand">
          Novel <span>Studio</span>
        </div>
        <div className="mode-switch">
          <button
            className={mode === 'single' ? 'active' : ''}
            onClick={() => {
              cancelRevision();
              setMode('single');
            }}
          >
            单章
          </button>
          <button
            className={mode === 'long' ? 'active' : ''}
            onClick={() => {
              cancelRevision();
              setMode('long');
            }}
          >
            长篇
          </button>
        </div>
        <div className="meta">
          {mode === 'single'
            ? `${migration.workflow.name} · ${workflow.nodes.length} 节点 / ${workflow.connections.length} 连线`
            : `长篇上下文链路 · 预算 ${longBudget} tokens · 档案 ${longArchive} 个实体`}
        </div>
        <span className={`badge ${migration.errors.length > 0 ? 'warn' : 'ok'}`}>
          {migration.errors.length > 0 ? `${migration.errors.length} 个问题` : '迁移校验通过'}
        </span>
        {migration.warnings.length > 0 && (
          <span className="badge warn">{migration.warnings.length} 条语义告警</span>
        )}
        <div className="spacer" />
        <span className="meta">预算</span>
        <span className="budget">¥5.00</span>
        <span className="meta">本次</span>
        <span className="budget">
          {summary === null ? '—' : runCost === null ? '待定价' : `¥${runCost.toFixed(4)}`}
        </span>
      </header>

      <aside className="rail">
        <h3>项目</h3>
        <div className="project-card">
          <div className="title">无限死亡系统</div>
          <div className="sub">互动小说 · v1 配置迁移版</div>
          <div className="sub">{runs.length} 次运行 / {chapters.length} 章</div>
        </div>

        <h3>章节</h3>
        {chapters.length === 0 && <div className="empty">还没有章节。运行一章，正文会自动落库。</div>}
        {chapters.map((c) => (
          <div className="chapter" key={c.id}>
            <span className="idx">{c.index}</span>
            <span className="t">
              {c.title}
              {c.status === 'revised' && (
                <span className="rev">{c.revisions?.length ? `修订 ${c.revisions.length}` : '修订'}</span>
              )}
              <small>{c.content.slice(0, 60)}</small>
            </span>
          </div>
        ))}

        {mode === 'long' && (
          <>
            <h3>实体档案</h3>
            {longEntities.length === 0 && (
              <div className="empty">还没有档案。写完一章会自动抽取人物与设定。</div>
            )}
            {longEntities.map((entity) => (
              <div className="entity" key={entity.name}>
                <span className="who">{entity.name}</span>
                <span className="kind">{entity.type}</span>
                {entity.facts.slice(0, 2).map((fact, i) => (
                  <small key={i}>{fact}</small>
                ))}
              </div>
            ))}
          </>
        )}

        <h3>运行记录</h3>
        {runs.slice(0, 5).map((r) => (
          <div className="chapter" key={r.runId}>
            <span className="idx" style={{ width: 56 }}>
              {new Date(r.startedAt).toLocaleTimeString('zh-CN', { hour12: false })}
            </span>
            <span className="t">
              {r.status}
              <small>
                {r.usage.calls} 次调用 · {r.usage.cost === null ? '待定价' : `¥${r.usage.cost.toFixed(4)}`}
              </small>
            </span>
          </div>
        ))}

        {migration.warnings.length > 0 && (
          <>
            <h3>迁移告警</h3>
            {migration.warnings.slice(0, 6).map((w) => (
              <div key={w} style={{ color: 'var(--muted)', fontSize: 11 }}>
                ⚠ {w}
              </div>
            ))}
            {migration.warnings.length > 6 && (
              <div style={{ color: 'var(--muted)', fontSize: 11 }}>…另 {migration.warnings.length - 6} 条</div>
            )}
          </>
        )}
      </aside>

      {mode === 'single' ? (
        <Suspense fallback={<div className="empty">画布加载中…</div>}>
          <CanvasView
            workflow={workflow}
            statuses={statuses}
            costs={costs}
            selectedId={selectedId}
            onSelect={setSelectedId}
          />
        </Suspense>
      ) : (
        <LongFormPanel
          instruction={longInstruction}
          onInstruction={setLongInstruction}
          budget={longBudget}
          onBudget={setLongBudget}
          worldbook={WORLDBOOK}
          report={longReport}
          findings={longFindings}
          blocking={longBlocking}
          archiveSize={longArchive}
          chapter={latestChapter}
          gate={longGate}
          onGate={setLongGate}
          pending={longPending}
          draft={longDraft}
          pendingEntities={longPendingEntities}
          approving={longApproving}
          onApprove={() => void approveLong()}
          onDiscard={discardLong}
        />
      )}

      {mode === 'single' ? (
        <Inspector
          node={node}
          spec={spec}
          workflow={workflow}
          status={node ? (statuses[node.id] ?? 'idle') : 'idle'}
          cost={cost}
          output={output}
          liveText={liveNodeId === selectedId ? liveText : ''}
          onApplyParams={applyParams}
        />
      ) : (
        <aside className="inspector">
          <h3>长篇运行</h3>
          <div className="kv">
            <span className="k">状态</span>
            <span className="v">{status}</span>
            <span className="k">成本</span>
            <span className="v" style={{ color: 'var(--cost)' }}>
              {longTotalCost === null ? '—' : `¥${longTotalCost.toFixed(4)}`}
            </span>
            <span className="k">实体档案</span>
            <span className="v">{longArchive}</span>
            <span className="k">一致性</span>
            <span className="v" style={{ color: longBlocking ? 'var(--err)' : 'var(--muted)' }}>
              {longFindings.length} 条{longBlocking ? '（含阻断）' : ''}
            </span>
          </div>
          <div className="section-row">
            <h3 style={{ margin: 0 }}>{longPending ? '待审草稿' : '本章正文'}</h3>
            {displayChapter && !longPending && !longEditing && (
              <button className="ghost" onClick={startRevision}>
                修订本章
              </button>
            )}
          </div>
          {longEditing ? (
            <>
              <textarea
                className="revision"
                value={longEditText}
                onChange={(e) => setLongEditText(e.target.value)}
                rows={10}
              />
              <div className="row" style={{ marginTop: 8 }}>
                <button className="primary" onClick={() => void saveRevision()} disabled={longSaving}>
                  {longSaving ? '保存中…' : '保存修订'}
                </button>
                <button className="ghost" onClick={cancelRevision} disabled={longSaving}>
                  取消
                </button>
              </div>
            </>
          ) : displayChapter ? (
            <div className="preview">{displayChapter.content}</div>
          ) : (
            <div className="empty">还没有章节。写完一章后这里显示全文。</div>
          )}
        </aside>
      )}

      <RunConsole
        running={running}
        status={status}
        summary={summary}
        logs={logs}
        billableCost={mode === 'long' ? longTotalCost : undefined}
        runDisabled={longPending || longEditing}
        runLabel={mode === 'long' ? (longGate ? '生成草稿（长篇）' : '写下一章（长篇）') : '运行一章'}
        onRun={() => void runCurrent()}
        onCancel={cancel}
      />
    </div>
  );
}
