import { useMemo, useRef, useState } from 'react';
import {
  validateStory,
  type StoryEdge,
  type StoryEffect,
  type StoryGraph,
  type StoryVariable,
} from '@engine/core';

interface Props {
  chapterTitle: string;
  chapterIndex: number;
  story: StoryGraph;
  onSave: (story: StoryGraph) => Promise<void>;
  onClose: () => void;
}

function nextUnique(prefix: string, existing: string[], start = 1): { id: string; next: number } {
  let n = start;
  while (existing.includes(`${prefix}_${n}`)) n += 1;
  return { id: `${prefix}_${n}`, next: n + 1 };
}

function makeScene(id: string) {
  return {
    id,
    title: `场景 ${id.replace(/[^0-9]/g, '') || ''}`.trim(),
    content: '',
  };
}

export function BranchEditor({ chapterTitle, chapterIndex, story, onSave, onClose }: Props) {
  const [draft, setDraft] = useState<StoryGraph>(() => structuredClone(story));
  const [selectedId, setSelectedId] = useState(story.entry);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sceneSeq = useRef(1);
  const edgeSeq = useRef(1);
  const varSeq = useRef(1);
  const scene = draft.scenes.find((item) => item.id === selectedId) ?? draft.scenes[0];
  const entry = draft.scenes.find((item) => item.id === draft.entry);
  const outgoing = scene ? draft.edges.filter((edge) => edge.from === scene.id) : [];
  const variables = draft.variables ?? [];
  const issues = useMemo(() => validateStory(draft), [draft]);

  const patch = (next: Partial<StoryGraph>): void => setDraft((current) => ({ ...current, ...next }));

  const updateScene = (id: string, next: Partial<StoryGraph['scenes'][number]>): void => {
    setDraft((current) => ({
      ...current,
      scenes: current.scenes.map((item) => (item.id === id ? { ...item, ...next } : item)),
    }));
  };

  const addScene = (): void => {
    const picked = nextUnique('scene', draft.scenes.map((item) => item.id), sceneSeq.current);
    sceneSeq.current = picked.next;
    const next = makeScene(picked.id);
    setDraft((current) => ({ ...current, scenes: [...current.scenes, next] }));
    setSelectedId(next.id);
  };

  const removeScene = (id: string): void => {
    if (draft.scenes.length <= 1) {
      setError('至少保留一个场景');
      return;
    }
    if (draft.entry === id) {
      setError('入口场景不能删除，请先把入口切到其他场景');
      return;
    }
    setDraft((current) => ({
      ...current,
      scenes: current.scenes.filter((item) => item.id !== id),
      edges: current.edges.filter((edge) => edge.from !== id && edge.to !== id),
    }));
    setSelectedId(draft.entry);
    setError('');
  };

  const updateEdge = (edgeId: string, next: Partial<StoryEdge>): void => {
    setDraft((current) => ({
      ...current,
      edges: current.edges.map((edge) => (edge.id === edgeId ? { ...edge, ...next } : edge)),
    }));
  };

  const addChoice = (): void => {
    if (!scene) return;
    const pickedEdge = nextUnique('edge', draft.edges.map((item) => item.id), edgeSeq.current);
    edgeSeq.current = pickedEdge.next;
    let target = draft.scenes.find((item) => item.id !== scene.id);
    let created: StoryGraph['scenes'][number] | null = null;
    if (!target) {
      const pickedScene = nextUnique('scene', draft.scenes.map((item) => item.id), sceneSeq.current);
      sceneSeq.current = pickedScene.next;
      created = makeScene(pickedScene.id);
      target = created;
    }
    const edge: StoryEdge = {
      id: pickedEdge.id,
      from: scene.id,
      to: target.id,
      kind: 'choice',
      label: '新选择',
    };
    setDraft((current) => ({
      ...current,
      scenes: created ? [...current.scenes, created] : current.scenes,
      edges: [...current.edges, edge],
    }));
  };

  const removeEdge = (edgeId: string): void => patch({ edges: draft.edges.filter((edge) => edge.id !== edgeId) });

  const updateEffect = (edge: StoryEdge, effect: StoryEffect | null): void => {
    updateEdge(edge.id, { effects: effect ? [effect] : [] });
  };

  const addVariable = (): void => {
    const picked = nextUnique('var', variables.map((item) => item.id), varSeq.current);
    varSeq.current = picked.next;
    const variable: StoryVariable = { id: picked.id, name: picked.id, type: 'number', initial: 0 };
    patch({ variables: [...variables, variable] });
  };

  const updateVariable = (id: string, next: Partial<StoryVariable>): void => {
    patch({ variables: variables.map((item) => (item.id === id ? { ...item, ...next } : item)) });
  };

  const removeVariable = (id: string): void => {
    patch({ variables: variables.filter((item) => item.id !== id) });
  };

  const save = async (): Promise<void> => {
    const errors = issues.filter((issue) => issue.severity === 'error');
    if (errors.length > 0) {
      setError(errors.map((issue) => issue.message).join('；'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSave(draft);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="branch-overlay" onMouseDown={onClose}>
      <div className="branch-modal" onMouseDown={(event) => event.stopPropagation()}>
        <header className="branch-head">
          <div>
            <span className="eyebrow">CHAPTER {String(chapterIndex).padStart(2, '0')} · STORY GRAPH</span>
            <b>分支编辑 · {chapterTitle}</b>
            <small>六种形态共用同一张场景图；选择、条件和变量只写一份。</small>
          </div>
          <button className="ghost" onClick={onClose} disabled={busy}>
            ×
          </button>
        </header>

        <div className="branch-body">
          <aside className="branch-scenes">
            <div className="branch-scenes-head">
              <span>场景 {draft.scenes.length}</span>
              <button className="ghost" onClick={addScene} disabled={busy}>
                + 新场景
              </button>
            </div>
            <label className="branch-entry">
              <span>入口</span>
              <select
                className="rp-input"
                value={draft.entry}
                onChange={(event) => patch({ entry: event.target.value })}
              >
                {draft.scenes.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title || item.id}
                  </option>
                ))}
              </select>
            </label>
            <div className="branch-scene-list">
              {draft.scenes.map((item) => {
                const count = draft.edges.filter((edge) => edge.from === item.id).length;
                return (
                  <button
                    key={item.id}
                    className={`branch-scene${selectedId === item.id ? ' active' : ''}`}
                    onClick={() => setSelectedId(item.id)}
                  >
                    <span>{item.title || '未命名场景'}</span>
                    <small>
                      {item.id === draft.entry ? '入口 · ' : ''}
                      {count} 出口
                    </small>
                  </button>
                );
              })}
            </div>
            {entry && (
              <div className="branch-entry-preview">
                <span>入口预览</span>
                <p>{entry.content.slice(0, 80) || '入口场景还没有正文。'}</p>
              </div>
            )}
          </aside>

          <main className="branch-main">
            {scene ? (
              <>
                <div className="branch-scene-head">
                  <label className="rp-field">
                    <span>场景标题</span>
                    <input
                      className="rp-input"
                      value={scene.title}
                      onChange={(event) => updateScene(scene.id, { title: event.target.value })}
                    />
                  </label>
                  <label className="rp-field">
                    <span>场景 ID</span>
                    <input className="rp-input" value={scene.id} readOnly />
                  </label>
                  <button className="ghost" onClick={() => removeScene(scene.id)} disabled={busy}>
                    删除场景
                  </button>
                </div>

                <label className="rp-field branch-content">
                  <span>场景正文</span>
                  <textarea
                    className="rp-input"
                    rows={5}
                    value={scene.content}
                    placeholder="这一场发生什么；舞台、动作、对白、线索都写在这里。"
                    onChange={(event) => updateScene(scene.id, { content: event.target.value })}
                  />
                </label>

                <div className="branch-edges-head">
                  <b>出口与选择</b>
                  <button className="ghost" onClick={addChoice} disabled={busy}>
                    + 添加选择
                  </button>
                </div>
                {outgoing.length === 0 && <div className="media-empty">结局场景：没有出口时，运行时在此结束。</div>}
                <div className="branch-edges">
                  {outgoing.map((edge) => {
                    const effect = edge.effects?.[0];
                    return (
                      <div className="branch-edge" key={edge.id}>
                        <div className="branch-edge-main">
                          <select
                            className="rp-input branch-edge-kind"
                            value={edge.kind}
                            onChange={(event) =>
                              updateEdge(edge.id, { kind: event.target.value === 'auto' ? 'auto' : 'choice' })
                            }
                          >
                            <option value="choice">选择</option>
                            <option value="auto">自动</option>
                          </select>
                          <input
                            className="rp-input"
                            value={edge.label ?? ''}
                            placeholder={edge.kind === 'choice' ? '选择文案' : '自动跳转说明（可空）'}
                            onChange={(event) => updateEdge(edge.id, { label: event.target.value })}
                          />
                          <select
                            className="rp-input"
                            value={edge.to}
                            onChange={(event) => updateEdge(edge.id, { to: event.target.value })}
                          >
                            {draft.scenes.map((item) => (
                              <option key={item.id} value={item.id}>
                                → {item.title || item.id}
                              </option>
                            ))}
                          </select>
                          <button className="ghost branch-edge-del" onClick={() => removeEdge(edge.id)} disabled={busy}>
                            ×
                          </button>
                        </div>
                        <div className="branch-edge-extra">
                          <input
                            className="rp-input"
                            value={edge.condition ?? ''}
                            placeholder="条件：affinity >= 1 && !hasKey"
                            onChange={(event) => updateEdge(edge.id, { condition: event.target.value })}
                          />
                          <select
                            className="rp-input branch-effect-var"
                            value={effect?.variable ?? ''}
                            onChange={(event) => {
                              if (!event.target.value) updateEffect(edge, null);
                              else updateEffect(edge, { variable: event.target.value, op: 'add', value: 1 });
                            }}
                          >
                            <option value="">无效果</option>
                            {variables.map((variable) => (
                              <option key={variable.id} value={variable.id}>
                                影响 {variable.name || variable.id}
                              </option>
                            ))}
                          </select>
                          {effect && (
                            <>
                              <select
                                className="rp-input branch-effect-op"
                                value={effect.op}
                                onChange={(event) =>
                                  updateEffect(edge, {
                                    ...effect,
                                    op: event.target.value as StoryEffect['op'],
                                  })
                                }
                              >
                                <option value="add">增加</option>
                                <option value="set">设为</option>
                                <option value="toggle">取反</option>
                              </select>
                              {effect.op !== 'toggle' && (
                                <input
                                  className="rp-input branch-effect-value"
                                  type="number"
                                  value={typeof effect.value === 'number' ? effect.value : 1}
                                  onChange={(event) =>
                                    updateEffect(edge, { ...effect, value: Number(event.target.value) })
                                  }
                                />
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="branch-vars-head">
                  <b>变量</b>
                  <button className="ghost" onClick={addVariable} disabled={busy}>
                    + 变量
                  </button>
                </div>
                <div className="branch-vars">
                  {variables.length === 0 && <small>没有变量。条件只能引用已声明变量。</small>}
                  {variables.map((variable) => (
                    <div className="branch-var" key={variable.id}>
                      <input
                        className="rp-input"
                        value={variable.id}
                        onChange={(event) => updateVariable(variable.id, { id: event.target.value })}
                      />
                      <input
                        className="rp-input"
                        value={variable.name}
                        placeholder="显示名"
                        onChange={(event) => updateVariable(variable.id, { name: event.target.value })}
                      />
                      <select
                        className="rp-input"
                        value={variable.type}
                        onChange={(event) => {
                          const type = event.target.value as StoryVariable['type'];
                          updateVariable(variable.id, {
                            type,
                            initial: type === 'number' ? 0 : type === 'boolean' ? false : '',
                          });
                        }}
                      >
                        <option value="number">数字</option>
                        <option value="boolean">布尔</option>
                        <option value="string">文本</option>
                      </select>
                      <input
                        className="rp-input"
                        value={String(variable.initial)}
                        placeholder="初始值"
                        onChange={(event) =>
                          updateVariable(variable.id, {
                            initial:
                              variable.type === 'number'
                                ? Number(event.target.value)
                                : variable.type === 'boolean'
                                  ? event.target.value === 'true'
                                  : event.target.value,
                          })
                        }
                      />
                      <button className="ghost" onClick={() => removeVariable(variable.id)} disabled={busy}>
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="empty">没有场景，请先新增一个。</div>
            )}
          </main>
        </div>

        <footer className="branch-foot">
          <div className="branch-issues">
            {error && <span className="branch-error">{error}</span>}
            {!error && issues.length > 0 && (
              <span>
                {issues.filter((issue) => issue.severity === 'error').length} 错误 ·{' '}
                {issues.filter((issue) => issue.severity === 'warn').length} 提醒
              </span>
            )}
            {!error && issues.length === 0 && <span className="ok">结构校验通过</span>}
          </div>
          <div className="row">
            <button className="ghost" onClick={onClose} disabled={busy}>
              取消
            </button>
            <button className="primary" onClick={() => void save()} disabled={busy}>
              {busy ? '保存中…' : '保存分支图'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
