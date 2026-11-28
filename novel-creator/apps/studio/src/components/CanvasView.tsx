import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from '@xyflow/react';

import type { NodeInstance, NodeSpec, Port, Workflow, WorkflowTemplateSummary } from '@engine/core';
import { layeredLayout } from '../layout';

export type NodeStatus = 'idle' | 'running' | 'done' | 'degraded' | 'failed' | 'reused';

interface NodeData extends Record<string, unknown> {
  label: string;
  type: string;
  category: string;
  status: NodeStatus;
  cost: number | null;
  inputs: Port[];
  outputs: Port[];
}

type StudioNode = Node<NodeData, 'studio'>;

function statusText(status: NodeStatus): string {
  switch (status) {
    case 'running':
      return '运行中';
    case 'done':
      return '完成';
    case 'degraded':
      return '降级';
    case 'failed':
      return '失败';
    case 'reused':
      return '复用';
    default:
      return '待运行';
  }
}

function handleTop(index: number, count: number): string {
  return `${Math.round(((index + 1) / (count + 1)) * 100)}%`;
}

function StudioNodeView({ data, selected }: NodeProps) {
  const d = data as NodeData;
  return (
    <div className={`node ${d.status}${selected ? ' selected' : ''}`} data-category={d.category}>
      {d.inputs.map((port, index) => (
        <Handle
          key={port.id}
          id={port.id}
          type="target"
          position={Position.Left}
          title={`${port.name} · ${port.type}`}
          style={{ top: handleTop(index, d.inputs.length) }}
        />
      ))}
      <div className="node-head">
        <div className="type">{d.type}</div>
        <span className={`dot ${d.status}`} />
      </div>
      <div className="name">{d.label}</div>
      <div className="node-ports">
        {d.inputs.length > 0 && <span>← {d.inputs.map((p) => p.name).slice(0, 3).join(' / ')}</span>}
        {d.outputs.length > 0 && <span>→ {d.outputs.map((p) => p.name).slice(0, 3).join(' / ')}</span>}
      </div>
      <div className="foot">
        <span>{statusText(d.status)}</span>
        <span style={{ flex: 1 }} />
        {d.cost !== null && <span style={{ color: 'var(--cost)' }}>¥{d.cost.toFixed(4)}</span>}
      </div>
      {d.outputs.map((port, index) => (
        <Handle
          key={port.id}
          id={port.id}
          type="source"
          position={Position.Right}
          title={`${port.name} · ${port.type}`}
          style={{ top: handleTop(index, d.outputs.length) }}
        />
      ))}
    </div>
  );
}

const nodeTypes = { studio: StudioNodeView };

const CATEGORY_LABELS: Record<string, string> = {
  llm: '文本模型',
  image: '图像生成',
  audio: '音频生成',
  video: '视频生成',
  io: '输入 / 输出',
  utility: '工具',
  control: '控制',
};

const CATEGORY_RANK: Record<string, number> = {
  io: 0,
  image: 1,
  audio: 2,
  video: 3,
  llm: 4,
  utility: 5,
  control: 6,
};

interface Props {
  workflow: Workflow;
  statuses: Record<string, NodeStatus>;
  costs: Record<string, number | null>;
  selectedId: string | null;
  specs: NodeSpec[];
  specFor: (node: NodeInstance) => NodeSpec | undefined;
  onSelect: (id: string) => void;
  onAddNode: (type: string) => string | undefined;
  onMoveNode: (id: string, position: { x: number; y: number }) => void;
  onConnect: (from: string, to: string) => void;
  onDeleteConnection: (from: string, to: string) => void;
  onDeleteNode: (id: string) => void;
  onResetWorkflow: () => void;
  /** 变化时自动全览画布（例如插入补齐工作流后） */
  fitToken?: number;
  /** 与 fitToken 配合：只把新插入片段纳入视野，避免缩到整张图 */
  fitNodeIds?: string[];
  templates: WorkflowTemplateSummary[];
  onSaveTemplate: (name: string) => void;
  onApplyTemplate: (templateId: string) => void;
  onDeleteTemplate: (templateId: string) => void;
  onExportTemplatePack: () => void;
  onImportTemplatePack: (file: File) => void;
}

export function CanvasView({
  workflow,
  statuses,
  costs,
  selectedId,
  specs,
  specFor,
  onSelect,
  onAddNode,
  onMoveNode,
  onConnect,
  onDeleteConnection,
  onDeleteNode,
  onResetWorkflow,
  fitToken,
  fitNodeIds,
  templates,
  onSaveTemplate,
  onApplyTemplate,
  onDeleteTemplate,
  onExportTemplatePack,
  onImportTemplatePack,
}: Props) {
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryTab, setLibraryTab] = useState<'nodes' | 'templates'>('nodes');
  const [templateName, setTemplateName] = useState('');
  const [query, setQuery] = useState('');
  const flowRef = useRef<ReactFlowInstance<StudioNode, Edge> | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const positions = useMemo(() => layeredLayout(workflow), [workflow]);
  const dense = workflow.nodes.length > 12;

  useEffect(() => {
    if (!fitToken || !fitNodeIds || fitNodeIds.length === 0) return;
    const timer = setTimeout(() => {
      flowRef.current?.fitView({
        nodes: fitNodeIds.map((nodeId) => ({ id: nodeId })),
        padding: 0.16,
        duration: 500,
        maxZoom: 0.85,
      });
    }, 280);
    return () => clearTimeout(timer);
  }, [fitToken, fitNodeIds]);

  const filteredSpecs = useMemo(() => {
    const value = query.trim().toLowerCase();
    if (!value) return specs;
    return specs.filter(
      (spec) => spec.name.toLowerCase().includes(value) || spec.type.toLowerCase().includes(value) || spec.description.toLowerCase().includes(value),
    );
  }, [specs, query]);

  const groups = useMemo(() => {
    const map = new Map<string, NodeSpec[]>();
    for (const spec of filteredSpecs) {
      const list = map.get(spec.category) ?? [];
      list.push(spec);
      map.set(spec.category, list);
    }
    return [...map.entries()].sort(
      ([a], [b]) => (CATEGORY_RANK[a] ?? 99) - (CATEGORY_RANK[b] ?? 99) || a.localeCompare(b),
    );
  }, [filteredSpecs]);

  const nodes = useMemo<StudioNode[]>(
    () =>
      workflow.nodes.map((node) => {
        const spec = specFor(node);
        return {
          id: node.id,
          type: 'studio',
          position: positions[node.id] ?? { x: 0, y: 0 },
          selected: node.id === selectedId,
          data: {
            label: node.params['__label'] ? String(node.params['__label']) : (spec?.name ?? node.id),
            type: node.type,
            category: spec?.category ?? 'utility',
            status: statuses[node.id] ?? 'idle',
            cost: costs[node.id] ?? null,
            inputs: spec?.inputs ?? [],
            outputs: spec?.outputs ?? [],
          },
        };
      }),
    [workflow, positions, statuses, costs, selectedId, specFor],
  );

  const edges = useMemo<Edge[]>(
    () =>
      workflow.connections.map((c) => {
        const [fromNode = '', fromPort = ''] = c.from.split(':');
        const [toNode = '', toPort = ''] = c.to.split(':');
        return {
          id: `${c.from}->${c.to}`,
          source: fromNode,
          sourceHandle: fromPort,
          target: toNode,
          targetHandle: toPort,
          animated: statuses[fromNode] === 'running',
          type: 'smoothstep',
          style: { stroke: '#3f5370', strokeWidth: 1.6 },
          markerEnd: { type: MarkerType.ArrowClosed, color: '#3f5370', width: 12, height: 12 },
        };
      }),
    [workflow, statuses],
  );

  const handleConnect = (connection: Connection): void => {
    if (!connection.source || !connection.target) return;
    const from = `${connection.source}:${connection.sourceHandle ?? ''}`;
    const to = `${connection.target}:${connection.targetHandle ?? ''}`;
    if (!connection.sourceHandle || !connection.targetHandle) return;
    onConnect(from, to);
  };

  useEffect(() => {
    if (!focusId || !workflow.nodes.some((node) => node.id === focusId)) return;
    const point = positions[focusId];
    if (!point) return;
    const timer = window.setTimeout(() => {
      flowRef.current?.setCenter(point.x + 106, point.y + 52, { zoom: 0.9, duration: 420 });
      setFocusId(null);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [focusId, workflow.nodes, positions]);

  const addNode = (type: string): void => {
    const id = onAddNode(type);
    if (id) setFocusId(id);
  };

  return (
    <div className="canvas-shell">
      <header className="canvas-head">
        <div>
          <b>工作流画布</b>
          <span>
            {workflow.nodes.length} 个节点 · {workflow.connections.length} 条连线
          </span>
        </div>
        <div className="canvas-tools">
          <span className="canvas-tip">拖节点 · 拖端口连线 · Delete 删除</span>
          {selectedId && (
            <button className="ghost" onClick={() => onDeleteNode(selectedId)}>
              删除选中
            </button>
          )}
          <button
            className="ghost"
            onClick={() => {
              setLibraryTab('templates');
              setLibraryOpen(true);
            }}
          >
            模板库 {templates.length > 0 ? `· ${templates.length}` : ''}
          </button>
          <button className="primary" onClick={() => setLibraryOpen((open) => !open)}>
            节点库
          </button>
        </div>
      </header>
      <div className="canvas-body">
        <div className="canvas">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onInit={(instance) => {
              flowRef.current = instance;
            }}
            onNodeClick={(_, node) => onSelect(node.id)}
            onNodeDragStop={(_, node) => onMoveNode(node.id, node.position)}
            onConnect={handleConnect}
            onEdgesDelete={(deleted) => {
              for (const edge of deleted) {
                if (edge.sourceHandle && edge.targetHandle) {
                  onDeleteConnection(`${edge.source}:${edge.sourceHandle}`, `${edge.target}:${edge.targetHandle}`);
                }
              }
            }}
            onNodesDelete={(deleted) => {
              for (const node of deleted) onDeleteNode(node.id);
            }}
            deleteKeyCode={['Backspace', 'Delete']}
            fitView={!dense}
            fitViewOptions={{ padding: 0.18, maxZoom: 0.85 }}
            defaultViewport={dense ? { x: 22, y: 30, zoom: 0.78 } : undefined}
            minZoom={0.2}
            maxZoom={1.4}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={22} size={1.2} color="#1d283c" />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable nodeColor="#3d4d68" nodeStrokeColor="#5b6c8e" maskColor="rgba(5, 7, 11, 0.72)" />
          </ReactFlow>
        </div>

        {libraryOpen && (
          <aside className="node-library" onMouseDown={(e) => e.stopPropagation()}>
            <header>
              <div>
                <b>{libraryTab === 'nodes' ? '节点库' : '工作流模板'}</b>
                <small>
                  {libraryTab === 'nodes'
                    ? '点击插入画布；参数在右侧属性面板编辑'
                    : '保存整张画布，插入时自动改 id 并只框选新片段'}
                </small>
              </div>
              <button className="ghost rp-close" onClick={() => setLibraryOpen(false)}>
                ×
              </button>
            </header>

            <div className="library-tabs">
              <button
                className={libraryTab === 'nodes' ? 'active' : ''}
                onClick={() => setLibraryTab('nodes')}
              >
                节点
              </button>
              <button
                className={libraryTab === 'templates' ? 'active' : ''}
                onClick={() => setLibraryTab('templates')}
              >
                模板 · {templates.length}
              </button>
            </div>

            {libraryTab === 'nodes' ? (
              <>
                <input
                  className="node-search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索节点 / 类型"
                  spellCheck={false}
                />
                <div className="node-list">
                  {groups.map(([category, list]) => (
                    <section key={category}>
                      <h4>{CATEGORY_LABELS[category] ?? category}</h4>
                      {list.map((spec) => (
                        <button key={spec.type} className="node-entry" onClick={() => addNode(spec.type)}>
                          <span>{spec.name}</span>
                          <small>{spec.type}</small>
                          <em>{spec.description}</em>
                        </button>
                      ))}
                    </section>
                  ))}
                  {groups.length === 0 && <div className="empty">没有匹配节点</div>}
                </div>
              </>
            ) : (
              <div className="template-pane">
                <form
                  className="template-save"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const name = templateName.trim();
                    if (!name) return;
                    onSaveTemplate(name);
                    setTemplateName('');
                  }}
                >
                  <input
                    value={templateName}
                    onChange={(event) => setTemplateName(event.target.value)}
                    placeholder="模板名，例如「游戏补齐样片」"
                    maxLength={40}
                    spellCheck={false}
                  />
                  <button className="primary" type="submit" disabled={!templateName.trim()}>
                    保存当前画布
                  </button>
                </form>
                <p className="template-hint">
                  模板只存节点、连线与入口，不存运行状态和产物；相同模板可反复插入，节点 id 会自动加后缀避让。
                </p>
                <div className="template-pack-actions">
                  <button className="ghost" disabled={templates.length === 0} onClick={onExportTemplatePack}>
                    导出模板包
                  </button>
                  <label className="ghost template-import">
                    导入模板包
                    <input
                      type="file"
                      accept="application/json,.json"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) onImportTemplatePack(file);
                        event.target.value = '';
                      }}
                    />
                  </label>
                </div>
                <div className="template-list">
                  {templates.length === 0 && (
                    <div className="empty">还没有模板。先把画布调顺，再保存成可复用的起点。</div>
                  )}
                  {templates.map((template) => (
                    <article className="template-entry" key={template.id}>
                      <header>
                        <b>{template.name}</b>
                        <small>
                          {template.nodeCount} 节点 · {template.connectionCount} 连线 ·{' '}
                          {new Date(template.createdAt).toLocaleString('zh-CN', {
                            month: '2-digit',
                            day: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </small>
                      </header>
                      {template.description && <p>{template.description}</p>}
                      <div className="template-actions">
                        <button
                          className="primary"
                          onClick={() => {
                            onApplyTemplate(template.id);
                            setLibraryOpen(false);
                          }}
                        >
                          插入画布
                        </button>
                        <button className="ghost" onClick={() => onDeleteTemplate(template.id)}>
                          删除
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            )}

            <footer>
              <span>
                {libraryTab === 'nodes'
                  ? '新增节点默认不连线；运行前需补齐必填端口。'
                  : `最多保留 16 个模板；当前 ${templates.length} 个。`}
              </span>
              <button className="ghost" onClick={onResetWorkflow}>
                重置为迁移图
              </button>
            </footer>
          </aside>
        )}
      </div>
    </div>
  );
}
