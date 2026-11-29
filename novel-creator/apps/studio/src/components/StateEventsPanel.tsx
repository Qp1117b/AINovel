/**
 * StateEventsPanel —— 章节日志：把状态事件按章摊开，可重抽、补录、删除。
 *
 * 数据只走 LongFormService：抽取是规则的、补录是手动的、删除只按 id。
 * 面板本身不推导事件，避免“界面上看着有、日志里其实没有”。
 */

import { useEffect, useMemo, useState } from 'react';

import type { MemoryEntry, MemoryKind, MemoryThread, StateEvent } from '@engine/core';
import { MEMORY_KIND_LABELS } from '@engine/core';

export interface StateChapterView {
  index: number;
  title: string;
  events: StateEvent[];
}

interface Props {
  onClose: () => void;
  load: () => Promise<{ chapters: StateChapterView[]; entries: MemoryEntry[]; threads: MemoryThread[] }>;
  extract: (index: number) => Promise<{ added: number; total: number }>;
  add: (index: number, input: { kind: MemoryKind; key: string; value: string }) => Promise<void>;
  remove: (index: number, id: string) => Promise<void>;
}

const KINDS: MemoryKind[] = ['fact', 'relation', 'flag', 'item', 'place', 'thread', 'note'];

const SOURCE_LABELS: Record<string, string> = {
  extract: '规则',
  manual: '手动',
  import: '导入',
};

export function StateEventsPanel({ onClose, load, extract, add, remove }: Props) {
  const [chapters, setChapters] = useState<StateChapterView[]>([]);
  const [entries, setEntries] = useState<MemoryEntry[]>([]);
  const [threads, setThreads] = useState<MemoryThread[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [busy, setBusy] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [kind, setKind] = useState<MemoryKind>('fact');
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');

  const refresh = async (): Promise<void> => {
    const data = await load();
    setChapters(data.chapters);
    setEntries(data.entries);
    setThreads(data.threads);
    setActive((current) => {
      if (current !== null && data.chapters.some((chapter) => chapter.index === current)) return current;
      return data.chapters[0]?.index ?? null;
    });
  };

  useEffect(() => {
    void refresh().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    // 只在打开时拉一次，后续由操作显式刷新
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const current = useMemo(() => chapters.find((chapter) => chapter.index === active) ?? null, [chapters, active]);
  const grouped = useMemo(() => {
    const map = new Map<MemoryKind, StateEvent[]>();
    for (const event of current?.events ?? []) {
      const list = map.get(event.kind) ?? [];
      list.push(event);
      map.set(event.kind, list);
    }
    return KINDS.filter((item) => map.has(item)).map((item) => ({ kind: item, events: map.get(item)! }));
  }, [current]);

  const run = async (label: string, task: () => Promise<void>): Promise<void> => {
    setBusy(label);
    setError('');
    setNote('');
    try {
      await task();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };

  const onExtract = (): void => {
    if (active === null) return;
    void run('extract', async () => {
      const result = await extract(active);
      setNote(`第 ${active} 章抽取：新增 ${result.added} 条 / 共 ${result.total} 条`);
    });
  };

  const onAdd = (): void => {
    if (active === null) return;
    void run('add', async () => {
      await add(active, { kind, key, value });
      setKey('');
      setValue('');
      setNote(`已补录一条「${MEMORY_KIND_LABELS[kind]}」`);
    });
  };

  const onRemove = (id: string): void => {
    if (active === null) return;
    void run(`remove:${id}`, async () => {
      await remove(active, id);
      setNote('已删除一条事件');
    });
  };

  return (
    <div className="state-overlay" onClick={onClose}>
      <div className="state-panel" onClick={(event) => event.stopPropagation()}>
        <div className="state-head">
          <div className="state-title">
            <b>状态日志</b>
            <span>{entries.length} 条状态 · {threads.length} 个伏笔 · 事件只增可删</span>
          </div>
          <div className="state-actions">
            <button className="ghost" disabled={active === null || busy !== ''} onClick={onExtract}>
              {busy === 'extract' ? '抽取中…' : '抽取本章'}
            </button>
            <button className="ghost" onClick={onClose}>关闭</button>
          </div>
        </div>

        <div className="state-chapters">
          {chapters.length === 0 && <span className="state-empty">还没有章节。先跑一章，事件会在这里出现。</span>}
          {chapters.map((chapter) => (
            <button
              key={chapter.index}
              className={`state-chip ${active === chapter.index ? 'on' : ''}`}
              onClick={() => setActive(chapter.index)}
              title={chapter.title}
            >
              第 {chapter.index} 章
              <em>{chapter.events.length}</em>
            </button>
          ))}
        </div>

        {error && <div className="state-error">{error}</div>}
        {note && <div className="state-note">{note}</div>}

        <div className="state-body">
          <div className="state-events">
            {grouped.length === 0 && (
              <div className="state-empty">
                {current ? '本章还没有事件。可以点「抽取本章」，或在下面手动补录。' : '选一章看事件。'}
              </div>
            )}
            {grouped.map((group) => (
              <section key={group.kind} className="state-group">
                <header>
                  <span>{MEMORY_KIND_LABELS[group.kind]}</span>
                  <em>{group.events.length}</em>
                </header>
                {group.events.map((event) => (
                  <div className="state-row" key={event.id ?? `${event.kind}:${event.key}`}>
                    <span className="state-key">{event.key}</span>
                    <span className="state-value">{event.value}</span>
                    {event.closed && <span className="state-tag">已回收</span>}
                    <span className={`state-source ${event.source ?? 'extract'}`}>{SOURCE_LABELS[event.source ?? 'extract'] ?? event.source}</span>
                    <button
                      className="state-del"
                      disabled={!event.id || busy !== ''}
                      title="删除这条事件"
                      onClick={() => event.id && onRemove(event.id)}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </section>
            ))}
          </div>

          <aside className="state-snapshot">
            <div className="state-snapshot-head">当前快照</div>
            {entries.length === 0 && <div className="state-empty">空。</div>}
            {entries.map((entry) => (
              <div className="state-snap-row" key={`${entry.kind}:${entry.key}`}>
                <span className={`state-source ${entry.kind}`}>{MEMORY_KIND_LABELS[entry.kind]}</span>
                <b>{entry.key}</b>
                <span>{entry.value}</span>
              </div>
            ))}
          </aside>
        </div>

        <div className="state-add">
          <span>手动补录</span>
          <select value={kind} onChange={(event) => setKind(event.target.value as MemoryKind)}>
            {KINDS.map((item) => (
              <option key={item} value={item}>{MEMORY_KIND_LABELS[item]}</option>
            ))}
          </select>
          <input placeholder="键（人物 / 物品 / A↔B）" value={key} onChange={(event) => setKey(event.target.value)} />
          <input placeholder="值（死亡 / 在谁手上 / 地点）" value={value} onChange={(event) => setValue(event.target.value)} />
          <button className="ghost" disabled={active === null || busy !== '' || !key.trim() || !value.trim()} onClick={onAdd}>
            {busy === 'add' ? '写入…' : '添加'}
          </button>
        </div>
      </div>
    </div>
  );
}
