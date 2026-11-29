import { useEffect, useMemo, useRef, useState } from 'react';

import {
  CHARACTER_CARD_SCHEMA,
  FUNCTION_BINDING_PROTOCOLS,
  FUNCTION_BINDING_SCHEMA,
  buildCharacterApiBundle,
  buildCharacterBook,
  buildCharacterCompatibilityReport,
  buildCharacterFunctionChainFragment,
  buildCharacterFunctionFragment,
  buildCharacterFunctionGroupFragment,
  buildZip,
  buildCharx,
  charxAssetUri,
  characterBookFromCard,
  compileCharacterNote,
  compileCharacterTarget,
  createCharacterCard,
  describeCharacterCardPng,
  noteFromCharacterCard,
  parseCharacterCard,
  readCharacterCardFromPng,
  readCharx,
  safeAssetName,
  serializeCharacterCard,
  writeCharacterCardToPng,
  type CharacterCard,
  type CharacterCompatibilityReport,
  type CharacterFunctionBinding,
  type CharacterFunctionEffect,
  type CharacterWorkflowFragment,
  type LoreEntry,
  type FunctionBindingProtocol,
} from '@engine/core';

const BLANK_NOTE = `---
name: 新角色
kind: character
status: draft
tags: 
---

# 新角色

## 身份
姓名：新角色
年龄：
性别：
身份：
概述：

## 性格
- 
价值观：
恐惧：
禁忌：

## 语言
语气：
口癖：
语域：

## 叙事
场景：
开场白：

## 功能
\`\`\`json
[]
\`\`\`

## 接口
\`\`\`json
[]
\`\`\`

## 形象
外形：
画面提示：
音色：

## 约束
\`\`\`text
\`\`\`
`;

const SAMPLE_NOTE = `---
name: 苏婉婉
kind: character
status: active
tags: 女主, 灵魂体
---

# 苏婉婉

## 身份
姓名：苏婉婉
年龄：19
性别：女
身份：墓碑试炼守墓人
概述：半透明的灵魂体，守着午夜墓园最后一排墓碑。

## 性格
- 对人保持礼貌的距离
- 认定的事不会放手
价值观：承诺比生命重
恐惧：再次被遗忘
禁忌：替别人做生死决定

## 语言
语气：轻软，句子短，尾音常常收住
口癖：……嗯
语域：旧时代书卷气，不用网络词

## 叙事
场景：午夜墓园，雾从石阶下漫上来
开场白：你踩着湿漉漉的石阶上来，看见她站在最后一排墓碑前。

## 知识
- 墓碑试炼只在午夜开启
- 她记得每一个被埋在这里的名字
边界：不知道深渊之主的真名
世界书：执念岛·墓园

## 关系
- 林风：唯一能看见她的人
- 深渊之主：必须守住的对象

## 能力
- 引路：在墓园迷雾中给出正确方向
- 读碑：触碰墓碑即可读取死者残念

## 功能
\`\`\`json
[
  {
    "id": "guide_in_graveyard",
    "name": "墓园引路",
    "description": "在迷雾中给出一条安全路线",
    "inputSchema": {
      "type": "object",
      "properties": { "from": { "type": "string" }, "to": { "type": "string" } },
      "required": ["from", "to"]
    },
    "outputSchema": {
      "type": "object",
      "properties": { "route": { "type": "array", "items": { "type": "string" } } }
    },
    "permissions": ["read:graveyard"],
    "sideEffect": "read"
  },
  {
    "id": "read_epitaph",
    "name": "读碑",
    "description": "读取指定墓碑上的死者残念",
    "inputSchema": {
      "type": "object",
      "properties": { "row": { "type": "integer" }, "name": { "type": "string" } },
      "required": ["row"]
    },
    "outputSchema": {
      "type": "object",
      "properties": { "memory": { "type": "string" }, "diedAt": { "type": "string" } }
    },
    "permissions": ["read:epitaph"],
    "sideEffect": "read"
  }
]
\`\`\`

## 接口
\`\`\`json
[
  {
    "id": "workflow_tools",
    "name": "工作流工具",
    "protocol": "workflow.port",
    "endpoint": "character://su-wanwan/tools",
    "functionIds": ["guide_in_graveyard", "read_epitaph"],
    "description": "供工作流节点调用"
  }
]
\`\`\`

## 形象
外形：152cm，黑长发，半透明，旧式白裙
画面提示：写实二次元厚涂，全身立绘，透明底，冷色月光，无文字
音色：mini-max:su-wanwan
https://example.com/assets/su-wanwan.png

## 约束
\`\`\`text
你是苏婉婉。保持克制、温柔、略带书卷气的语气。不要替用户做决定。
\`\`\`
禁语：作为 AI，我无法

## 自定义扩展
\`\`\`json
{"novel_creator":{"role":"heroine","branch":"memorial"}}
\`\`\`
`;

function statusLabel(report: CharacterCompatibilityReport): string {
  if (report.overall === 'ready') return '可接入';
  if (report.overall === 'partial') return '部分可接入';
  return '被阻断';
}

const FUNCTION_EFFECTS: CharacterFunctionEffect[] = ['none', 'read', 'write', 'external'];
const EFFECT_LABELS: Record<CharacterFunctionEffect, string> = {
  none: 'none · 无副作用',
  read: 'read · 只读',
  write: 'write · 写入',
  external: 'external · 外部',
};

function headersToText(headers: Record<string, string>): string {
  return Object.entries(headers)
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n');
}

function textToHeaders(raw: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    const item = line.trim();
    if (!item) continue;
    const at = item.indexOf(':');
    if (at <= 0) throw new Error(`请求头格式应为 Key: Value：${item}`);
    headers[item.slice(0, at).trim()] = item.slice(at + 1).trim();
  }
  return headers;
}

interface CharacterPanelProps {
  onClose: () => void;
  loadCards?: () => Promise<CharacterCard[]>;
  saveCard?: (note: string, cardId?: string) => Promise<CharacterCard>;
  deleteCard?: (id: string) => Promise<boolean>;
  bindings?: CharacterFunctionBinding[];
  onSaveBinding?: (binding: CharacterFunctionBinding) => Promise<CharacterFunctionBinding>;
  onDeleteBinding?: (profileId: string, functionId: string) => Promise<boolean>;
  onInsertFunctionWorkflow?: (fragment: CharacterWorkflowFragment) => void;
  /** 导出卡时附上项目世界书（写进 character_book） */
  loadLorebook?: () => Promise<LoreEntry[]>;
  /** 导入卡里带的 character_book，返回一句摘要 */
  onImportLorebook?: (entries: LoreEntry[]) => Promise<string>;
}

export function CharacterPanel({
  onClose,
  loadCards,
  saveCard,
  deleteCard,
  bindings = [],
  onSaveBinding,
  onDeleteBinding,
  onInsertFunctionWorkflow,
  loadLorebook,
  onImportLorebook,
}: CharacterPanelProps) {
  const [note, setNote] = useState(SAMPLE_NOTE);
  const [cards, setCards] = useState<CharacterCard[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [baseline, setBaseline] = useState('');
  const [saving, setSaving] = useState(false);
  const [libraryError, setLibraryError] = useState('');
  const [pngSummary, setPngSummary] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const pngExportInput = useRef<HTMLInputElement>(null);
  const charxExportInput = useRef<HTMLInputElement>(null);
  const charxImportInput = useRef<HTMLInputElement>(null);
  const pngImportInput = useRef<HTMLInputElement>(null);
  const [bindingTarget, setBindingTarget] = useState<string | null>(null);
  const [bindingEnabled, setBindingEnabled] = useState(true);
  const [bindingEndpoint, setBindingEndpoint] = useState('');
  const [bindingProtocol, setBindingProtocol] = useState<FunctionBindingProtocol>('http');
  const [bindingHeaders, setBindingHeaders] = useState('');
  const [bindingTimeout, setBindingTimeout] = useState(20000);
  const [bindingEffects, setBindingEffects] = useState<CharacterFunctionEffect[]>(['none', 'read']);
  const [bindingGrants, setBindingGrants] = useState<string[]>([]);
  const [bindingSaving, setBindingSaving] = useState(false);
  const [bindingMessage, setBindingMessage] = useState('');
  const [parallelIds, setParallelIds] = useState<string[]>([]);
  const { profile, report, compile } = useMemo(() => {
    const result = compileCharacterNote(note, {
      now: 1764000000000,
      ...(activeId ? { id: activeId } : {}),
    });
    return {
      profile: result.profile,
      report: buildCharacterCompatibilityReport(result.profile, { now: 1764000000000 }),
      compile: result.report,
    };
  }, [note, activeId]);

  const dirty = note !== baseline;

  const bindingFor = (functionId: string): CharacterFunctionBinding | undefined =>
    bindings.find((item) => item.profileId === profile.id && item.functionId === functionId);

  const openBinding = (functionId: string): void => {
    const existing = bindingFor(functionId);
    setBindingTarget(functionId);
    setBindingEnabled(existing?.enabled ?? true);
    setBindingEndpoint(existing?.endpoint ?? '');
    setBindingProtocol(existing?.protocol ?? 'http');
    setBindingHeaders(existing ? headersToText(existing.headers) : '');
    setBindingTimeout(existing?.timeoutMs ?? 20000);
    setBindingEffects(existing?.allowSideEffects ?? ['none', 'read']);
    setBindingGrants(existing?.grantedPermissions ?? []);
    setBindingMessage('');
  };

  const toggleEffect = (effect: CharacterFunctionEffect): void => {
    setBindingEffects((prev) =>
      prev.includes(effect) ? prev.filter((item) => item !== effect) : [...prev, effect],
    );
  };

  const toggleGrant = (permission: string): void => {
    setBindingGrants((prev) =>
      prev.includes(permission)
        ? prev.filter((item) => item !== permission)
        : [...prev, permission],
    );
  };

  const saveBinding = async (): Promise<void> => {
    const target = profile.functions.find((item) => item.id === bindingTarget);
    if (!target || !onSaveBinding) return;
    setBindingSaving(true);
    setBindingMessage('');
    try {
      const headers = textToHeaders(bindingHeaders);
      const saved = await onSaveBinding({
        schema: FUNCTION_BINDING_SCHEMA,
        profileId: profile.id,
        functionId: target.id,
        enabled: bindingEnabled,
        endpoint: bindingEndpoint.trim(),
        protocol: bindingProtocol,
        headers,
        timeoutMs: bindingTimeout,
        allowSideEffects: bindingEffects,
        grantedPermissions: bindingGrants,
        updatedAt: Date.now(),
      });
      setBindingMessage(
        saved.enabled ? `已保存，工作流可调用 ${saved.functionId}` : `已保存但停用 ${saved.functionId}`,
      );
    } catch (error) {
      setBindingMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBindingSaving(false);
    }
  };

  const removeBinding = async (): Promise<void> => {
    const target = profile.functions.find((item) => item.id === bindingTarget);
    if (!target || !onDeleteBinding) return;
    if (!window.confirm(`删除函数桥「${target.name}」？`)) return;
    setBindingSaving(true);
    setBindingMessage('');
    try {
      await onDeleteBinding(profile.id, target.id);
      setBindingMessage('函数桥已删除');
    } catch (error) {
      setBindingMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBindingSaving(false);
    }
  };

  const load = async (): Promise<void> => {
    if (!loadCards) return;
    try {
      const list = await loadCards();
      setCards(list);
      if (list[0]) {
        setActiveId(list[0].id);
        setNote(list[0].note);
        setBaseline(list[0].note);
      }
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : String(error));
    }
  };

  // 只在首次挂载时读项目角色库，避免父组件重渲染时覆盖正在编辑的纪要
  useEffect(() => {
    void load();
  }, []);

  const chooseCard = (id: string): void => {
    if (dirty && !window.confirm('当前修改尚未保存，切换角色会丢弃这些修改，继续？')) return;
    const card = cards.find((item) => item.id === id);
    if (!card) return;
    setActiveId(card.id);
    setNote(card.note);
    setBaseline(card.note);
    setLibraryError('');
  };

  const newCard = (): void => {
    if (dirty && !window.confirm('当前修改尚未保存，新建会丢弃这些修改，继续？')) return;
    setActiveId(null);
    setNote(BLANK_NOTE);
    setBaseline('');
    setLibraryError('');
  };

  const save = async (): Promise<void> => {
    if (!saveCard) {
      setLibraryError('当前宿主没有接项目角色库');
      return;
    }
    setSaving(true);
    setLibraryError('');
    try {
      const card = await saveCard(note, activeId ?? undefined);
      setCards((prev) => [card, ...prev.filter((item) => item.id !== card.id)]);
      setActiveId(card.id);
      setBaseline(note);
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (): Promise<void> => {
    if (!activeId || !deleteCard) return;
    if (!window.confirm(`从项目角色库删除「${cards.find((item) => item.id === activeId)?.name ?? activeId}」？`)) {
      return;
    }
    setLibraryError('');
    try {
      await deleteCard(activeId);
      const rest = cards.filter((item) => item.id !== activeId);
      setCards(rest);
      if (rest[0]) {
        setActiveId(rest[0].id);
        setNote(rest[0].note);
        setBaseline(rest[0].note);
      } else {
        setActiveId(null);
        setNote(BLANK_NOTE);
        setBaseline('');
      }
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : String(error));
    }
  };

  const exportCard = (): void => {
    try {
      const card = createCharacterCard(note, { ...(activeId ? { id: activeId } : {}), now: Date.now() });
      const payload = JSON.stringify(
        {
          schema: CHARACTER_CARD_SCHEMA,
          card: JSON.parse(serializeCharacterCard(card)),
          profile,
          compatibility: report,
        },
        null,
        2,
      );
      const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${card.id.replace(/[^\w.-]+/g, '_')}.character.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      setLibraryError('');
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : String(error));
    }
  };

  const exportInterfaceBundle = (): void => {
    try {
      const bundle = buildCharacterApiBundle(profile, { now: Date.now() });
      const files = [
        { name: 'openapi.json', content: JSON.stringify(bundle.openapi, null, 2) },
        { name: 'mcp-tools.json', content: JSON.stringify(bundle.mcp, null, 2) },
        { name: 'interface-catalog.json', content: JSON.stringify(bundle.catalog, null, 2) },
        { name: 'README.md', content: bundle.readme },
      ];
      const bytes = buildZip(files);
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${profile.id.replace(/[^\w.-]+/g, '_') || 'character'}.api.zip`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setLibraryError('');
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : String(error));
    }
  };

  const importCard = async (file: File): Promise<void> => {
    try {
      const parsed = JSON.parse(await file.text()) as Record<string, unknown>;
      const card = parseCharacterCard(parsed['card'] ?? parsed);
      if (dirty && !window.confirm('导入会覆盖当前纪要，继续？')) return;
      setActiveId(card.id);
      setNote(card.note);
      setBaseline('');
      setLibraryError('');
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : String(error));
    }
  };

  /** 导出卡时把项目世界书嵌进 character_book；没有世界书就原样返回 */
  const attachLorebook = async (artifact: unknown): Promise<{ artifact: unknown; count: number }> => {
    if (!loadLorebook) return { artifact, count: 0 };
    const entries = await loadLorebook();
    if (entries.length === 0) return { artifact, count: 0 };
    const record = artifact as Record<string, unknown>;
    const data = { ...((record['data'] as Record<string, unknown> | undefined) ?? {}) };
    data['character_book'] = buildCharacterBook(entries);
    return { artifact: { ...record, data }, count: entries.length };
  };

  /** 导入卡时把卡内 character_book 并进项目世界书 */
  const mergeCardLorebook = async (card: unknown): Promise<string> => {
    if (!onImportLorebook) return '';
    const book = characterBookFromCard(card);
    if (!book) return '';
    try {
      return await onImportLorebook(book.entries);
    } catch (error) {
      return `世界书导入失败：${error instanceof Error ? error.message : String(error)}`;
    }
  };

  /** 选一张 PNG 立绘，把当前角色卡写进图里（ccv3 + 兼容 chara） */
  const exportPngCard = async (file: File): Promise<void> => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const v3 = await attachLorebook(compileCharacterTarget(profile, 'sillytavern.v3').artifact);
      const v2 = await attachLorebook(compileCharacterTarget(profile, 'sillytavern.v2').artifact);
      const output = writeCharacterCardToPng(bytes, v3.artifact, { legacyCard: v2.artifact });
      const url = URL.createObjectURL(new Blob([new Uint8Array(output)], { type: 'image/png' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${profile.id.replace(/^character\./, '')}.card.png`;
      anchor.click();
      URL.revokeObjectURL(url);
      setLibraryError('');
      setPngSummary(
        `已写入 ccv3 + chara：${describeCharacterCardPng(readCharacterCardFromPng(output))}${v3.count > 0 ? ` · 世界书 ${v3.count} 条` : ''}`,
      );
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : String(error));
    }
  };

  const importPngCard = async (file: File): Promise<void> => {
    try {
      const read = readCharacterCardFromPng(new Uint8Array(await file.arrayBuffer()));
      const imported = noteFromCharacterCard(read.card);
      const nextNote = imported.note;
      if (dirty && !window.confirm('导入会覆盖当前纪要，继续？')) return;
      if (saveCard) {
        const saved = await saveCard(nextNote);
        setCards((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)]);
        setActiveId(saved.id);
        setNote(saved.note);
        setBaseline(saved.note);
      } else {
        setNote(nextNote);
        setBaseline('');
      }
      setLibraryError('');
      const bookNote = await mergeCardLorebook(read.card);
      setPngSummary(
        `已读入 ${describeCharacterCardPng(read)} · 映射 ${imported.mapped.length} 字段${imported.unmapped.length > 0 ? ` · ${imported.unmapped.length} 条留在扩展` : ''}${bookNote ? ` · ${bookNote}` : ''}`,
      );
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : String(error));
    }
  };

  /** 选一张 PNG 立绘，打成 CHARX：card.json + assets/，资源用 embeded:// 引用 */
  const exportCharx = async (file: File): Promise<void> => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const name = file.name && /\.png$/i.test(file.name) ? file.name : 'avatar.png';
      const base = compileCharacterTarget(profile, 'sillytavern.v3').artifact as Record<string, unknown>;
      const data = { ...(base['data'] as Record<string, unknown>) };
      const bookEntries = loadLorebook ? await loadLorebook() : [];
      if (bookEntries.length > 0) data['character_book'] = buildCharacterBook(bookEntries);
      const existing = Array.isArray(data['assets']) ? (data['assets'] as Array<Record<string, unknown>>) : [];
      const remote = existing.filter((asset) => typeof asset['uri'] === 'string' && !String(asset['uri']).startsWith('embeded://'));
      data['assets'] = [
        { type: 'image', uri: charxAssetUri(name), name: 'avatar', ext: 'png' },
        ...remote,
      ];
      const output = buildCharx({ ...base, data }, [{ name, mime: 'image/png', bytes }]);
      const url = URL.createObjectURL(new Blob([new Uint8Array(output)], { type: 'application/zip' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${profile.id.replace(/^character\./, '')}.charx`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setLibraryError('');
      setPngSummary(
        `CHARX 已打包：card.json + assets/${safeAssetName(name)}（1 张图，${(output.length / 1024).toFixed(1)} KB）${bookEntries.length > 0 ? ` · 世界书 ${bookEntries.length} 条` : ''}`,
      );
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : String(error));
    }
  };

  const importCharx = async (file: File): Promise<void> => {
    try {
      const pkg = await readCharx(new Uint8Array(await file.arrayBuffer()));
      const imported = noteFromCharacterCard(pkg.card);
      const nextNote = imported.note;
      if (dirty && !window.confirm('导入会覆盖当前纪要，继续？')) return;
      if (saveCard) {
        const saved = await saveCard(nextNote);
        setCards((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)]);
        setActiveId(saved.id);
        setNote(saved.note);
        setBaseline(saved.note);
      } else {
        setNote(nextNote);
        setBaseline('');
      }
      setLibraryError('');
      const bookNote = await mergeCardLorebook(pkg.card);
      setPngSummary(
        `已读入 CHARX：${imported.name} · 资源 ${pkg.assets.length} 个${pkg.missing.length > 0 ? ` · 缺 ${pkg.missing.length} 个` : ''} · 映射 ${imported.mapped.length} 字段${bookNote ? ` · ${bookNote}` : ''}`,
      );
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : String(error));
    }
  };

  const insertFunctionWorkflow = (): void => {
    const target = profile.functions.find((item) => item.id === bindingTarget);
    const binding = target ? bindingFor(target.id) : undefined;
    if (!target || !binding?.enabled || !onInsertFunctionWorkflow) return;
    const fragment = buildCharacterFunctionFragment({
      note,
      functionId: target.id,
      profileId: profile.id,
      name: `${profile.identity.name || profile.displayName} · ${target.name}`,
      idPrefix: profile.id.replace(/^character\./, 'char_'),
    });
    onInsertFunctionWorkflow(fragment);
    onClose();
  };

  const parallelSelected = profile.functions.filter(
    (item) => parallelIds.includes(item.id) && bindingFor(item.id)?.enabled,
  );

  const toggleParallel = (functionId: string): void => {
    setParallelIds((prev) =>
      prev.includes(functionId)
        ? prev.filter((item) => item !== functionId)
        : [...prev, functionId],
    );
  };

  const insertParallelWorkflow = (): void => {
    if (!onInsertFunctionWorkflow || parallelSelected.length < 2) return;
    const fragment = buildCharacterFunctionGroupFragment({
      note,
      profileId: profile.id,
      calls: parallelSelected.map((item) => ({ functionId: item.id })),
      name: `${profile.identity.name || profile.displayName} · 并行 ${parallelSelected.length} 路`,
      idPrefix: `${profile.id.replace(/^character\./, 'char_')}_group`,
    });
    onInsertFunctionWorkflow(fragment);
    onClose();
  };

  const insertChainWorkflow = (): void => {
    if (!onInsertFunctionWorkflow || parallelSelected.length < 2) return;
    const fragment = buildCharacterFunctionChainFragment({
      note,
      profileId: profile.id,
      calls: parallelSelected.map((item) => ({ functionId: item.id })),
      name: `${profile.identity.name || profile.displayName} · 串行 ${parallelSelected.length} 步`,
      idPrefix: `${profile.id.replace(/^character\./, 'char_')}_chain`,
    });
    onInsertFunctionWorkflow(fragment);
    onClose();
  };

  const bindingFunction = profile.functions.find((item) => item.id === bindingTarget);

  return (
    <section className="character-panel" role="dialog" aria-label="角色卡设计纪要与工作流对接">
      <header className="character-head">
        <div>
          <span className="character-kicker">CHARACTER CONTRACT</span>
          <h2>角色卡设计纪要与工作流对接</h2>
          <p>自由书写纪要，编译到固定槽位；工作流只吃 CharacterProfile 与目标契约。</p>
        </div>
        <button className="character-close" onClick={onClose}>关闭</button>
      </header>

      <div className="character-library-bar">
        <span className="character-library-label">项目角色库 · {cards.length}</span>
        <select
          className="character-library-select"
          value={activeId ?? ''}
          onChange={(event) => {
            if (event.target.value) chooseCard(event.target.value);
          }}
        >
          <option value="">{activeId ? '— 选择角色 —' : '未保存的新角色'}</option>
          {cards.map((card) => (
            <option value={card.id} key={card.id}>
              {card.name}
            </option>
          ))}
        </select>
        <button className="ghost" onClick={newCard}>新建</button>
        <button className="ghost" disabled={!saveCard || saving || !dirty} onClick={() => void save()}>
          {saving ? '保存中…' : '保存到项目'}
        </button>
        <button className="ghost" onClick={() => fileInput.current?.click()}>导入</button>
        <button className="ghost" onClick={exportCard}>导出契约</button>
        <button
          className="ghost"
          title="选一张 PNG 立绘，把当前角色卡写进图里"
          onClick={() => pngExportInput.current?.click()}
        >
          导出 PNG 卡
        </button>
        <button
          className="ghost"
          title="读入带 chara / ccv3 文本块的角色卡 PNG"
          onClick={() => pngImportInput.current?.click()}
        >
          导入 PNG 卡
        </button>
        <button
          className="ghost"
          title="选一张 PNG 立绘，打成 CHARX：card.json + assets/，资源用 embeded:// 引用"
          onClick={() => charxExportInput.current?.click()}
        >
          导出 CHARX
        </button>
        <button
          className="ghost"
          title="读入 CHARX / .charx 压缩包（card.json 在根）"
          onClick={() => charxImportInput.current?.click()}
        >
          导入 CHARX
        </button>
        <button
          className="ghost"
          disabled={profile.functions.length === 0}
          title={profile.functions.length === 0 ? '先在纪要里声明可调用功能' : '导出 OpenAPI / MCP / 接口清单 ZIP'}
          onClick={exportInterfaceBundle}
        >
          导出接口包
        </button>
        <button className="ghost" disabled={!activeId || !deleteCard} onClick={() => void remove()}>
          删除
        </button>
        <span className={`character-library-state ${dirty ? 'dirty' : 'clean'}`}>
          {dirty ? '● 未保存' : '已保存'}
        </span>
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void importCard(file);
            event.target.value = '';
          }}
        />
        <input
          ref={pngExportInput}
          type="file"
          accept="image/png,.png"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void exportPngCard(file);
            event.target.value = '';
          }}
        />
        <input
          ref={pngImportInput}
          type="file"
          accept="image/png,.png"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void importPngCard(file);
            event.target.value = '';
          }}
        />
        <input
          ref={charxExportInput}
          type="file"
          accept="image/png,.png"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void exportCharx(file);
            event.target.value = '';
          }}
        />
        <input
          ref={charxImportInput}
          type="file"
          accept=".charx,application/zip,application/x-zip-compressed"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void importCharx(file);
            event.target.value = '';
          }}
        />
      </div>
      {libraryError && <div className="character-library-error">{libraryError}</div>}
      {pngSummary && <div className="character-library-hint">{pngSummary}</div>}

      <div className="character-body">
        <div className="character-note-pane">
          <div className="character-pane-label">
            <span>设计纪要</span>
            <span>Markdown · 固定章节锚点</span>
          </div>
          <textarea
            className="character-note"
            value={note}
            spellCheck={false}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className="character-note-foot">
            已识别 {compile.mappedSections.length} 节 · 未归类 {compile.unmappedSections.length} 节
          </div>
        </div>

        <div className="character-result">
          <div className="character-profile-line">
            <span className={`character-state ${report.overall}`}>{statusLabel(report)}</span>
            <b>{profile.identity.name || profile.displayName}</b>
            <span>{profile.id}</span>
            <span>{profile.tags.join(' / ') || '无标签'}</span>
          </div>

          <div className="character-targets">
            {report.targets.map((target) => (
              <div className={`character-target ${target.ready ? 'ready' : 'blocked'}`} key={target.targetId}>
                <div className="character-target-top">
                  <b>{target.label}</b>
                  <span>{target.ready ? 'READY' : 'BLOCKED'}</span>
                </div>
                <div className="character-target-meta">
                  {target.targetId} · {target.score}/100
                </div>
                {target.missingRequired.length > 0 && (
                  <div className="character-missing">缺关键槽：{target.missingRequired.join(', ')}</div>
                )}
                {target.missingOptional.length > 0 && (
                  <div className="character-missing soft">可选槽为空：{target.missingOptional.join(', ')}</div>
                )}
                {target.warnings.length > 0 && (
                  <div className="character-missing soft">{target.warnings.slice(0, 3).join('；')}</div>
                )}
                {target.compiled && (
                  <details>
                    <summary>查看契约</summary>
                    <pre>{JSON.stringify(target.compiled.artifact, null, 2).slice(0, 2400)}</pre>
                  </details>
                )}
              </div>
            ))}
          </div>

          <div className="character-mapping">
            <div className="character-pane-label">
              <span>编译结果</span>
              <span>槽位 / 章节 / 警告</span>
            </div>
            <div className="character-slot-grid">
              <div><small>人格特质</small><b>{profile.persona.traits.join('、') || '—'}</b></div>
              <div><small>语言指纹</small><b>{profile.persona.speech.tone || '—'}</b></div>
              <div><small>场景</small><b>{profile.narrative.scenario || '—'}</b></div>
              <div><small>能力</small><b>{profile.capabilities.map((item) => item.name).join('、') || '—'}</b></div>
              <div><small>可调用功能</small><b>{profile.functions.map((item) => item.name).join('、') || '—'}</b></div>
              <div><small>接口</small><b>{profile.interfaces.map((item) => `${item.name}(${item.protocol})`).join('、') || '—'}</b></div>
              <div><small>关系</small><b>{profile.relations.map((item) => item.label).join('、') || '—'}</b></div>
              <div><small>扩展键</small><b>{Object.keys(profile.extensions).join('、') || '—'}</b></div>
            </div>
            {compile.unmappedSections.length > 0 && (
              <div className="character-note-line">
                未归类章节：{compile.unmappedSections.join('、')}（已存入 extensions.note.*，不会自动进入工作流）
              </div>
            )}
            {profile.provenance.warnings.length > 0 && (
              <div className="character-note-line warn">{profile.provenance.warnings.join(' / ')}</div>
            )}
            {compile.missingSlots.length > 0 && (
              <div className="character-note-line warn">缺关键槽：{compile.missingSlots.join(', ')}</div>
            )}
          </div>

          <div className="character-function-lab">
            <div className="character-pane-label">
              <span>函数接入 · 宿主桥</span>
              <span>{profile.functions.length} 个声明 / {bindings.filter((item) => item.profileId === profile.id).length} 条绑定</span>
            </div>
            <div className="character-parallel-bar">
              <span>片段编排：已选 {parallelSelected.length} 路</span>
              <div className="character-parallel-actions">
                <button
                  className="ghost"
                  disabled={parallelSelected.length < 2 || !onInsertFunctionWorkflow}
                  onClick={insertParallelWorkflow}
                >
                  并行
                </button>
                <button
                  className="ghost"
                  title="前一步 result 接到下一步 input，仅适合上下游参数兼容的函数"
                  disabled={parallelSelected.length < 2 || !onInsertFunctionWorkflow}
                  onClick={insertChainWorkflow}
                >
                  串行
                </button>
              </div>
            </div>
            {profile.functions.length === 0 && (
              <div className="character-function-empty">
                纪要的「## 功能」还没有 JSON 声明。先写 functions，才谈授权与执行。
              </div>
            )}
            {profile.functions.map((fn) => {
              const binding = bindingFor(fn.id);
              const interfaces = profile.interfaces.filter((item) =>
                item.functionIds.includes(fn.id),
              );
              return (
                <div className="character-function-row" key={fn.id}>
                  <div className="character-function-main">
                    <b>{fn.name}</b>
                    <small>
                      {fn.id} · {fn.sideEffect} · 权限{' '}
                      {fn.permissions.length > 0 ? fn.permissions.join(' / ') : '无'}
                    </small>
                    <small className="soft">
                      接口 {interfaces.map((item) => `${item.name}(${item.protocol})`).join('、') || '未声明'}
                    </small>
                  </div>
                  <label className="character-function-pick" title="加入并行片段">
                    <input
                      type="checkbox"
                      disabled={!binding?.enabled}
                      checked={parallelIds.includes(fn.id)}
                      onChange={() => toggleParallel(fn.id)}
                    />
                  </label>
                  <span className={`character-function-state ${binding?.enabled ? 'on' : binding ? 'off' : 'none'}`}>
                    {binding?.enabled ? `已接入 · ${binding.protocol}` : binding ? '已停用' : '未接入'}
                  </span>
                  <button className="ghost" onClick={() => openBinding(fn.id)}>
                    {binding ? '编辑' : '配置'}
                  </button>
                </div>
              );
            })}

            {bindingFunction && (
              <div className="character-function-editor">
                <div className="character-function-editor-head">
                  <b>{bindingFunction.name}</b>
                  <span>{bindingFunction.permissions.join(' / ') || '无需权限'}</span>
                </div>
                <label className="character-function-field">
                  <span>HTTP 端点（POST JSON / JSON-RPC 2.0）</span>
                  <input
                    value={bindingEndpoint}
                    placeholder="http://127.0.0.1:4319/tools/guide"
                    spellCheck={false}
                    onChange={(event) => setBindingEndpoint(event.target.value)}
                  />
                </label>
                <div className="character-function-grid">
                  <label className="character-function-field">
                    <span>协议</span>
                    <select
                      value={bindingProtocol}
                      onChange={(event) => setBindingProtocol(event.target.value as FunctionBindingProtocol)}
                    >
                      {FUNCTION_BINDING_PROTOCOLS.map((protocol) => (
                        <option key={protocol} value={protocol}>
                          {protocol}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="character-function-field">
                    <span>超时 ms</span>
                    <input
                      type="number"
                      min={1000}
                      max={120000}
                      step={500}
                      value={bindingTimeout}
                      onChange={(event) => setBindingTimeout(Number(event.target.value) || 0)}
                    />
                  </label>
                </div>
                <label className="character-function-field">
                  <span>自定义请求头（每行 Key: Value；content-type 由宿主管理）</span>
                  <textarea
                    rows={2}
                    value={bindingHeaders}
                    placeholder="x-project: graveyard"
                    spellCheck={false}
                    onChange={(event) => setBindingHeaders(event.target.value)}
                  />
                </label>
                <div className="character-function-effects">
                  <span>允许副作用</span>
                  {FUNCTION_EFFECTS.map((effect) => (
                    <label key={effect}>
                      <input
                        type="checkbox"
                        checked={bindingEffects.includes(effect)}
                        onChange={() => toggleEffect(effect)}
                      />
                      {EFFECT_LABELS[effect]}
                    </label>
                  ))}
                </div>
                <div className="character-function-effects">
                  <span>授予权限</span>
                  {bindingFunction.permissions.length === 0 && <small>该函数未声明权限</small>}
                  {bindingFunction.permissions.map((permission) => (
                    <label key={permission}>
                      <input
                        type="checkbox"
                        checked={bindingGrants.includes(permission)}
                        onChange={() => toggleGrant(permission)}
                      />
                      {permission}
                    </label>
                  ))}
                </div>
                <label className="character-function-check">
                  <input
                    type="checkbox"
                    checked={bindingEnabled}
                    onChange={(event) => setBindingEnabled(event.target.checked)}
                  />
                  启用并在工作流注册 handler
                </label>
                {bindingMessage && <div className="character-function-msg">{bindingMessage}</div>}
                <div className="character-function-actions">
                  <button
                    className="ghost"
                    disabled={!onSaveBinding || bindingSaving || bindingEndpoint.trim() === '' || bindingEffects.length === 0}
                    onClick={() => void saveBinding()}
                  >
                    {bindingSaving ? '保存中…' : '保存接入'}
                  </button>
                  <button
                    className="ghost"
                    disabled={!onInsertFunctionWorkflow || !bindingFor(bindingFunction.id)?.enabled}
                    title="生成 纪要常量 → 编译 → 函数调用 的三节点子工作流"
                    onClick={insertFunctionWorkflow}
                  >
                    插入画布
                  </button>
                  <button
                    className="ghost"
                    disabled={!onDeleteBinding || bindingSaving || !bindingFor(bindingFunction.id)}
                    onClick={() => void removeBinding()}
                  >
                    删除绑定
                  </button>
                  <button className="ghost" onClick={() => setBindingTarget(null)}>
                    收起
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
