import { useEffect, useMemo, useRef, useState } from 'react';

import { Engine, type NodeSpec, type RunSummary, type Workflow } from '@engine/core';
import { createDefaultRegistry } from '@engine/nodes';
import { MockHost } from '@engine/mock';
import { migrateV1Config } from '@engine/migrate';
import { ChapterService } from '@engine/app';
import type { ChapterRecord, RunRecord } from '@engine/repo';
import configJson from '../../../configs/互动小说无图配置.json';

import { CanvasView, type NodeStatus } from './components/CanvasView';
import { Inspector } from './components/Inspector';
import { RunConsole, type LogLine } from './components/RunConsole';
import { IndexedDbRepo } from './repo/indexeddb';

const PROJECT_ID = 'novel-demo';
const PRICES = [{ provider: 'mock', model: '*', inputPerMTok: 1, outputPerMTok: 2 }];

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

  const registry = useMemo(() => createDefaultRegistry(), []);
  const repo = useMemo(() => new IndexedDbRepo(), []);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    void repo.listChapters(PROJECT_ID).then(setChapters);
    void repo.listRuns(PROJECT_ID).then(setRuns);
  }, [repo]);

  const node = workflow.nodes.find((n) => n.id === selectedId) ?? null;
  const spec: NodeSpec | null = node ? (registry.specFor(node) ?? null) : null;
  const cost = selectedId ? (costs[selectedId] ?? null) : null;
  const output = selectedId && summary ? summary.outputs[selectedId] : undefined;
  const status = running ? 'running' : (summary?.status ?? 'idle');

  const pushLog = (line: Omit<LogLine, 'time'>): void => {
    setLogs((prev) => [...prev.slice(-400), { ...line, time: clock() }]);
  };

  const runChapter = async (): Promise<void> => {
    if (running) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setRunning(true);
    setLogs([]);
    setStatuses({});
    setCosts({});
    setSummary(null);
    setLiveText('');
    setLiveNodeId(null);

    const host = new MockHost({ latencyMs: 90, streaming: true });
    const engine = new Engine({
      registry,
      host,
      prices: PRICES,
      budget: { limit: 5, warnRatio: 0.8 },
      onEvent: (event) => {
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
      },
    });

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
      const [nextChapters, nextRuns] = await Promise.all([
        repo.listChapters(PROJECT_ID),
        repo.listRuns(PROJECT_ID),
      ]);
      setChapters(nextChapters);
      setRuns(nextRuns);
      if (result.chapter) pushLog({ text: `已落库：${result.chapter.title}（${result.chapter.content.length} 字）`, tone: 'ok' });
    } catch (e) {
      pushLog({ text: `启动失败：${e instanceof Error ? e.message : String(e)}`, tone: 'err' });
    } finally {
      setRunning(false);
      controllerRef.current = null;
    }
  };

  const cancel = (): void => {
    controllerRef.current?.abort();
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
        <div className="meta">
          {migration.workflow.name} · {workflow.nodes.length} 节点 / {workflow.connections.length} 连线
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
        <span className="budget">{summary?.usage.cost === null || !summary ? '—' : `¥${summary.usage.cost.toFixed(4)}`}</span>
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
              <small>{c.content.slice(0, 60)}</small>
            </span>
          </div>
        ))}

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

      <CanvasView
        workflow={workflow}
        statuses={statuses}
        costs={costs}
        selectedId={selectedId}
        onSelect={setSelectedId}
      />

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

      <RunConsole
        running={running}
        status={status}
        summary={summary}
        logs={logs}
        onRun={() => void runChapter()}
        onCancel={cancel}
      />
    </div>
  );
}
