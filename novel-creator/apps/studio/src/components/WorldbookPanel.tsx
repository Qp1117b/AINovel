/**
 * WorldbookPanel —— 项目世界书：与酒馆 World Info 双向兼容的那一层「看得见」的入口。
 *
 * 只做四件事：看条目、停/启条目、导入 ST 世界书 JSON、导出回 ST 世界书 JSON。
 * 词条语义归 core/lorebook.ts，形状转换归 core/worldbook-port.ts，这里不重复判断。
 */

import { useEffect, useRef, useState } from 'react';

import type { LoreEntry, LoreExplain, LoreSettings, LoreTrigger } from '@engine/core';
import { describeWorldbookImport, explainLorebook, parseWorldbook, worldbookJson } from '@engine/core';

interface Props {
  onClose: () => void;
  load: () => Promise<LoreEntry[]>;
  save: (entries: LoreEntry[]) => Promise<LoreEntry[]>;
  /** 有则用运行时状态预览（含粘性/冷却/延迟），否则用空状态本地推演 */
  probeLore?: (input: {
    text: string;
    mode: LoreTrigger;
    character?: { name: string; tags: string[] };
    budgetTokens: number;
    keywordFallback: boolean;
  }) => Promise<{ explain: LoreExplain; turn: number; sticky: number; cooldown: number }>;
  /** 项目级世界书默认值：面板改一次，预览与真实注入一起生效 */
  loadSettings?: () => Promise<LoreSettings>;
  saveSettings?: (patch: LoreSettings) => Promise<LoreSettings>;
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

const REASON_LABELS: Record<string, string> = {
  constant: '常量',
  key: '关键词命中',
  recursion: '递归命中',
  sticky: '粘性延续',
  vector: '向量兜底',
  fallback: '关键词兜底',
  disabled: '已停用',
  cooldown: '冷却中',
  pending: '延迟等待',
  probability: '概率未中',
  vectorized: '向量未达阈值',
  'recursion-gate': '需递归触发',
  character: '角色过滤',
  trigger: '触发时机不符',
  group: '同组未选中',
  budget: '超预算',
  'no-match': '关键词未命中',
};

export function WorldbookPanel({ onClose, load, save, probeLore, loadSettings, saveSettings }: Props) {
  const [entries, setEntries] = useState<LoreEntry[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [probeOpen, setProbeOpen] = useState(false);
  const [probeText, setProbeText] = useState('林风推开旧档案室的门，雾里传来铃铛。');
  const [probeMode, setProbeMode] = useState<LoreTrigger>('normal');
  const [probeCharacter, setProbeCharacter] = useState('');
  const [probeTags, setProbeTags] = useState('');
  const [probeBudget, setProbeBudget] = useState(1200);
  const [probe, setProbe] = useState<LoreExplain | null>(null);
  const [probeError, setProbeError] = useState('');
  const [probeRuntime, setProbeRuntime] = useState<{ turn: number; sticky: number; cooldown: number } | null>(null);
  const [probeKeywordFallback, setProbeKeywordFallback] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void load()
      .then((list) => setEntries(list))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    void loadSettings?.()
      .then((settings) => setProbeKeywordFallback(settings.keywordFallback === true))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleKeywordFallback = async (next: boolean): Promise<void> => {
    setProbeKeywordFallback(next);
    if (!saveSettings) return;
    try {
      const saved = await saveSettings({ keywordFallback: next });
      setNote(next ? '已开启关键词兜底：预览与后续章节一起生效' : '已关闭关键词兜底');
      setProbeKeywordFallback(saved.keywordFallback === true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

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

  const runProbe = async (): Promise<void> => {
    setProbeError('');
    try {
      const name = probeCharacter.trim();
      const tags = probeTags
        .split(/[,，\s]+/)
        .map((tag) => tag.trim())
        .filter(Boolean);
      const character = name || tags.length > 0 ? { name, tags } : undefined;
      if (probeLore) {
        const runtime = await probeLore({
          text: probeText,
          mode: probeMode,
          ...(character ? { character } : {}),
          budgetTokens: probeBudget,
          keywordFallback: probeKeywordFallback,
        });
        setProbe(runtime.explain);
        setProbeRuntime({ turn: runtime.turn, sticky: runtime.sticky, cooldown: runtime.cooldown });
        return;
      }
      const result = explainLorebook(
        entries,
        { messages: [probeText], turn: 1 },
        {
          mode: probeMode,
          budgetTokens: probeBudget,
          ...(probeKeywordFallback ? { keywordFallback: true } : {}),
          ...(character ? { character } : {}),
        },
      );
      setProbe(result);
      setProbeRuntime(null);
    } catch (e) {
      setProbeError(e instanceof Error ? e.message : String(e));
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
            <button className={`ghost ${probeOpen ? 'on' : ''}`} onClick={() => setProbeOpen((open) => !open)}>
              命中预览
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

        {probeOpen && (
          <div className="wb-probe">
            <textarea
              className="wb-probe-text"
              value={probeText}
              onChange={(event) => setProbeText(event.target.value)}
              placeholder="粘贴一段正文或章节指令，看看哪些设定会进来"
            />
            <div className="wb-probe-row">
              <select value={probeMode} onChange={(event) => setProbeMode(event.target.value as LoreTrigger)}>
                <option value="normal">normal（新章）</option>
                <option value="continue">continue（续写）</option>
                <option value="rewrite">rewrite（重写）</option>
              </select>
              <input
                placeholder="当前角色（可选，用于角色过滤）"
                value={probeCharacter}
                onChange={(event) => setProbeCharacter(event.target.value)}
              />
              <input
                placeholder="角色标签（逗号分隔）"
                value={probeTags}
                onChange={(event) => setProbeTags(event.target.value)}
                title="按标签匹配 characterFilter.tags，用来验收“只对某类角色生效”的条目"
              />
              <input
                type="number"
                min={100}
                step={100}
                value={probeBudget}
                onChange={(event) => setProbeBudget(Number(event.target.value) || 1200)}
                title="本次预算 tokens"
              />
              <label className="wb-probe-check" title="项目级开关：没写关键词的条目也按词面相关度兜底，预览与后续章节一起生效">
                <input
                  type="checkbox"
                  checked={probeKeywordFallback}
                  onChange={(event) => void toggleKeywordFallback(event.target.checked)}
                />
                关键词兜底（项目默认）
              </label>
              <button className="ghost" onClick={runProbe} disabled={entries.length === 0}>
                预览
              </button>
            </div>
            {probeError && <div className="state-error">{probeError}</div>}
            {probe && (
              <div className="wb-probe-result">
                <div className="wb-probe-summary">
                  命中 {probe.report.activated}/{probe.report.candidates} · {probe.report.tokens}/{probe.report.budget} tokens
                  {probe.report.dropped.length > 0 ? ` · 超预算丢弃 ${probe.report.dropped.length}` : ''}
                  {probeRuntime
                    ? ` · 第 ${probeRuntime.turn} 章 · 粘性 ${probeRuntime.sticky} / 冷却 ${probeRuntime.cooldown}`
                    : ' · 空状态推演（未接运行时）'}
                </div>
                {probe.rows.map((row) => (
                  <div className={`wb-probe-item ${row.status}`} key={row.id}>
                    <span className={`wb-status ${row.status}`}>
                      {row.status === 'hit' ? '命中' : row.status === 'skip' ? '跳过' : '未命中'}
                    </span>
                    <b>{row.name}</b>
                    <span className="wb-reason">{REASON_LABELS[row.reason] ?? row.reason}</span>
                    {row.matched.length > 0 && <span className="wb-matched">{row.matched.join(' · ')}</span>}
                    <span className="wb-tokens">{row.tokens > 0 ? `${row.tokens} tk` : '—'}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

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
