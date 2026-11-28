/**
 * core/character-note —— 角色卡设计纪要
 *
 * 纪要是给人写的：Markdown 正文 + 少量 frontmatter + 固定章节锚点。
 * 编译器把章节映射到 CharacterProfile 的稳定槽位；没有归类的章节不会丢，
 * 会进入 extensions.note.*，但不会自动被工作流消费。
 */

import {
  characterSlug,
  defaultCharacterProfile,
  type CharacterAsset,
  type CharacterCapability,
  type CharacterFunction,
  type CharacterInterface,
  type CharacterProfile,
  type CharacterRelation,
} from './character-profile.ts';

export interface CharacterNoteSection {
  /** 归一化后的章节名，例如 identity / persona / user.custom */
  key: string;
  title: string;
  body: string;
  recognized: boolean;
}

export interface CharacterNote {
  schema: 'novel-creator/character-note@1';
  title: string;
  frontmatter: Record<string, string | string[]>;
  sections: CharacterNoteSection[];
  raw: string;
}

export interface CharacterNoteCompileReport {
  mappedSections: string[];
  unmappedSections: string[];
  missingSlots: string[];
  warnings: string[];
}

export interface CharacterNoteCompileResult {
  note: CharacterNote;
  profile: CharacterProfile;
  report: CharacterNoteCompileReport;
}

export interface CharacterNoteCompileOptions {
  id?: string | undefined;
  now?: number | undefined;
  defaultKind?: CharacterProfile['kind'] | undefined;
}

const SECTION_ALIASES: Array<{ key: string; words: string[] }> = [
  { key: 'identity', words: ['身份', '基本信息', '角色身份', 'identity'] },
  { key: 'persona', words: ['性格', '人设', '人格', 'persona'] },
  { key: 'speech', words: ['语言', '口吻', '说话', '语言指纹', 'speech'] },
  { key: 'narrative', words: ['叙事', '场景', '故事', 'narrative'] },
  { key: 'knowledge', words: ['知识', '世界', '设定边界', 'knowledge'] },
  { key: 'relations', words: ['关系', '人物关系', 'relations'] },
  { key: 'capabilities', words: ['能力', '技能', 'capabilities'] },
  { key: 'functions', words: ['功能', '可调用', '函数', 'functions', 'tools', '工具'] },
  { key: 'interfaces', words: ['接口', '协议', 'interface', 'api'] },
  { key: 'production', words: ['形象', '素材', '声音', '外观', 'production'] },
  { key: 'policy', words: ['约束', '提示词', '规则', 'policy', '系统提示'] },
  { key: 'extensions', words: ['扩展', '自定义', 'extensions'] },
];

function normalizeHeading(value: string): string {
  return value
    .trim()
    .replace(/^[\d一二三四五六七八九十]+[.、)．]\s*/, '')
    .replace(/^第[一二三四五六七八九十]+[章节]\s*/, '')
    .trim();
}

function sectionKey(title: string): { key: string; recognized: boolean } {
  const text = normalizeHeading(title).toLowerCase();
  for (const alias of SECTION_ALIASES) {
    if (alias.words.some((word) => text.includes(word.toLowerCase()))) {
      return { key: alias.key, recognized: true };
    }
  }
  return { key: `user.${characterSlug(normalizeHeading(title))}`, recognized: false };
}

function parseScalar(value: string): string | string[] {
  const trimmed = value.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed
      .slice(1, -1)
      .split(',')
      .map((item) => item.trim().replace(/^['"]|['"]$/g, ''))
      .filter(Boolean);
  }
  return trimmed.replace(/^['"]|['"]$/g, '');
}

function parseFrontmatter(text: string): { frontmatter: Record<string, string | string[]>; body: string } {
  if (!text.startsWith('---')) return { frontmatter: {}, body: text };
  const end = text.indexOf('\n---', 3);
  if (end === -1) return { frontmatter: {}, body: text };
  const header = text.slice(3, end).trim();
  const body = text.slice(end + 4).replace(/^\r?\n/, '');
  const frontmatter: Record<string, string | string[]> = {};
  for (const line of header.split(/\r?\n/)) {
    const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line.trim());
    if (!match) continue;
    frontmatter[match[1]!] = parseScalar(match[2] ?? '');
  }
  return { frontmatter, body };
}

function splitSections(text: string): { title: string; body: string }[] {
  const lines = text.split(/\r?\n/);
  const sections: { title: string; body: string }[] = [];
  let current: { title: string; body: string[] } | null = null;
  let title = '';
  const preamble: string[] = [];
  for (const line of lines) {
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      if (heading[1] === '#') {
        title = heading[2]!.trim();
        continue;
      }
      if (current) sections.push({ title: current.title, body: current.body.join('\n').trim() });
      current = { title: heading[2]!.trim(), body: [] };
      continue;
    }
    if (current) current.body.push(line);
    else preamble.push(line);
  }
  if (current) sections.push({ title: current.title, body: current.body.join('\n').trim() });
  if (sections.length === 0) {
    sections.push({ title: '正文', body: preamble.join('\n').trim() });
  } else if (preamble.join('\n').trim()) {
    sections.unshift({ title: '概述', body: preamble.join('\n').trim() });
  }
  return sections;
}

export function parseCharacterNote(markdown: string): CharacterNote {
  const { frontmatter, body } = parseFrontmatter(markdown);
  const h1 = /^#\s+(.+)$/m.exec(body)?.[1]?.trim() ?? '';
  const sections = splitSections(body).map((section) => {
    const key = sectionKey(section.title);
    return { key: key.key, title: section.title, body: section.body, recognized: key.recognized };
  });
  const title = fmStringText(frontmatter['name']) || h1 || '未命名角色';
  return {
    schema: 'novel-creator/character-note@1',
    title: normalizeHeading(title),
    frontmatter,
    sections,
    raw: markdown,
  };
}

function fmStringText(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value : Array.isArray(value) ? value.join(', ') : '';
}

function fmString(note: CharacterNote, key: string): string {
  const value = note.frontmatter[key];
  return typeof value === 'string' ? value : Array.isArray(value) ? value.join(', ') : '';
}

function fmArray(note: CharacterNote, key: string): string[] {
  const value = note.frontmatter[key];
  if (Array.isArray(value)) return value;
  return typeof value === 'string' && value.trim()
    ? value.split(/[,，、;；]+/).map((item) => item.trim()).filter(Boolean)
    : [];
}

function firstParagraph(text: string): string {
  return text.split(/\n\s*\n/)[0]?.trim() ?? '';
}

function bullets(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => /^\s*(?:[-*+]|\d+[.、)])\s+(.+)$/.exec(line)?.[1]?.trim() ?? '')
    .filter(Boolean);
}

function labelled(text: string, labels: string[]): string {
  const escaped = labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const match = new RegExp(`^\\s*(?:${escaped})\\s*[:：]\\s*(.+)$`, 'm').exec(text);
  return match?.[1]?.trim() ?? '';
}

function labelledBlock(text: string, labels: string[]): string {
  const escaped = labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const match = new RegExp(`^\\s*(?:${escaped})\\s*[:：]\\s*(.*)$`, 'm').exec(text);
  if (!match) return '';
  if (match[1]?.trim()) return match[1].trim();
  const after = text.slice((match.index ?? 0) + match[0].length).replace(/^\r?\n/, '');
  return firstParagraph(after);
}

function codeBlocks(text: string): string[] {
  const blocks: string[] = [];
  for (const match of text.matchAll(/```(?:json|yaml|yml)?\s*\n([\s\S]*?)```/g)) {
    if (match[1]?.trim()) blocks.push(match[1].trim());
  }
  return blocks;
}

function parseBulletKeyValue(text: string): Array<{ key: string; value: string }> {
  return bullets(text)
    .map((item) => {
      const match = /^(.+?)[：:]\s*(.*)$/.exec(item);
      return match ? { key: match[1]!.trim(), value: match[2]!.trim() } : { key: item.trim(), value: '' };
    })
    .filter((item) => item.key);
}

function parseRelations(text: string): CharacterRelation[] {
  return parseBulletKeyValue(text).map((item) => ({
    targetId: characterSlug(item.key),
    kind: item.value || 'related',
    label: item.key,
    notes: '',
  }));
}

function parseCapabilities(text: string): CharacterCapability[] {
  return parseBulletKeyValue(text).map((item) => ({
    id: characterSlug(item.key),
    name: item.key,
    description: item.value,
    tags: [],
    inputModes: [],
    outputModes: [],
    examples: [],
  }));
}

const OBJECT_SCHEMA = (): Record<string, unknown> => ({
  type: 'object',
  properties: {},
  additionalProperties: true,
});

function parseFunctionDefinitions(text: string): CharacterFunction[] {
  const raw: unknown[] = [];
  for (const block of codeBlocks(text)) {
    try {
      const parsed = JSON.parse(block) as unknown;
      if (Array.isArray(parsed)) raw.push(...parsed);
      else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>)['functions'])) {
        raw.push(...((parsed as Record<string, unknown>)['functions'] as unknown[]));
      }
    } catch {
      // 非 JSON 块交给下面的 bullet 解析
    }
  }
  if (raw.length > 0) {
    return raw
      .map((item) => {
        const fn = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
        const name = typeof fn['name'] === 'string' ? fn['name'] : '';
        const schema = fn['inputSchema'];
        const output = fn['outputSchema'];
        return {
          id: typeof fn['id'] === 'string' && fn['id'] ? fn['id'] : characterSlug(name),
          name,
          description: typeof fn['description'] === 'string' ? fn['description'] : '',
          inputSchema:
            schema && typeof schema === 'object' && !Array.isArray(schema)
              ? (schema as Record<string, unknown>)
              : OBJECT_SCHEMA(),
          outputSchema:
            output && typeof output === 'object' && !Array.isArray(output)
              ? (output as Record<string, unknown>)
              : OBJECT_SCHEMA(),
          permissions: Array.isArray(fn['permissions'])
            ? fn['permissions'].map(String).filter(Boolean)
            : typeof fn['permissions'] === 'string'
              ? fn['permissions'].split(/[,，、;；]+/).filter(Boolean)
              : [],
          sideEffect:
            fn['sideEffect'] === 'read' ||
            fn['sideEffect'] === 'write' ||
            fn['sideEffect'] === 'external'
              ? (fn['sideEffect'] as CharacterFunction['sideEffect'])
              : ('none' as const),
          tags: Array.isArray(fn['tags']) ? fn['tags'].map(String).filter(Boolean) : [],
        };
      })
      .filter((item) => item.name);
  }
  return parseBulletKeyValue(text).map((item) => ({
    id: characterSlug(item.key),
    name: item.key,
    description: item.value,
    inputSchema: OBJECT_SCHEMA(),
    outputSchema: OBJECT_SCHEMA(),
    permissions: [],
    sideEffect: 'none',
    tags: [],
  }));
}

function parseInterfaceDefinitions(text: string): CharacterInterface[] {
  const raw: unknown[] = [];
  for (const block of codeBlocks(text)) {
    try {
      const parsed = JSON.parse(block) as unknown;
      if (Array.isArray(parsed)) raw.push(...parsed);
      else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>)['interfaces'])) {
        raw.push(...((parsed as Record<string, unknown>)['interfaces'] as unknown[]));
      }
    } catch {
      // 忽略非 JSON 块
    }
  }
  if (raw.length > 0) {
    return raw
      .map((item) => {
        const iface = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
        const name = typeof iface['name'] === 'string' ? iface['name'] : '';
        const protocol = iface['protocol'];
        return {
          id: typeof iface['id'] === 'string' && iface['id'] ? iface['id'] : characterSlug(name),
          name,
          protocol:
            protocol === 'workflow.port' ||
            protocol === 'openai.tools' ||
            protocol === 'a2a' ||
            protocol === 'mcp' ||
            protocol === 'sillytavern' ||
            protocol === 'custom'
              ? (protocol as CharacterInterface['protocol'])
              : ('workflow.port' as const),
          endpoint: typeof iface['endpoint'] === 'string' ? iface['endpoint'] : '',
          functionIds: Array.isArray(iface['functionIds'])
            ? iface['functionIds'].map(String).filter(Boolean)
            : typeof iface['functionIds'] === 'string'
              ? iface['functionIds'].split(/[,，、;；]+/).map((part) => part.trim()).filter(Boolean)
              : [],
          description: typeof iface['description'] === 'string' ? iface['description'] : '',
        };
      })
      .filter((item) => item.name);
  }
  return parseBulletKeyValue(text).map((item) => ({
    id: characterSlug(item.key),
    name: item.key,
    protocol: 'workflow.port' as const,
    endpoint: '',
    functionIds: [],
    description: item.value,
  }));
}

function parseAssets(text: string): CharacterAsset[] {
  const urls = [...text.matchAll(/https?:\/\/[^\s)]+/g)].map((match) => match[0]);
  return urls.map((url, index) => ({
    id: `asset-${index + 1}`,
    type: /\.(mp3|wav|ogg|m4a)(?:[?#]|$)/i.test(url) ? 'audio' : /\.(mp4|webm)(?:[?#]|$)/i.test(url) ? 'video' : 'image',
    role: 'other',
    url,
    name: '',
    mime: '',
  }));
}

export function compileCharacterNote(
  markdown: string,
  options: CharacterNoteCompileOptions = {},
): CharacterNoteCompileResult {
  const note = parseCharacterNote(markdown);
  const now = options.now ?? Date.now();
  const noteTitle = note.title === '未命名角色' ? '' : note.title;
  const explicitName = fmString(note, 'name') || noteTitle;
  const displayName = explicitName || '未命名角色';
  const id = options.id || fmString(note, 'id') || `character.${characterSlug(displayName)}`;
  const kindValue = fmString(note, 'kind');
  const statusValue = fmString(note, 'status');
  const kind: CharacterProfile['kind'] = ['character', 'agent', 'narrator', 'tool', 'ensemble'].includes(kindValue)
    ? (kindValue as CharacterProfile['kind'])
    : options.defaultKind || 'character';
  const status: CharacterProfile['status'] = ['draft', 'active', 'archived'].includes(statusValue)
    ? (statusValue as CharacterProfile['status'])
    : 'draft';
  const profile = defaultCharacterProfile({
    id,
    displayName,
    kind,
    status,
    tags: fmArray(note, 'tags'),
    identity: { name: explicitName, aliases: fmArray(note, 'aliases') },
    provenance: {
      sourceNoteId: id,
      createdAt: now,
      updatedAt: now,
      creatorNotes: fmString(note, 'creator_notes'),
    },
  });
  const mappedSections: string[] = [];
  const unmappedSections: string[] = [];
  const warnings: string[] = [];

  for (const section of note.sections) {
    if (!section.recognized) {
      unmappedSections.push(section.title);
      profile.extensions[`note.${section.key}`] = section.body;
      continue;
    }
    mappedSections.push(section.title);
    const body = section.body.trim();
    switch (section.key) {
      case 'identity': {
        profile.identity.name = labelled(body, ['姓名', '名字', 'name']) || profile.identity.name;
        profile.displayName = profile.identity.name;
        profile.identity.aliases = fmArray(note, 'aliases').concat(
          labelled(body, ['别名', '昵称', 'aliases']) ? [labelled(body, ['别名', '昵称', 'aliases'])] : [],
        );
        profile.identity.age = labelled(body, ['年龄', 'age']);
        profile.identity.gender = labelled(body, ['性别', 'gender']);
        profile.identity.roles = labelled(body, ['身份', '角色', 'role']) ? [labelled(body, ['身份', '角色', 'role'])] : [];
        profile.identity.summary = labelledBlock(body, ['概述', '简介', 'summary']) || firstParagraph(body);
        break;
      }
      case 'persona': {
        profile.persona.summary = labelledBlock(body, ['概述', '简介', 'summary']) || firstParagraph(body);
        const list = bullets(body);
        if (list.length > 0) profile.persona.traits = list;
        else profile.persona.traits = labelled(body, ['性格', '特质', 'traits']).split(/[,，、;；\n]+/).filter(Boolean);
        profile.persona.values = labelled(body, ['价值观', 'values']).split(/[,，、;；\n]+/).filter(Boolean);
        profile.persona.fears = labelled(body, ['恐惧', 'fears']).split(/[,，、;；\n]+/).filter(Boolean);
        profile.persona.taboos = labelled(body, ['禁忌', 'taboos']).split(/[,，、;；\n]+/).filter(Boolean);
        profile.persona.speech.tone = labelled(body, ['语气', '口吻', 'tone']);
        profile.persona.speech.tics = labelled(body, ['口癖', '语言指纹', 'tics']).split(/[,，、;；\n]+/).filter(Boolean);
        profile.persona.speech.register = labelled(body, ['语域', 'register']);
        break;
      }
      case 'speech': {
        profile.persona.speech.tone = labelled(body, ['语气', '口吻', 'tone']) || firstParagraph(body);
        profile.persona.speech.tics = labelled(body, ['口癖', '语言指纹', 'tics']).split(/[,，、;；\n]+/).filter(Boolean);
        profile.persona.speech.register = labelled(body, ['语域', 'register']);
        const speechExamples = codeBlocks(body);
        if (speechExamples.length > 0) profile.persona.speech.examples = speechExamples;
        break;
      }
      case 'narrative': {
        profile.narrative.role = labelled(body, ['叙事角色', '功能', 'role']);
        profile.narrative.scenario = labelledBlock(body, ['场景', '情境', 'scenario']) || firstParagraph(body);
        const greetings = labelledBlock(body, ['开场白', '第一句话', 'greeting']);
        if (greetings) profile.narrative.greetings = [greetings];
        const example = codeBlocks(body);
        if (example.length > 0) profile.narrative.examples = example;
        break;
      }
      case 'knowledge': {
        profile.knowledge.facts = bullets(body);
        profile.knowledge.boundaries = labelled(body, ['边界', '不知道', 'boundaries']).split(/[,，、;；\n]+/).filter(Boolean);
        profile.knowledge.worldbookRefs = labelled(body, ['世界书', 'worldbook', 'lorebook']).split(/[,，、;；\n]+/).filter(Boolean);
        break;
      }
      case 'relations':
        profile.relations = parseRelations(body);
        break;
      case 'capabilities':
        profile.capabilities = parseCapabilities(body);
        break;
      case 'functions':
        profile.functions = parseFunctionDefinitions(body);
        break;
      case 'interfaces': {
        const interfaces = parseInterfaceDefinitions(body);
        const fallbackIds = profile.functions.map((fn) => fn.id);
        profile.interfaces = interfaces.map((iface) => ({
          ...iface,
          functionIds: iface.functionIds.length > 0 ? iface.functionIds : fallbackIds,
        }));
        break;
      }
      case 'production': {
        profile.production.appearance = labelledBlock(body, ['外形', '形象', 'appearance']) || firstParagraph(body);
        profile.production.visualPrompt = labelledBlock(body, ['画面提示', '视觉提示', 'visual', 'prompt']);
        profile.production.voice.voiceId = labelled(body, ['音色', 'voice', 'voiceId']);
        profile.production.voice.provider = labelled(body, ['音色提供方', 'provider']);
        profile.production.assets = parseAssets(body);
        break;
      }
      case 'policy': {
        const blocks = codeBlocks(body);
        profile.policy.systemPrompt = blocks[0] || labelledBlock(body, ['系统提示', 'system_prompt', '规则']) || body;
        profile.policy.postHistoryInstructions = labelledBlock(body, ['历史后指令', 'post_history', 'postHistory']);
        profile.policy.language = labelled(body, ['语言', 'language']) || profile.policy.language;
        profile.policy.forbidden = labelled(body, ['禁语', '禁止', 'forbidden']).split(/[,，、;；\n]+/).filter(Boolean);
        break;
      }
      case 'extensions': {
        const blocks = codeBlocks(body);
        let parsed = false;
        for (const block of blocks) {
          try {
            const value = JSON.parse(block) as unknown;
            if (value && typeof value === 'object' && !Array.isArray(value)) {
              Object.assign(profile.extensions, value as Record<string, unknown>);
              parsed = true;
            }
          } catch {
            warnings.push(`扩展章节中的 JSON 无法解析：${block.slice(0, 24)}…`);
          }
        }
        if (!parsed) {
          profile.extensions['note.extensions'] = body;
        }
        break;
      }
      default:
        unmappedSections.push(section.title);
        profile.extensions[`note.${section.key}`] = body;
    }
  }

  if (!profile.identity.name.trim()) {
    warnings.push('纪要没有明确姓名，identity.name 保持为空，目标契约会被阻断');
  }
  const allFunctionIds = profile.functions.map((fn) => fn.id);
  profile.interfaces = profile.interfaces.map((iface) =>
    iface.functionIds.length > 0 ? iface : { ...iface, functionIds: allFunctionIds },
  );
  if (profile.narrative.greetings.length === 0 && fmString(note, 'first_mes')) {
    profile.narrative.greetings = [fmString(note, 'first_mes')];
  }
  if (fmString(note, 'scenario')) profile.narrative.scenario = fmString(note, 'scenario');
  if (fmString(note, 'system_prompt')) profile.policy.systemPrompt = fmString(note, 'system_prompt');
  if (fmString(note, 'creator_notes')) profile.provenance.creatorNotes = fmString(note, 'creator_notes');
  profile.provenance.sourceSections = note.sections.map((section) => section.title);
  profile.provenance.warnings = warnings;
  profile.provenance.updatedAt = now;

  const missingSlots: string[] = [];
  if (!profile.identity.name.trim()) missingSlots.push('identity.name');
  if (profile.persona.traits.length === 0 && !profile.persona.summary) missingSlots.push('persona.traits');
  if (!profile.narrative.scenario && profile.narrative.greetings.length === 0) missingSlots.push('narrative.scenario');

  return {
    note,
    profile,
    report: { mappedSections, unmappedSections, missingSlots, warnings },
  };
}
