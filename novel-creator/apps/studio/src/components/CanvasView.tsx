import { useMemo } from 'react';
import {
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';

import type { Workflow } from '@engine/core';
import { layeredLayout } from '../layout';

export type NodeStatus = 'idle' | 'running' | 'done' | 'failed' | 'reused';

interface NodeData extends Record<string, unknown> {
  label: string;
  type: string;
  status: NodeStatus;
  cost: number | null;
}

type StudioNode = Node<NodeData, 'studio'>;

function statusText(status: NodeStatus): string {
  switch (status) {
    case 'running':
      return '运行中';
    case 'done':
      return '完成';
    case 'failed':
      return '失败';
    case 'reused':
      return '复用';
    default:
      return '待运行';
  }
}

function StudioNodeView({ data, selected }: NodeProps) {
  const d = data as NodeData;
  return (
    <div className={`node ${d.status}${selected ? ' selected' : ''}`}>
      <Handle type="target" position={Position.Left} />
      <div className="node-head">
        <div className="type">{d.type}</div>
        <span className={`dot ${d.status}`} />
      </div>
      <div className="name">{d.label}</div>
      <div className="foot">
        <span>{statusText(d.status)}</span>
        <span style={{ flex: 1 }} />
        {d.cost !== null && <span style={{ color: 'var(--cost)' }}>¥{d.cost.toFixed(4)}</span>}
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const nodeTypes = { studio: StudioNodeView };

interface Props {
  workflow: Workflow;
  statuses: Record<string, NodeStatus>;
  costs: Record<string, number | null>;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function CanvasView({ workflow, statuses, costs, selectedId, onSelect }: Props) {
  const positions = useMemo(() => layeredLayout(workflow), [workflow]);
  const dense = workflow.nodes.length > 12;

  const nodes = useMemo<StudioNode[]>(
    () =>
      workflow.nodes.map((node) => ({
        id: node.id,
        type: 'studio',
        position: positions[node.id] ?? { x: 0, y: 0 },
        selected: node.id === selectedId,
        data: {
          label: node.id,
          type: node.type,
          status: statuses[node.id] ?? 'idle',
          cost: costs[node.id] ?? null,
        },
      })),
    [workflow, positions, statuses, costs, selectedId],
  );

  const edges = useMemo<Edge[]>(
    () =>
      workflow.connections.map((c) => {
        const [fromNode = ''] = c.from.split(':');
        const [toNode = ''] = c.to.split(':');
        return {
          id: `${c.from}->${c.to}`,
          source: fromNode,
          target: toNode,
          animated: statuses[fromNode] === 'running',
          style: { stroke: '#3a4b68', strokeWidth: 1.5 },
        };
      }),
    [workflow, statuses],
  );

  return (
    <div className="canvas-shell">
      <header className="canvas-head">
        <div>
          <b>工作流画布</b>
          <span>
            {workflow.nodes.length} 个节点 · {workflow.connections.length} 条连线
          </span>
        </div>
        <span className="canvas-tip">拖动节点 · 滚轮缩放 · 点选查看参数</span>
      </header>
      <div className="canvas">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodeClick={(_, node) => onSelect(node.id)}
          fitView={!dense}
          fitViewOptions={{ padding: 0.18, maxZoom: 0.85 }}
          defaultViewport={dense ? { x: 22, y: 30, zoom: 0.78 } : undefined}
          minZoom={0.2}
          maxZoom={1.4}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={22} size={1.2} color="#1d283c" />
          <Controls showInteractive={false} />
          <MiniMap
            pannable
            zoomable
            nodeColor="#3d4d68"
            nodeStrokeColor="#5b6c8e"
            maskColor="rgba(5, 7, 11, 0.72)"
          />
        </ReactFlow>
      </div>
    </div>
  );
}
