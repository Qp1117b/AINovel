import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';

import {
  Engine,
  CharacterFunctionRegistry,
  MemoryContentCache,
  buildFunctionAccess,
  createWorkflowTemplate,
  createWorkflowTemplatePack,
  defaultFormatProfiles,
  ensureStory,
  isPublishedChapter,
  isReviewableChapter,
  mergeWorkflowTemplatePack,
  normalizeFormats,
  normalizeFormatProfiles,
  parseWorkflow,
  parseWorkflowTemplate,
  parseWorkflowTemplatePack,
  registerFunctionBindings,
  serializeWorkflowTemplatePack,
  summarizeWorkflowTemplate,
  type ChapterFormat,
  type CharacterFunctionBinding,
  type CharacterWorkflowFragment,
  type ContextReport,
  type EngineEvent,
  type EntityRecord,
  type FormatProfiles,
  type GenerateMediaRequest,
  type HostPort,
  type LoreEntry,
  type MediaAsset,
  type MediaKind,
  type MemoryEntry,
  type MemoryThread,
  type NodeSpec,
  type RunSummary,
  type RepairWorkflowFragment,
  type StateEvent,
  type StoryGraph,
  type Workflow,
  type WorkflowTemplate,
  type WorkflowTemplateSummary,
} from '@engine/core';
import { createDefaultRegistry } from '@engine/nodes';
import { MockHost } from '@engine/mock';
import { OpenAICompatHost } from '@engine/openai';
import { MediaHost } from '@engine/host-media';
import { CompositeHost } from '@engine/host-composite';
import { migrateV1Config } from '@engine/migrate';
import { ChapterService } from '@engine/app';
import { LongFormService, type SaveStoryOptions } from '@engine/long-form';
import { longStory } from '@engine/long-story';
import type { ChapterRecord, RunRecord, StoryRevision } from '@engine/repo';
import configJson from '../../../configs/互动小说无图配置.json';

import type { NodeStatus } from './components/CanvasView';
import { Inspector } from './components/Inspector';
import { LongFormPanel, type ConsistencyFinding } from './components/LongFormPanel';
import { ChapterFormsPanel } from './components/ChapterFormsPanel';
import { ChapterPreview } from './components/ChapterPreview';
import { LongReader } from './components/LongReader';
import { CharacterPanel } from './components/CharacterPanel';
import { StateEventsPanel } from './components/StateEventsPanel';
import { WorldbookPanel } from './components/WorldbookPanel';
import { FormatSettingsDialog } from './components/FormatSettingsDialog';
import { BranchEditor } from './components/BranchEditor';
import { ResourcePanel, type ProbeState } from './components/ResourcePanel';
import { RunConsole, type LogLine } from './components/RunConsole';
import { IndexedDbRepo } from './repo/indexeddb';
import { layeredLayout } from './layout';
import {
  endpointLabel,
  loadResource,
  presetById,
  resourceSignature,
  sanitizeResource,
  saveResource,
  mediaSummary,
  toMediaProviders,
  toPriceRules,
  type PresetId,
  type ResourceConfig,
} from './resource';

// 长篇模式不需要 React Flow：把画布拆成按需块，冷开少背一份依赖。
const CanvasView = lazy(async () => {
  const mod = await import('./components/CanvasView');
  return { default: mod.CanvasView };
});

const PROJECT_ID = 'novel-demo';
const WORLDBOOK = '墓碑试炼：每夜子时墓碑会移动；地下传来的敲击若被回应，试炼开始。';
/**
 * 结构化设定：只在关键词命中时注入，省预算也少干扰。
 * 演示库对应《无限死亡系统》的墓碑试炼线。
 */
const LOREBOOK: LoreEntry[] = [
  {
    id: 'tomb-valley',
    name: '墓碑谷',
    keys: ['墓碑', '墓碑谷', '坟'],
    content: '墓碑谷在岛北，终年大雾；雾起时方向会错乱，指南针指回原地。',
    effect: { sticky: 1 },
    order: 1,
  },
  {
    id: 'trial-rule',
    name: '墓碑试炼规则',
    keys: ['试炼', '子时'],
    content: '子时墓碑移动一次；只有回应地下的敲击才会开始试炼，回应三次即失败。',
    strategy: 'constant',
    order: 2,
  },
  {
    id: 'su-wanwan',
    name: '苏婉婉',
    keys: ['苏婉婉', '婉婉'],
    secondaryKeys: ['墓碑', '试炼'],
    logic: 'and_any',
    content: '苏婉婉，152cm，半透明灵魂体；记得林风，但记不得自己怎么死的。',
    order: 3,
  },
  {
    id: 'jade',
    name: '玉佩',
    keys: ['玉佩', '玉'],
    content: '玉佩内侧刻着「归」字，遇到雾会发烫；是苏婉婉唯一留下的实物。',
    order: 4,
  },
  {
    id: 'death-system',
    name: '无限死亡系统',
    keys: ['系统', '复活', '死亡'],
    content: '死亡后回到最近一次「锚点」；每死一次，锚点向前推一章，记忆保留但有损耗。',
    order: 5,
  },
  {
    id: 'bell',
    name: '钟声',
    keys: ['钟声', '钟'],
    content: '钟声每晚三次，第三次之后岛上的时间会倒退一刻钟。',
    effect: { cooldown: 2 },
    order: 6,
  },
  {
    id: 'archive-room',
    name: '旧档案室',
    keys: ['档案', '门'],
    recursion: { delayUntil: 1 },
    content: '墓碑下的门通向旧档案室，里面的登记簿写着所有死过一次的人。',
    order: 7,
  },
];
const WORKFLOW_KEY = 'novel-studio.workflow.v1';
const FORMAT_DEFAULTS_KEY = 'novel-studio.format-defaults.v1';
const TEMPLATES_KEY = 'novel-studio.workflow-templates.v1';
const IDLE_PROBE: ProbeState = { status: 'idle', message: '尚未检测', models: [] };

function loadFormatDefaults(): FormatProfiles {
  try {
    const raw = localStorage.getItem(FORMAT_DEFAULTS_KEY);
    if (!raw) return defaultFormatProfiles();
    return normalizeFormatProfiles(JSON.parse(raw));
  } catch {
    return defaultFormatProfiles();
  }
}

function loadSavedWorkflow(fallback: Workflow): Workflow {
  try {
    const raw = localStorage.getItem(WORKFLOW_KEY);
    if (!raw) return fallback;
    return parseWorkflow(JSON.parse(raw));
  } catch {
    return fallback;
  }
}

function loadWorkflowTemplates(): WorkflowTemplate[] {
  try {
    const raw = localStorage.getItem(TEMPLATES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      try {
        return [parseWorkflowTemplate(item)];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

type Mode = 'single' | 'long';

/** 页面会话级内容缓存：重跑时命中确定性节点，刷新页面即失效。 */
const STUDIO_CACHE = new MemoryContentCache({ maxEntries: 200, defaultTtlMs: 6 * 60 * 60 * 1000 });

function clock(): string {
  return new Date().toLocaleTimeString('zh-CN', { hour12: false });
}

export function App() {
  const [migration] = useState(() => migrateV1Config(configJson));
  const [workflow, setWorkflow] = useState<Workflow>(() => loadSavedWorkflow(migration.workflow));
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
  const [longLorebook, setLongLorebook] = useState<string>('');
  const [longFindings, setLongFindings] = useState<ConsistencyFinding[]>([]);
  const [longBlocking, setLongBlocking] = useState(false);
  const [longArchive, setLongArchive] = useState(0);
  const [longTotalCost, setLongTotalCost] = useState<number | null>(null);
  const [longEntities, setLongEntities] = useState<EntityRecord[]>([]);
  const [functionBindings, setFunctionBindings] = useState<CharacterFunctionBinding[]>([]);
  const [longGate, setLongGate] = useState(true);
  const [longPending, setLongPending] = useState(false);
  const [longDraft, setLongDraft] = useState<ChapterRecord | null>(null);
  const [longPendingEntities, setLongPendingEntities] = useState(0);
  const [longApproving, setLongApproving] = useState(false);
  const [longEditing, setLongEditing] = useState(false);
  const [longEditText, setLongEditText] = useState('');
  const [longSaving, setLongSaving] = useState(false);
  const [longMediaBusy, setLongMediaBusy] = useState<MediaKind | null>(null);
  const [longMediaError, setLongMediaError] = useState('');
  const [formatBusy, setFormatBusy] = useState(false);
  const [branchOpen, setBranchOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [readerOpen, setReaderOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [formatDefaults, setFormatDefaults] = useState<FormatProfiles>(() => loadFormatDefaults());
  const [templates, setTemplates] = useState<WorkflowTemplate[]>(() => loadWorkflowTemplates());
  const [canvasFitToken, setCanvasFitToken] = useState(0);
  const [canvasFitNodes, setCanvasFitNodes] = useState<string[]>([]);
  const templateSummaries: WorkflowTemplateSummary[] = templates.map(summarizeWorkflowTemplate);

  useEffect(() => {
    try {
      localStorage.setItem(TEMPLATES_KEY, JSON.stringify(templates));
    } catch {
      /* localStorage 不可用时只保留内存模板 */
    }
  }, [templates]);

  useEffect(() => {
    const ids = pendingFitRef.current;
    if (!ids) return;
    pendingFitRef.current = null;
    setCanvasFitNodes(ids);
    setCanvasFitToken((token) => token + 1);
  }, [workflow]);

  const [resource, setResource] = useState<ResourceConfig>(() => loadResource());
  const [resourceDraft, setResourceDraft] = useState<ResourceConfig>(() => loadResource());
  const [resourceOpen, setResourceOpen] = useState(false);
  const [characterOpen, setCharacterOpen] = useState(false);
  const [stateOpen, setStateOpen] = useState(false);
  const [worldbookOpen, setWorldbookOpen] = useState(false);
  const [probe, setProbe] = useState<ProbeState>(IDLE_PROBE);

  const registry = useMemo(() => createDefaultRegistry(), []);
  const repo = useMemo(() => new IndexedDbRepo(), []);
  const controllerRef = useRef<AbortController | null>(null);
  const pendingFitRef = useRef<string[] | null>(null);
  const longServiceRef = useRef<{ service: LongFormService; budget: number; signature: string } | null>(null);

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
  const displayStory = displayChapter
    ? ensureStory(displayChapter.story, displayChapter.content, displayChapter.title)
    : null;
  const displayFormats = displayChapter ? normalizeFormats(displayChapter.formats) : [];
  const displayProfiles = displayChapter ? normalizeFormatProfiles(displayChapter.formatProfiles) : null;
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
        pushLog({
          text:
            event.source === 'cache'
              ? `↺ ${event.nodeId} 命中内容缓存，跳过调用`
              : `↺ ${event.nodeId} 命中断点，跳过调用`,
          tone: 'warn',
        });
        break;
      case 'node.retry':
        pushLog({ text: `↻ ${event.nodeId} 第 ${event.attempt} 次重试（${event.reason}）`, tone: 'warn' });
        break;
      case 'node.degraded':
        setStatuses((prev) => ({ ...prev, [event.nodeId]: 'degraded' }));
        pushLog({
          text: `▲ ${event.nodeId} 降级继续（${event.error.kind}: ${event.error.message}）`,
          tone: 'warn',
        });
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
        pushLog({
          text: `■ ${event.status} · ${event.durationMs}ms`,
          tone: event.status === 'failed' ? 'err' : event.status === 'partial' ? 'warn' : 'ok',
        });
        break;
    }
  };

  useEffect(() => {
    try {
      localStorage.setItem(WORKFLOW_KEY, JSON.stringify(workflow));
    } catch {
      // 存储满/隐私模式：仅当前会话有效
    }
  }, [workflow]);

  const createHost = (streaming: boolean): HostPort => {
    let textHost: HostPort;
    if (resource.kind === 'mock') {
      textHost = new MockHost({
        latencyMs: 90,
        streaming,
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
    } else {
      textHost = new OpenAICompatHost({
        id: resource.presetId,
        baseUrl: resource.baseUrl,
        model: resource.model || 'openai',
        modelRoles: resource.modelRoles,
        provider: resource.provider || 'openai-compatible',
        temperature: resource.temperature,
        maxTokens: resource.maxTokens,
        ...(resource.apiKey ? { apiKey: resource.apiKey } : {}),
        ...(resource.chatPath ? { chatPath: resource.chatPath } : {}),
        ...(resource.modelsPath ? { modelsPath: resource.modelsPath } : {}),
        requestInput: async () => longInstruction.trim() || '继续推进本章剧情。',
        ...(resource.presetId === 'openrouter'
          ? { headers: { 'HTTP-Referer': location.origin, 'X-Title': 'Novel Studio' } }
          : {}),
      });
    }

    return new CompositeHost(textHost, new MediaHost({ providers: toMediaProviders(resource) }));
  };

  const buildEngine = (host: HostPort): Engine => {
    const functions = new CharacterFunctionRegistry();
    registerFunctionBindings(functions, functionBindings);
    return new Engine({
      registry,
      functions,
      functionAccess: buildFunctionAccess(functionBindings),
      host,
      prices: toPriceRules(resource),
      budget: { limit: resource.budgetCny > 0 ? resource.budgetCny : null, warnRatio: 0.8 },
      cache: STUDIO_CACHE,
      onEvent: handleEvent,
    });
  };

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
    const [nextChapters, nextRuns, entities, project] = await Promise.all([
      repo.listChapters(PROJECT_ID),
      repo.listRuns(PROJECT_ID),
      repo.loadEntities?.(PROJECT_ID) ?? Promise.resolve([]),
      repo.getProject(PROJECT_ID),
    ]);
    applyChapterList(nextChapters);
    setRuns(nextRuns);
    setLongEntities(entities);
    setLongArchive(entities.length);
    setFunctionBindings(project?.functionBindings ?? []);
  };

  // 闸门要跨“生成草稿 → 人工通过”两次点击，服务实例必须留着；预算或资源变了才重建。
  const ensureLongService = (): LongFormService => {
    const signature = resourceSignature(resource);
    const current = longServiceRef.current;
    if (current && current.budget === longBudget && current.signature === signature) return current.service;

    const host = createHost(false);
    const service = new LongFormService(repo, buildEngine(host), {
      workflow: longStory,
      projectId: PROJECT_ID,
      projectTitle: '无限死亡系统',
      worldbook: WORLDBOOK,
      lorebook: LOREBOOK,
      budgetTokens: longBudget,
      formatProfiles: formatDefaults,
      extractEntities: resource.extractEntities,
      checkConsistency: resource.checkConsistency,
      autoStateEvents: true,
    });
    longServiceRef.current = { service, budget: longBudget, signature };
    return service;
  };

  const loadStateChapters = async (): Promise<{
    chapters: Array<{ index: number; title: string; events: StateEvent[] }>;
    entries: MemoryEntry[];
    threads: MemoryThread[];
  }> => {
    const service = ensureLongService();
    await service.init();
    const [records] = await Promise.all([repo.listChapters(PROJECT_ID)]);
    const snapshot = service.memorySnapshot();
    return {
      chapters: records.map((chapter) => ({
        index: chapter.index,
        title: chapter.title,
        events: chapter.stateEvents ?? [],
      })),
      entries: snapshot.entries,
      threads: snapshot.threads,
    };
  };

  const extractStateChapter = async (index: number): Promise<{ added: number; total: number }> => {
    const service = ensureLongService();
    const result = await service.extractChapterStateEvents(index);
    const chapter = (await repo.listChapters(PROJECT_ID)).find((item) => item.index === index);
    return { added: result?.added ?? 0, total: chapter?.stateEvents?.length ?? 0 };
  };

  const addStateEvent = async (
    index: number,
    input: Parameters<LongFormService['addStateEvent']>[1],
  ): Promise<void> => {
    const service = ensureLongService();
    await service.addStateEvent(index, input);
  };

  const removeStateEvent = async (index: number, id: string): Promise<void> => {
    const service = ensureLongService();
    await service.removeStateEvent(index, id);
  };

  /** 导入卡内世界书：按 id/内容去重合并，返回一句给面板看的摘要 */
  const mergeCardLorebook = async (incoming: LoreEntry[]): Promise<string> => {
    const service = ensureLongService();
    const current = await service.lorebookEntries;
    const seen = new Set(current.map((entry) => `${entry.id}|${entry.content.trim().slice(0, 40)}`));
    const added = incoming.filter((entry) => {
      const key = `${entry.id}|${entry.content.trim().slice(0, 40)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (added.length === 0) return `卡内世界书 ${incoming.length} 条，均已存在`;
    await service.setLorebook([...current, ...added]);
    return `卡内世界书 +${added.length} 条（共 ${current.length + added.length} 条）`;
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
    setLongLorebook(result.lorebook?.summary ?? '');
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
    if (result.lorebook) {
      pushLog({
        text: `${result.lorebook.summary}${result.lorebook.names.length > 0 ? `：${result.lorebook.names.join(' / ')}` : ''}`,
        tone: 'plain',
      });
    }
    if (result.stateEvents) {
      pushLog({
        text: `状态事件 +${result.stateEvents.added}${result.stateEvents.summary ? `：${result.stateEvents.summary}` : ''}`,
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
    pushLog({ text: `资源：${resource.name} · ${resource.model || '未选模型'}`, tone: 'plain' });

    const host = createHost(true);
    const engine = buildEngine(host);

    const service = new ChapterService(repo, engine);
    try {
      const result = await service.runChapter({
        workflow,
        projectId: PROJECT_ID,
        projectTitle: migration.workflow.name,
        chapterIndex: chapters.length + 1,
        formatProfiles: formatDefaults,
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
    pushLog({ text: `资源：${resource.name} · ${resource.model || '未选模型'}`, tone: 'plain' });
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

  const generateLongMedia = async (kind: MediaKind): Promise<void> => {
    if (!displayChapter || longMediaBusy) return;
    const settings = resource[kind];
    if (!settings.enabled) {
      setLongMediaError(`${kind === 'image' ? '图像' : kind === 'audio' ? '音频' : '视频'}能力未启用，请在资源面板打开`);
      return;
    }
    const chapter = displayChapter;
    setLongMediaBusy(kind);
    setLongMediaError('');
    try {
      const host = createHost(false);
      if (typeof host.generateMedia !== 'function') throw new Error('当前宿主没有多模态能力');
      const excerpt = chapter.content.replace(/\s+/g, ' ').slice(0, 560);
      const base = `暗黑奇幻小说《无限死亡系统》第 ${chapter.index} 章「${chapter.title}」`;
      const request: GenerateMediaRequest = {
        kind,
        prompt:
          kind === 'audio'
            ? chapter.content.slice(0, 5000)
            : kind === 'video'
              ? `${base}的电影感短视频。镜头：${excerpt}。冷雨、墓碑、蓝灰月光，缓慢推镜，写实二次元厚涂。`
              : `${base}的章节插画。${excerpt}。电影感构图，冷雨、墓碑、蓝灰月光，写实二次元厚涂，画面不要文字。`,
        onProgress: (message) => pushLog({ text: message, tone: 'plain' }),
      };
      if (kind === 'image') request.size = settings.size;
      if (kind === 'audio') {
        request.voiceId = settings.voiceId;
        request.format = settings.format;
      }
      if (kind === 'video') {
        request.duration = settings.duration;
        request.ratio = settings.ratio;
        request.resolution = settings.resolution;
      }

      pushLog({ text: `开始生成${kind === 'image' ? '章节插画' : kind === 'audio' ? '章节配音' : '章节视频'}…`, tone: 'plain' });
      const result = await host.generateMedia(request);
      const role = kind === 'image' ? 'illustration' : kind === 'audio' ? 'voiceover' : 'clip';
      const asset: MediaAsset = { ...result.asset, role };
      await ensureLongService().attachMedia(chapter.index, asset);
      await refreshProject();
      pushLog({
        text: `媒体已挂到第 ${chapter.index} 章：${settings.name} · ${result.asset.model}${settings.perCall > 0 ? ` · 约 ¥${settings.perCall.toFixed(2)}` : ''}`,
        tone: 'ok',
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setLongMediaError(message);
      pushLog({ text: `媒体生成失败：${message}`, tone: 'err' });
    } finally {
      setLongMediaBusy(null);
    }
  };

  const removeLongMedia = async (mediaId: string): Promise<void> => {
    if (!displayChapter) return;
    try {
      await ensureLongService().removeMedia(displayChapter.index, mediaId);
      await refreshProject();
      pushLog({ text: `已删除媒体附件 ${mediaId}`, tone: 'warn' });
    } catch (e) {
      pushLog({ text: `删除媒体失败：${e instanceof Error ? e.message : String(e)}`, tone: 'err' });
    }
  };

  const toggleChapterFormat = async (format: ChapterFormat): Promise<void> => {
    if (!displayChapter || formatBusy) return;
    const current = normalizeFormats(displayChapter.formats);
    const next = current.includes(format)
      ? current.filter((item) => item !== format)
      : [...current, format];
    setFormatBusy(true);
    try {
      const saved = await ensureLongService().setFormats(displayChapter.index, next);
      await refreshProject();
      pushLog({
        text: `第 ${saved.index} 章形态：${normalizeFormats(saved.formats).join(' / ')}`,
        tone: 'ok',
      });
    } catch (e) {
      pushLog({ text: `形态保存失败：${e instanceof Error ? e.message : String(e)}`, tone: 'err' });
    } finally {
      setFormatBusy(false);
    }
  };

  const saveChapterStory = async (story: StoryGraph, options: SaveStoryOptions = {}): Promise<void> => {
    if (!displayChapter) return;
    const saved = await ensureLongService().saveStory(displayChapter.index, story, options);
    await refreshProject();
    pushLog({
      text: `第 ${saved.index} 章故事图已保存：${story.scenes.length} 场景 / ${story.edges.length} 条边 · 历史 ${
        saved.storyRevisions?.length ?? 0
      } 版`,
      tone: 'ok',
    });
  };

  const restoreChapterStory = async (revisionId: string): Promise<void> => {
    if (!displayChapter) return;
    if (!window.confirm('回滚到这个故事版本？当前故事图会先存入历史，回滚本身可撤销。')) return;
    const saved = await ensureLongService().restoreStoryRevision(displayChapter.index, revisionId);
    await refreshProject();
    pushLog({
      text: `第 ${saved.index} 章已回滚：${saved.story?.scenes.length ?? 0} 场景 / 历史 ${
        saved.storyRevisions?.length ?? 0
      } 版`,
      tone: 'warn',
    });
  };

  const saveFunctionBinding = async (
    binding: CharacterFunctionBinding,
  ): Promise<CharacterFunctionBinding> => {
    const saved = await ensureLongService().saveFunctionBinding(binding);
    setFunctionBindings((prev) => [
      saved,
      ...prev.filter(
        (item) => !(item.profileId === saved.profileId && item.functionId === saved.functionId),
      ),
    ]);
    // 运行中的服务持有旧 registry，下次取服务时重建
    longServiceRef.current = null;
    pushLog({ text: `函数桥已保存：${saved.profileId} / ${saved.functionId}`, tone: 'ok' });
    return saved;
  };

  const deleteFunctionBinding = async (profileId: string, functionId: string): Promise<boolean> => {
    const removed = await ensureLongService().deleteFunctionBinding(profileId, functionId);
    if (removed) {
      setFunctionBindings((prev) =>
        prev.filter((item) => !(item.profileId === profileId && item.functionId === functionId)),
      );
      longServiceRef.current = null;
    }
    return removed;
  };

  const saveChapterProfiles = async (profiles: FormatProfiles): Promise<void> => {
    if (!displayChapter) throw new Error('当前没有可保存的章节');
    const saved = await ensureLongService().saveFormatProfiles(displayChapter.index, profiles);
    await refreshProject();
    pushLog({
      text: `第 ${saved.index} 章形态参数已保存：${Object.keys(profiles).length} 套规格`,
      tone: 'ok',
    });
  };

  const applyFormatProfilesToAll = async (profiles: FormatProfiles): Promise<number> => {
    const normalized = normalizeFormatProfiles(profiles);
    const count = await ensureLongService().applyFormatProfilesToAll(normalized);
    ensureLongService().setDefaultFormatProfiles(normalized);
    localStorage.setItem(FORMAT_DEFAULTS_KEY, JSON.stringify(normalized));
    setFormatDefaults(normalized);
    await refreshProject();
    pushLog({
      text: `项目形态默认已更新：覆盖 ${count} 章，之后新章节沿用这套规格`,
      tone: 'ok',
    });
    return count;
  };

  const openResource = (): void => {
    setResourceDraft(resource);
    setProbe(IDLE_PROBE);
    setResourceOpen(true);
  };

  const patchResourceDraft = (patch: Partial<ResourceConfig>): void => {
    setResourceDraft((prev) => ({ ...prev, ...patch }));
    setProbe(IDLE_PROBE);
  };

  const choosePreset = (id: PresetId): void => {
    setResourceDraft((prev) => ({
      ...presetById(id).config,
      image: prev.image,
      audio: prev.audio,
      video: prev.video,
    }));
    setProbe(IDLE_PROBE);
  };

  const probeResource = async (): Promise<void> => {
    if (probe.status === 'testing') return;
    const draft = resourceDraft;
    if (draft.kind === 'mock') {
      setProbe({ status: 'ok', message: 'Mock 宿主可用（本地确定性应答）', models: [{ id: 'mock-1' }] });
      return;
    }
    if (!draft.baseUrl.trim() || !draft.model.trim()) {
      setProbe({ status: 'fail', message: '先填写 API 根地址与模型', models: [] });
      return;
    }

    setProbe({ status: 'testing', message: '正在检测…', models: [] });
    const started = Date.now();
    try {
      const host = new OpenAICompatHost({
        baseUrl: draft.baseUrl,
        model: draft.model,
        provider: draft.provider || 'openai-compatible',
        ...(draft.apiKey ? { apiKey: draft.apiKey } : {}),
        ...(draft.chatPath ? { chatPath: draft.chatPath } : {}),
        ...(draft.modelsPath ? { modelsPath: draft.modelsPath } : {}),
      });
      const models = await host.listModels();
      const latency = Date.now() - started;
      setProbe({
        status: 'ok',
        message:
          models.length > 0
            ? `已连接 · ${models.length} 个模型 · ${latency}ms`
            : `端点可达 · ${latency}ms（未返回模型列表）`,
        models,
        latencyMs: latency,
      });
    } catch (e) {
      const latency = Date.now() - started;
      setProbe({
        status: 'fail',
        message: `${e instanceof Error ? e.message : String(e)} · ${latency}ms`,
        models: [],
        latencyMs: latency,
      });
    }
  };

  const applyResource = (): void => {
    const next = sanitizeResource(resourceDraft);
    saveResource(next);
    setResource(next);
    setResourceOpen(false);
    longServiceRef.current = null;
    pushLog({
      text: `资源已切换：${next.name} · ${next.model || '未选模型'}${longPending ? '（待审草稿仍保留）' : ''}`,
      tone: 'ok',
    });
  };

  const applyParams = (nodeId: string, params: Record<string, unknown>): void => {
    setWorkflow((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => (n.id === nodeId ? { ...n, params } : n)),
    }));
    pushLog({ text: `参数已更新：${nodeId}（下一次运行生效）`, tone: 'plain' });
  };

  const addNode = (type: string): string | undefined => {
    const spec = registry.spec(type);
    if (!spec) {
      pushLog({ text: `未知节点类型：${type}`, tone: 'err' });
      return undefined;
    }
    let seq = workflow.nodes.length + 1;
    let id = `${type.replace(/[^a-zA-Z0-9]+/g, '_')}_${seq}`;
    while (workflow.nodes.some((node) => node.id === id)) {
      seq += 1;
      id = `${type.replace(/[^a-zA-Z0-9]+/g, '_')}_${seq}`;
    }
    const params: Record<string, unknown> = {};
    for (const param of spec.params) {
      if (param.default !== undefined) params[param.id] = param.default;
    }
    const layout = layeredLayout(workflow);
    const maxY = Math.max(0, ...Object.values(layout).map((point) => point.y));
    setWorkflow((prev) => ({
      ...prev,
      nodes: [
        ...prev.nodes,
        {
          id,
          type,
          params,
          layout: 'manual',
          position: { x: 0, y: maxY + 150 },
        },
      ],
    }));
    setSelectedId(id);
    pushLog({ text: `已插入节点：${spec.name}（${id}），请连线并补参数`, tone: 'ok' });
    return id;
  };

  const insertFragment = (
    fragment: Pick<RepairWorkflowFragment, 'name' | 'entry' | 'nodes' | 'connections'>,
  ): void => {
    setWorkflow((prev) => {
      const layout = layeredLayout(prev);
      const maxY = Math.max(0, ...Object.values(layout).map((point) => point.y));
      const used = new Set(prev.nodes.map((node) => node.id));
      const idMap = new Map<string, string>();
      let salt = 0;
      for (const node of fragment.nodes) {
        let candidate = node.id;
        while (used.has(candidate)) {
          salt += 1;
          candidate = `${node.id}_${salt}`;
        }
        used.add(candidate);
        idMap.set(node.id, candidate);
      }
      const levels = new Map<string, number>([[fragment.entry, 0]]);
      for (let pass = 0; pass < fragment.nodes.length; pass += 1) {
        for (const connection of fragment.connections) {
          const [fromNode = ''] = connection.from.split(':');
          const [toNode = ''] = connection.to.split(':');
          const fromLevel = levels.get(fromNode);
          if (fromLevel === undefined) continue;
          const next = fromLevel + 1;
          if (!levels.has(toNode) || (levels.get(toNode) ?? 0) < next) levels.set(toNode, next);
        }
      }
      const rows = new Map<number, number>();
      const nodes = fragment.nodes.map((node) => {
        const level = levels.get(node.id) ?? 0;
        const row = rows.get(level) ?? 0;
        rows.set(level, row + 1);
        return {
          ...node,
          id: idMap.get(node.id)!,
          layout: 'manual' as const,
          position: { x: 40 + level * 280, y: maxY + 160 + row * 150 },
        };
      });
      const connections = fragment.connections.map((connection) => {
        const [fromNode = '', fromPort = ''] = connection.from.split(':');
        const [toNode = '', toPort = ''] = connection.to.split(':');
        return {
          from: `${idMap.get(fromNode) ?? fromNode}:${fromPort}`,
          to: `${idMap.get(toNode) ?? toNode}:${toPort}`,
        };
      });
      pendingFitRef.current = nodes.map((node) => node.id);
      return {
        ...prev,
        nodes: [...prev.nodes, ...nodes],
        connections: [...prev.connections, ...connections],
      };
    });
    pushLog({
      text: `已插入「${fragment.name}」：${fragment.nodes.length} 个节点 / ${fragment.connections.length} 条连线；请检查提示词与媒体供应商`,
      tone: 'ok',
    });
  };

  const insertRepairWorkflow = (fragment: RepairWorkflowFragment): void => insertFragment(fragment);
  const insertCharacterWorkflow = (fragment: CharacterWorkflowFragment): void => insertFragment(fragment);

  const saveWorkflowTemplate = (name: string): void => {
    try {
      const template = createWorkflowTemplate(workflow, { name });
      setTemplates((prev) => [template, ...prev].slice(0, 16));
      pushLog({
        text: `已保存模板「${template.name}」：${template.nodes.length} 个节点 / ${template.connections.length} 条连线`,
        tone: 'ok',
      });
    } catch (error) {
      pushLog({
        text: `模板保存失败：${error instanceof Error ? error.message : String(error)}`,
        tone: 'err',
      });
    }
  };

  const applyWorkflowTemplate = (templateId: string): void => {
    const template = templates.find((item) => item.id === templateId);
    if (!template) {
      pushLog({ text: '模板不存在或已删除', tone: 'warn' });
      return;
    }
    insertFragment({
      name: template.name,
      entry: template.entries[0]!,
      nodes: template.nodes,
      connections: template.connections,
    });
  };

  const deleteWorkflowTemplate = (templateId: string): void => {
    const target = templates.find((item) => item.id === templateId);
    if (!target) return;
    if (!window.confirm(`删除模板「${target.name}」？画布上已插入的节点不受影响。`)) return;
    setTemplates((prev) => prev.filter((item) => item.id !== templateId));
    pushLog({ text: `已删除模板「${target.name}」`, tone: 'plain' });
  };

  const exportWorkflowTemplatePack = (): void => {
    if (templates.length === 0) {
      pushLog({ text: '模板库为空，先保存一个模板再导出', tone: 'warn' });
      return;
    }
    try {
      const pack = createWorkflowTemplatePack(templates, {
        name: `${PROJECT_ID} 工作流模板包`,
        description: `包含 ${templates.length} 个模板：并行、串行、补齐与角色函数片段`,
      });
      const payload = serializeWorkflowTemplatePack(pack);
      const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
      const anchor = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      anchor.href = url;
      anchor.download = `workflow-templates-${stamp}.json`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      pushLog({
        text: `已导出模板包：${pack.templates.length} 个模板 · ${new Blob([payload]).size} 字节`,
        tone: 'ok',
      });
    } catch (error) {
      pushLog({ text: `导出模板包失败：${error instanceof Error ? error.message : String(error)}`, tone: 'err' });
    }
  };

  const importWorkflowTemplatePack = async (file: File): Promise<void> => {
    try {
      const text = await file.text();
      const pack = parseWorkflowTemplatePack(text);
      const result = mergeWorkflowTemplatePack(templates, pack.templates);
      setTemplates(result.templates);
      pushLog({
        text: `已导入「${pack.name}」：新增 ${result.imported} 个 · 改名 ${result.renamed} 个 · 跳过 ${result.skipped} 个`,
        tone: result.skipped > 0 ? 'warn' : 'ok',
      });
    } catch (error) {
      pushLog({ text: `导入模板包失败：${error instanceof Error ? error.message : String(error)}`, tone: 'err' });
    }
  };

  const moveNode = (nodeId: string, position: { x: number; y: number }): void => {
    setWorkflow((prev) => ({
      ...prev,
      nodes: prev.nodes.map((node) =>
        node.id === nodeId ? { ...node, layout: 'manual', position: { x: position.x, y: position.y } } : node,
      ),
    }));
  };

  const connectNodes = (from: string, to: string): void => {
    if (!from.includes(':') || !to.includes(':')) return;
    setWorkflow((prev) => ({
      ...prev,
      connections: [...prev.connections.filter((c) => c.to !== to && !(c.from === from && c.to === to)), { from, to }],
    }));
    pushLog({ text: `已连线：${from} → ${to}`, tone: 'plain' });
  };

  const deleteConnection = (from: string, to: string): void => {
    setWorkflow((prev) => ({
      ...prev,
      connections: prev.connections.filter((c) => !(c.from === from && c.to === to)),
    }));
  };

  const deleteNode = (nodeId: string): void => {
    setWorkflow((prev) => ({
      ...prev,
      nodes: prev.nodes.filter((node) => node.id !== nodeId),
      connections: prev.connections.filter((c) => !c.from.startsWith(`${nodeId}:`) && !c.to.startsWith(`${nodeId}:`)),
    }));
    setSelectedId((current) => (current === nodeId ? null : current));
    pushLog({ text: `已删除节点：${nodeId}`, tone: 'warn' });
  };

  const resetWorkflow = (): void => {
    setWorkflow(migration.workflow);
    setSelectedId(migration.workflow.nodes[0]?.id ?? null);
    try {
      localStorage.removeItem(WORKFLOW_KEY);
    } catch {
      // ignore
    }
    pushLog({ text: '画布已重置为 v1 迁移图', tone: 'warn' });
  };

  return (
    <div className="nc-studio">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">N</span>
          <span>
            Novel <b>Studio</b>
          </span>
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
        <button
          className={`resource-chip ${resource.kind}`}
          onClick={openResource}
          title={`${resource.name} · ${resource.model || '未选模型'}（点击配置多模态资源）`}
        >
          <span className="resource-dot" />
          {resource.name}
        </button>
        <button
          className="character-chip"
          onClick={() => setCharacterOpen(true)}
          title="角色卡设计纪要与工作流对接"
        >
          角色卡
        </button>
        <button
          className="character-chip"
          onClick={() => setStateOpen(true)}
          title="章节日志：状态事件按章查看、重抽、补录、删除"
        >
          状态日志
        </button>
        <button
          className="character-chip"
          onClick={() => setWorldbookOpen(true)}
          title="项目世界书：与酒馆 World Info 双向导入导出"
        >
          世界书
        </button>
        <div className="meta">
          {mode === 'single'
            ? `可编辑工作流 · ${workflow.nodes.length} 节点 / ${workflow.connections.length} 连线`
            : `长篇上下文链路 · 预算 ${longBudget} tokens · 档案 ${longArchive} 个实体`}
        </div>
        <span className={`badge ${migration.errors.length > 0 ? 'warn' : 'ok'}`}>
          {migration.errors.length > 0 ? `${migration.errors.length} 个问题` : '迁移校验通过'}
        </span>
        {migration.warnings.length > 0 && (
          <span className="badge subtle" title={migration.warnings.slice(0, 3).join(' / ')}>
            语义告警 {migration.warnings.length}
          </span>
        )}
        <div className="spacer" />
        <span className="meta">预算</span>
        <span className="budget">¥{resource.budgetCny.toFixed(2)}</span>
        <span className="meta">本次</span>
        <span className="budget">
          {summary === null ? '—' : runCost === null ? '待定价' : `¥${runCost.toFixed(4)}`}
        </span>
      </header>

      <aside className="rail">
        <h3>项目</h3>
        <div className="project-card">
          <div className="project-kicker">当前项目</div>
          <div className="title">无限死亡系统</div>
          <div className="sub">互动小说 · v1 配置迁移版</div>
          <div className="project-stats">
            <span><b>{chapters.length}</b> 章</span>
            <span><b>{runs.length}</b> 次运行</span>
          </div>
        </div>

        <div className="rail-head">
          <h3>章节</h3>
          <button className="ghost rail-reader" disabled={chapters.length === 0} onClick={() => setReaderOpen(true)}>
            连续阅读
          </button>
        </div>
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
            specs={registry.specs()}
            specFor={(node) => registry.specFor(node)}
            onSelect={setSelectedId}
            onAddNode={addNode}
            onMoveNode={moveNode}
            onConnect={connectNodes}
            onDeleteConnection={deleteConnection}
            onDeleteNode={deleteNode}
            onResetWorkflow={resetWorkflow}
            fitToken={canvasFitToken}
            fitNodeIds={canvasFitNodes}
            templates={templateSummaries}
            onSaveTemplate={saveWorkflowTemplate}
            onApplyTemplate={applyWorkflowTemplate}
            onDeleteTemplate={deleteWorkflowTemplate}
            onExportTemplatePack={exportWorkflowTemplatePack}
            onImportTemplatePack={importWorkflowTemplatePack}
          />
        </Suspense>
      ) : (
        <LongFormPanel
          instruction={longInstruction}
          onInstruction={setLongInstruction}
          budget={longBudget}
          onBudget={setLongBudget}
          worldbook={WORLDBOOK}
          lorebook={longLorebook}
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
            <span className="k">资源</span>
            <span className="v">{resource.name} · {endpointLabel(resource)}</span>
            <span className="k">模型</span>
            <span className="v">{resource.model || '未选'}</span>
            <span className="k">多模态</span>
            <span className="v">{mediaSummary(resource)}</span>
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
          {displayChapter && displayStory && (
            <ChapterFormsPanel
              formats={displayFormats}
              story={displayStory}
              profiles={displayProfiles}
              busy={formatBusy}
              onToggle={(format) => void toggleChapterFormat(format)}
              onEditStory={() => setBranchOpen(true)}
              onSettings={() => setSettingsOpen(true)}
              onPreview={() => setPreviewOpen(true)}
            />
          )}
          <div className="panel-head">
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
          {displayChapter && !longEditing && (
            <div className="media-panel">
              <div className="panel-head">
                <h3 style={{ margin: 0 }}>章节媒体</h3>
                <span className="media-count">{displayChapter.media?.length ?? 0} 个附件</span>
              </div>
              <div className="media-actions">
                {(['image', 'audio', 'video'] as const).map((kind) => (
                  <button
                    key={kind}
                    className={resource[kind].enabled ? 'media-action' : 'media-action off'}
                    disabled={!resource[kind].enabled || longMediaBusy !== null}
                    title={resource[kind].enabled ? resource[kind].name : '未启用：去资源面板打开'}
                    onClick={() => void generateLongMedia(kind)}
                  >
                    <span>{kind === 'image' ? '配图' : kind === 'audio' ? '配音' : '视频'}</span>
                    <small>{longMediaBusy === kind ? '生成中…' : resource[kind].enabled ? resource[kind].model : '未启用'}</small>
                  </button>
                ))}
              </div>
              {longMediaError && <div className="media-error">{longMediaError}</div>}
              {(displayChapter.media?.length ?? 0) === 0 ? (
                <div className="media-empty">还没有媒体。配图/配音/视频会挂到本章，随章节一起保存。</div>
              ) : (
                <div className="media-list">
                  {displayChapter.media?.map((asset) => (
                    <figure className="media-item" key={asset.id}>
                      {asset.kind === 'image' ? (
                        <img src={asset.url} alt={asset.prompt ?? '章节插图'} loading="lazy" />
                      ) : asset.kind === 'audio' ? (
                        <audio controls preload="metadata" src={asset.url} />
                      ) : (
                        <video controls preload="metadata" src={asset.url} />
                      )}
                      <figcaption>
                        <span>{asset.kind === 'image' ? '插画' : asset.kind === 'audio' ? '配音' : '视频'}</span>
                        <small>
                          {asset.provider} · {asset.model}
                        </small>
                      </figcaption>
                      <button className="media-remove" title="删除附件" onClick={() => void removeLongMedia(asset.id)}>
                        ×
                      </button>
                    </figure>
                  ))}
                </div>
              )}
            </div>
          )}
        </aside>
      )}

      {readerOpen && chapters.length > 0 && (
        <LongReader
          chapters={chapters}
          bookTitle="无限死亡系统"
          onClose={() => setReaderOpen(false)}
        />
      )}

      {branchOpen && displayChapter && displayStory && (
        <BranchEditor
          chapterTitle={displayChapter.title}
          chapterIndex={displayChapter.index}
          story={displayStory}
          onSave={(story) => saveChapterStory(story, { reason: 'branch', summary: '分支编辑器保存' })}
          onClose={() => setBranchOpen(false)}
        />
      )}

      {previewOpen && displayChapter && displayStory && displayProfiles && (
        <ChapterPreview
          chapterTitle={displayChapter.title}
          chapterIndex={displayChapter.index}
          chapterMedia={displayChapter.media}
          formats={displayFormats}
          profiles={displayProfiles}
          story={displayStory}
          storyRevisions={displayChapter.storyRevisions ?? []}
          onInsertWorkflow={insertRepairWorkflow}
          onMergeStory={saveChapterStory}
          onRestoreStory={restoreChapterStory}
          onClose={() => setPreviewOpen(false)}
        />
      )}

      {settingsOpen && displayChapter && displayFormats && displayProfiles && displayStory && (
        <FormatSettingsDialog
          profiles={displayProfiles}
          activeFormats={displayFormats}
          story={displayStory}
          media={displayChapter.media}
          onSave={saveChapterProfiles}
          onApplyAll={applyFormatProfilesToAll}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {characterOpen && (
        <CharacterPanel
          onClose={() => setCharacterOpen(false)}
          loadCards={() => ensureLongService().listCharacterCards()}
          saveCard={(note, cardId) =>
            ensureLongService().saveCharacterCard(note, cardId ? { cardId } : {})
          }
          deleteCard={(id) => ensureLongService().deleteCharacterCard(id)}
          bindings={functionBindings}
          onSaveBinding={saveFunctionBinding}
          onDeleteBinding={deleteFunctionBinding}
          onInsertFunctionWorkflow={insertCharacterWorkflow}
          loadLorebook={async () => ensureLongService().lorebookEntries}
          onImportLorebook={mergeCardLorebook}
        />
      )}

      {stateOpen && (
        <StateEventsPanel
          onClose={() => setStateOpen(false)}
          load={loadStateChapters}
          extract={extractStateChapter}
          add={addStateEvent}
          remove={removeStateEvent}
        />
      )}

      {worldbookOpen && (
        <WorldbookPanel
          onClose={() => setWorldbookOpen(false)}
          load={async () => ensureLongService().lorebookEntries}
          save={(entries) => ensureLongService().setLorebook(entries)}
          probeLore={async (input) =>
            ensureLongService().probeLore(input.text, {
              mode: input.mode,
              ...(input.character ? { character: input.character } : {}),
              budgetTokens: input.budgetTokens,
              keywordFallback: input.keywordFallback,
            })
          }
          loadSettings={async () => {
            const service = ensureLongService();
            await service.init();
            return service.lorebookSettings;
          }}
          saveSettings={(patch) => ensureLongService().setLorebookSettings(patch)}
        />
      )}

      <ResourcePanel
        open={resourceOpen}
        draft={resourceDraft}
        probe={probe}
        running={running}
        onChange={patchResourceDraft}
        onPreset={choosePreset}
        onProbe={() => void probeResource()}
        onApply={applyResource}
        onClose={() => setResourceOpen(false)}
      />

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
