/**
 * WorldbookPanel —— 项目世界书：与酒馆 World Info 双向兼容的那一层「看得见」的入口。
 *
 * 只做四件事：看条目、停/启条目、导入 ST 世界书 JSON、导出回 ST 世界书 JSON。
 * 词条语义归 core/lorebook.ts，形状转换归 core/worldbook-port.ts，这里不重复判断。
 */

import { useEffect, useRef, useState } from 'react';

import type { LoreEntry } from '@engine/core';
import { describeWorldbookImport, parseWorldbook, worldbookJson } from '@engine/core';

interface Props {
  onClose: () => void;
  load: () => Promise<LoreEntry[]>;
  save: (entries: LoreEntry[]) => Promise<LoreEntry[]>;
}

const STRATEGY_LABELS: Record<string, string> = {
  constant: '常量',
  selective: '关键词',
  vectorized: '向量',
};

function positionLabel(entry: LoreEntry): string {
  const type = entry.position?.type ?? 'after_character_definition';
  const labels: Record<string, string> = {
    before_character_definition: '角色前',
    after_character_definition: '角色后',
    before_author_note: '作者注上',
    after_author_note: '作者注下',
    before_example_messages: '示例前',
    after_example_messages: '示例后',
    at_depth: `深度 ${entry.position?.depth ?? 4}`,
  };
  return labels[type] ?? type;
}

function download(name: string, text: string): void {
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function WorldbookPanel({ onClose, load, save }: Props) {
  const [entries, setEntries] = useState<LoreEntry[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void load()
      .then((list) => setEntries(list))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const persist = async (next: LoreEntry[], message: string): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      const saved = await save(next);
      setEntries(saved);
      setNote(message);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id: string): void => {
    const next = entries.map((entry) =>
      entry.id === id ? { ...entry, enabled: entry.enabled === false ? true : false } : entry,
    );
    const target = next.find((entry) => entry.id === id);
    void persist(next, target?.enabled === false ? '已停用该条目' : '已启用该条目');
  };

  const onImport = async (file: File): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      const text = await file.text();
      const result = parseWorldbook(text);
      if (result.entries.length === 0) throw new Error('没有解析到任何条目');
      await persist(result.entries, `导入完成：${describeWorldbookImport(result)}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const filtered = entries.filter((entry) => {
    const keyword = query.trim().toLowerCase();
    if (keyword === '') return true;
    return (
      entry.name.toLowerCase().includes(keyword) ||
      entry.content.toLowerCase().includes(keyword) ||
      (entry.keys ?? []).some((key) => key.toLowerCase().includes(keyword))
    );
  });

  const enabledCount = entries.filter((entry) => entry.enabled !== false).length;

  return (
    <div className="state-overlay" onClick={onClose}>
      <div className="state-panel state-panel-wide" onClick={(event) => event.stopPropagation()}>
        <div className="state-head">
          <div className="state-title">
            <b>项目世界书</b>
            <span>
              {entries.length} 条 · 启用 {enabledCount} 条 · 与酒馆 World Info 双向兼容（未知字段进 extensions 保留）
            </span>
          </div>
          <div className="state-actions">
            <input
              className="state-search"
              placeholder="搜名称 / 关键词 / 正文"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <button className="ghost" disabled={busy} onClick={() => fileRef.current?.click()}>
              导入 JSON
            </button>
            <button
              className="ghost"
              disabled={busy || entries.length === 0}
              onClick={() => {
                download('worldbook.json', worldbookJson(entries));
                setNote(`已导出 ${entries.length} 条为酒馆 World Info`);
              }}
            >
              导出 JSON
            </button>
            <button className="ghost" onClick={onClose}>关闭</button>
          </div>
        </div>

        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          style={{ display: 'none' }}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void onImport(file);
            event.target.value = '';
          }}
        />

        {error && <div className="state-error">{error}</div>}
        {note && <div className="state-note">{note}</div>}

        <div className="wb-list">
          {filtered.length === 0 && <div className="state-empty">没有匹配的条目。</div>}
          {filtered.map((entry) => (
            <div className={`wb-row ${entry.enabled === false ? 'off' : ''}`} key={entry.id}>
              <button
                className={`wb-toggle ${entry.enabled === false ? '' : 'on'}`}
                disabled={busy}
                title={entry.enabled === false ? '启用' : '停用'}
                onClick={() => toggle(entry.id)}
              >
                {entry.enabled === false ? '停' : '启'}
              </button>
              <div className="wb-main">
                <div className="wb-title">
                  <b>{entry.name}</b>
                  <span className="wb-badge">{STRATEGY_LABELS[entry.strategy ?? 'selective'] ?? entry.strategy}</span>
                  <span className="wb-badge subtle">{positionLabel(entry)}</span>
                  {entry.group && <span className="wb-badge subtle">组 {entry.group}</span>}
                  {entry.triggers && entry.triggers.length > 0 && (
                    <span className="wb-badge subtle" title="触发时机">
                      {entry.triggers.join(' / ')}
                    </span>
                  )}
                  {entry.probability !== undefined && entry.probability < 1 && (
                    <span className="wb-badge subtle">{Math.round(entry.probability * 100)}%</span>
                  )}
                </div>
                <div className="wb-keys">{(entry.keys ?? []).join(' · ') || '（无关键词）'}</div>
                <div className="wb-content">{entry.content}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
