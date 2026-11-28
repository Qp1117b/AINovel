import { useEffect, useState } from 'react';

import type { NodeInstance, NodeSpec, Workflow } from '@engine/core';
import type { NodeStatus } from './CanvasView';

interface Props {
  node: NodeInstance | null;
  spec: NodeSpec | null;
  workflow: Workflow;
  status: NodeStatus;
  cost: number | null;
  output: unknown;
  liveText: string;
  onApplyParams: (nodeId: string, params: Record<string, unknown>) => void;
}

function preview(value: unknown, limit = 3200): string {
  if (value === undefined) return '（本节点尚未产出）';
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return text.length > limit ? `${text.slice(0, limit)}\n…（已截断）` : text;
}

export function Inspector({ node, spec, workflow, status, cost, output, liveText, onApplyParams }: Props) {
  const [draft, setDraft] = useState('{}');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(JSON.stringify(node?.params ?? {}, null, 2));
    setError(null);
  }, [node?.id, node?.params]);

  if (!node) {
    return (
      <aside className="inspector">
        <h3>属性</h3>
        <div className="empty">在画布上点一个节点，这里显示它的参数、端口和产物。</div>
      </aside>
    );
  }

  const incoming = workflow.connections.filter((c) => c.to.split(':')[0] === node.id);
  const outputs = typeof output === 'object' && output !== null ? (output as Record<string, unknown>) : null;

  const apply = (): void => {
    try {
      const parsed: unknown = JSON.parse(draft);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setError('参数必须是 JSON 对象');
        return;
      }
      onApplyParams(node.id, parsed as Record<string, unknown>);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'JSON 解析失败');
    }
  };

  return (
    <aside className="inspector">
      <h3>属性</h3>
      <div>
        <div style={{ fontWeight: 700, fontSize: 15 }}>{node.id}</div>
        <div style={{ color: 'var(--muted)', fontSize: 11, marginTop: 2 }}>{node.type}</div>
      </div>

      <div className="kv">
        <span className="k">状态</span>
        <span className="v">{status}</span>
        <span className="k">成本</span>
        <span className="v" style={{ color: 'var(--cost)' }}>
          {cost === null ? '—' : `¥${cost.toFixed(4)}`}
        </span>
      </div>

      <h3>参数</h3>
      <textarea value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} />
      <div className="row">
        <button onClick={apply}>应用参数</button>
        {error && <span style={{ color: 'var(--err)', fontSize: 11 }}>{error}</span>}
      </div>

      <div className="ports">
        <div style={{ flex: 1 }}>
          输入
          <ul>
            {spec?.inputs.map((p) => {
              const edge = incoming.find((c) => c.to.endsWith(`:${p.id}`));
              return (
                <li key={p.id}>
                  {p.name} <span style={{ opacity: 0.6 }}>({p.type})</span>
                  {edge ? ` ← ${edge.from}` : p.required ? ' 未连线' : ' 默认'}
                </li>
              );
            }) ?? <li>—</li>}
          </ul>
        </div>
        <div style={{ flex: 1 }}>
          输出
          <ul>
            {spec?.outputs.map((p) => (
              <li key={p.id}>
                {p.name} <span style={{ opacity: 0.6 }}>({p.type})</span>
              </li>
            )) ?? <li>—</li>}
          </ul>
        </div>
      </div>

      <h3>产物</h3>
      {liveText ? (
        <div className="preview">{liveText.slice(-1200)}</div>
      ) : (
        <div className="preview">
          {outputs
            ? Object.entries(outputs)
                .map(([port, value]) => `${port}:\n${preview(value)}`)
                .join('\n\n')
            : preview(output)}
        </div>
      )}
    </aside>
  );
}
