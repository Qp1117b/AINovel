/**
 * core/character-profile —— 角色设计纪要的规范中间层
 *
 * 设计纪要可以自由写，但工作流不能直接吃自由文本。这里把角色的稳定语义
 * 收敛成固定槽位 + 命名空间扩展；所有目标（SillyTavern 卡、AgentManifest、
 * 生图/配音/游戏）都从这一层投影。
 */

export type CharacterKind = 'character' | 'agent' | 'narrator' | 'tool' | 'ensemble';
export type CharacterStatus = 'draft' | 'active' | 'archived';

export const CHARACTER_SLOTS = [
  'identity.name',
  'identity.summary',
  'identity.aliases',
  'persona.summary',
  'persona.traits',
  'persona.values',
  'persona.fears',
  'persona.taboos',
  'persona.speech.tone',
  'persona.speech.tics',
  'persona.speech.register',
  'persona.speech.examples',
  'narrative.role',
  'narrative.scenario',
  'narrative.greetings',
  'narrative.examples',
  'knowledge.facts',
  'knowledge.boundaries',
  'knowledge.worldbookRefs',
  'relations',
  'capabilities.skills',
  'functions',
  'interfaces',
  'production.appearance',
  'production.visualPrompt',
  'production.voice',
  'production.assets',
  'policy.systemPrompt',
  'policy.postHistoryInstructions',
  'policy.language',
  'policy.forbidden',
] as const;

export type CharacterSlot = (typeof CHARACTER_SLOTS)[number] | `extensions.${string}`;

export interface CharacterIdentity {
  name: string;
  aliases: string[];
  age: string;
  gender: string;
  roles: string[];
  summary: string;
}

export interface CharacterSpeech {
  tone: string;
  tics: string[];
  register: string;
  examples: string[];
}

export interface CharacterPersona {
  summary: string;
  traits: string[];
  values: string[];
  fears: string[];
  taboos: string[];
  speech: CharacterSpeech;
}

export interface CharacterNarrative {
  role: string;
  scenario: string;
  greetings: string[];
  examples: string[];
}

export interface CharacterKnowledge {
  facts: string[];
  boundaries: string[];
  worldbookRefs: string[];
}

export interface CharacterRelation {
  targetId: string;
  kind: string;
  label: string;
  notes: string;
}

export interface CharacterCapability {
  id: string;
  name: string;
  description: string;
  tags: string[];
  inputModes: string[];
  outputModes: string[];
  examples: string[];
}

export type CharacterFunctionEffect = 'none' | 'read' | 'write' | 'external';

/**
 * 可被工作流/Agent 真正调用的功能。和 capabilities 的区别：
 * capabilities 是“角色会什么”，functions 是“外部能以什么参数调用、会有什么副作用”。
 */
export interface CharacterFunction {
  id: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  permissions: string[];
  sideEffect: CharacterFunctionEffect;
  tags: string[];
}

export type CharacterInterfaceProtocol =
  | 'workflow.port'
  | 'openai.tools'
  | 'a2a'
  | 'mcp'
  | 'sillytavern'
  | 'custom';

/** 功能暴露方式。接口只引用 function id，不复制 schema。 */
export interface CharacterInterface {
  id: string;
  name: string;
  protocol: CharacterInterfaceProtocol;
  endpoint: string;
  functionIds: string[];
  description: string;
}

export interface CharacterVoice {
  provider: string;
  voiceId: string;
  speed: number;
  emotion: string;
}

export interface CharacterAsset {
  id: string;
  type: 'image' | 'audio' | 'video' | 'file';
  role: string;
  url: string;
  name: string;
  mime: string;
}

export interface CharacterProduction {
  appearance: string;
  visualPrompt: string;
  voice: CharacterVoice;
  assets: CharacterAsset[];
  modelPolicy: {
    model: string;
    temperature: number;
    maxTokens: number;
  };
}

export interface CharacterPolicy {
  systemPrompt: string;
  postHistoryInstructions: string;
  language: string;
  maxTokens: number;
  forbidden: string[];
}

export interface CharacterProvenance {
  sourceNoteId: string;
  sourceSections: string[];
  warnings: string[];
  creatorNotes: string;
  createdAt: number;
  updatedAt: number;
}

export interface CharacterProfile {
  schema: 'novel-creator/character-profile@2';
  id: string;
  version: string;
  displayName: string;
  kind: CharacterKind;
  status: CharacterStatus;
  tags: string[];
  identity: CharacterIdentity;
  persona: CharacterPersona;
  narrative: CharacterNarrative;
  knowledge: CharacterKnowledge;
  relations: CharacterRelation[];
  capabilities: CharacterCapability[];
  functions: CharacterFunction[];
  interfaces: CharacterInterface[];
  production: CharacterProduction;
  policy: CharacterPolicy;
  extensions: Record<string, unknown>;
  provenance: CharacterProvenance;
}

export interface CharacterImportResult {
  profile: CharacterProfile;
  detectedSpec: 'chara_card_v1' | 'chara_card_v2' | 'chara_card_v3';
  warnings: string[];
}

type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends Array<infer U> ? U[] : T[K] extends object ? DeepPartial<T[K]> : T[K];
};

export type CharacterProfileDraft = DeepPartial<CharacterProfile>;

const KINDS: CharacterKind[] = ['character', 'agent', 'narrator', 'tool', 'ensemble'];
const STATUSES: CharacterStatus[] = ['draft', 'active', 'archived'];

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stringArray(value: unknown): string[] {
  if (typeof value === 'string') return value.trim() ? [value.trim()] : [];
  if (!Array.isArray(value)) return [];
  return value.map((item) => str(item).trim()).filter(Boolean);
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function characterSlug(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^\w\u4e00-\u9fa5-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'character'
  );
}

export function defaultCharacterProfile(overrides: CharacterProfileDraft = {}): CharacterProfile {
  const personaSpeech = overrides.persona?.speech ?? {};
  const productionVoice = overrides.production?.voice ?? {};
  const productionModel = overrides.production?.modelPolicy ?? {};
  return {
    schema: 'novel-creator/character-profile@2',
    id: overrides.id ?? 'character.unnamed',
    version: overrides.version ?? '1.0',
    displayName: overrides.displayName ?? '未命名角色',
    kind: overrides.kind ?? 'character',
    status: overrides.status ?? 'draft',
    tags: overrides.tags ?? [],
    identity: {
      name: '',
      aliases: [],
      age: '',
      gender: '',
      roles: [],
      summary: '',
      ...(overrides.identity ?? {}),
    },
    persona: {
      summary: '',
      traits: [],
      values: [],
      fears: [],
      taboos: [],
      ...(overrides.persona ?? {}),
      speech: {
        tone: '',
        tics: [],
        register: '',
        examples: [],
        ...personaSpeech,
      },
    },
    narrative: {
      role: '',
      scenario: '',
      greetings: [],
      examples: [],
      ...(overrides.narrative ?? {}),
    },
    knowledge: {
      facts: [],
      boundaries: [],
      worldbookRefs: [],
      ...(overrides.knowledge ?? {}),
    },
    relations: overrides.relations ?? [],
    capabilities: overrides.capabilities ?? [],
    functions: overrides.functions ?? [],
    interfaces: overrides.interfaces ?? [],
    production: {
      appearance: '',
      visualPrompt: '',
      assets: [],
      ...(overrides.production ?? {}),
      voice: { provider: '', voiceId: '', speed: 1, emotion: '', ...productionVoice },
      modelPolicy: { model: '', temperature: 0.7, maxTokens: 4000, ...productionModel },
    },
    policy: {
      systemPrompt: '',
      postHistoryInstructions: '',
      language: 'zh-CN',
      maxTokens: 4000,
      forbidden: [],
      ...(overrides.policy ?? {}),
    },
    extensions: overrides.extensions ?? {},
    provenance: {
      sourceNoteId: '',
      sourceSections: [],
      warnings: [],
      creatorNotes: '',
      createdAt: 0,
      updatedAt: 0,
      ...(overrides.provenance ?? {}),
    },
  };
}

/**
 * 容错归一化：输入可以来自设计纪要、旧 JSON 卡、外部 Agent 配置。
 * 只收敛已知槽位；未知顶层字段不会静默消失，会进入 extensions.legacy。
 */
export function normalizeCharacterProfile(input: unknown): CharacterProfile {
  const source = record(input);
  const identity = record(source['identity']);
  const persona = record(source['persona']);
  const speech = record(persona['speech']);
  const narrative = record(source['narrative']);
  const knowledge = record(source['knowledge']);
  const production = record(source['production']);
  const voice = record(production['voice']);
  const modelPolicy = record(production['modelPolicy']);
  const policy = record(source['policy']);
  const provenance = record(source['provenance']);
  const extensions = record(source['extensions']);

  const displayName = str(source['displayName']) || str(identity['name']) || '未命名角色';
  const id = str(source['id']) || `character.${characterSlug(displayName)}`;
  const knownTop = new Set([
    'schema',
    'id',
    'version',
    'displayName',
    'kind',
    'status',
    'tags',
    'identity',
    'persona',
    'narrative',
    'knowledge',
    'relations',
    'capabilities',
    'functions',
    'interfaces',
    'production',
    'policy',
    'extensions',
    'provenance',
  ]);
  const legacy = Object.fromEntries(Object.entries(source).filter(([key]) => !knownTop.has(key)));
  const mergedExtensions = Object.keys(legacy).length > 0
    ? { ...extensions, legacy: { ...(record(extensions['legacy'])), ...legacy } }
    : extensions;

  const relations = Array.isArray(source['relations'])
    ? source['relations'].map((item) => {
        const relation = record(item);
        return {
          targetId: str(relation['targetId']),
          kind: str(relation['kind']) || 'related',
          label: str(relation['label']),
          notes: str(relation['notes']),
        };
      }).filter((item) => item.targetId || item.label)
    : [];

  const capabilities = Array.isArray(source['capabilities'])
    ? source['capabilities'].map((item, index) => {
        const capability = record(item);
        const name = str(capability['name']) || `skill-${index + 1}`;
        return {
          id: str(capability['id']) || characterSlug(name),
          name,
          description: str(capability['description']),
          tags: stringArray(capability['tags']),
          inputModes: stringArray(capability['inputModes']),
          outputModes: stringArray(capability['outputModes']),
          examples: stringArray(capability['examples']),
        };
      }).filter((item) => item.name)
    : [];

  const functions = Array.isArray(source['functions'])
    ? source['functions'].map((item, index) => {
        const fn = record(item);
        const name = str(fn['name']) || `function-${index + 1}`;
        const inputSchema = record(fn['inputSchema']);
        const outputSchema = record(fn['outputSchema']);
        return {
          id: str(fn['id']) || characterSlug(name),
          name,
          description: str(fn['description']),
          inputSchema:
            Object.keys(inputSchema).length > 0
              ? inputSchema
              : { type: 'object', properties: {}, additionalProperties: true },
          outputSchema:
            Object.keys(outputSchema).length > 0
              ? outputSchema
              : { type: 'object', properties: {}, additionalProperties: true },
          permissions: stringArray(fn['permissions']),
          sideEffect: oneOf(fn['sideEffect'], ['none', 'read', 'write', 'external'] as const, 'none'),
          tags: stringArray(fn['tags']),
        };
      }).filter((item) => item.name)
    : [];

  const interfaces = Array.isArray(source['interfaces'])
    ? source['interfaces'].map((item, index) => {
        const iface = record(item);
        const name = str(iface['name']) || `interface-${index + 1}`;
        return {
          id: str(iface['id']) || characterSlug(name),
          name,
          protocol: oneOf(
            iface['protocol'],
            ['workflow.port', 'openai.tools', 'a2a', 'mcp', 'sillytavern', 'custom'] as const,
            'workflow.port',
          ),
          endpoint: str(iface['endpoint']),
          functionIds: stringArray(iface['functionIds']),
          description: str(iface['description']),
        };
      }).filter((item) => item.name)
    : [];

  const assets = Array.isArray(production['assets'])
    ? production['assets'].map((item, index) => {
        const asset = record(item);
        return {
          id: str(asset['id']) || `asset-${index + 1}`,
          type: oneOf(asset['type'], ['image', 'audio', 'video', 'file'] as const, 'image'),
          role: str(asset['role']) || 'other',
          url: str(asset['url']) || str(asset['uri']),
          name: str(asset['name']),
          mime: str(asset['mime']),
        };
      }).filter((item) => item.url)
    : [];

  const personaTraits = stringArray(persona['traits']);
  const legacyTraits = stringArray(source['personality']);
  const narrativeGreetings = stringArray(narrative['greetings']);
  const legacyGreetings = stringArray(source['first_mes']);
  const narrativeExamples = stringArray(narrative['examples']);
  const legacyExamples = stringArray(source['mes_example']);

  const result = defaultCharacterProfile({
    id,
    version: str(source['version']) || '1.0',
    displayName,
    kind: oneOf(source['kind'], KINDS, 'character'),
    status: oneOf(source['status'], STATUSES, 'draft'),
    tags: stringArray(source['tags']),
    identity: {
      name: str(identity['name']) || displayName,
      aliases: stringArray(identity['aliases']),
      age: str(identity['age']),
      gender: str(identity['gender']),
      roles: stringArray(identity['roles']),
      summary: str(identity['summary']) || str(source['description']),
    },
    persona: {
      summary: str(persona['summary']) || str(source['description']),
      traits: personaTraits.length > 0 ? personaTraits : legacyTraits,
      values: stringArray(persona['values']),
      fears: stringArray(persona['fears']),
      taboos: stringArray(persona['taboos']),
      speech: {
        tone: str(speech['tone']),
        tics: stringArray(speech['tics']),
        register: str(speech['register']),
        examples: stringArray(speech['examples']),
      },
    },
    narrative: {
      role: str(narrative['role']),
      scenario: str(narrative['scenario']) || str(source['scenario']),
      greetings: narrativeGreetings.length > 0 ? narrativeGreetings : legacyGreetings,
      examples: narrativeExamples.length > 0 ? narrativeExamples : legacyExamples,
    },
    knowledge: {
      facts: stringArray(knowledge['facts']),
      boundaries: stringArray(knowledge['boundaries']),
      worldbookRefs: stringArray(knowledge['worldbookRefs']),
    },
    relations,
    capabilities,
    functions,
    interfaces,
    production: {
      appearance: str(production['appearance']),
      visualPrompt: str(production['visualPrompt']),
      voice: {
        provider: str(voice['provider']),
        voiceId: str(voice['voiceId']),
        speed: num(voice['speed'], 1),
        emotion: str(voice['emotion']),
      },
      assets,
      modelPolicy: {
        model: str(modelPolicy['model']),
        temperature: num(modelPolicy['temperature'], 0.7),
        maxTokens: num(modelPolicy['maxTokens'], 4000),
      },
    },
    policy: {
      systemPrompt: str(policy['systemPrompt']) || str(source['system_prompt']),
      postHistoryInstructions: str(policy['postHistoryInstructions']) || str(source['post_history_instructions']),
      language: str(policy['language']) || 'zh-CN',
      maxTokens: num(policy['maxTokens'], 4000),
      forbidden: stringArray(policy['forbidden']),
    },
    extensions: mergedExtensions,
    provenance: {
      sourceNoteId: str(provenance['sourceNoteId']),
      sourceSections: stringArray(provenance['sourceSections']),
      warnings: stringArray(provenance['warnings']),
      creatorNotes: str(provenance['creatorNotes']) || str(source['creator_notes']),
      createdAt: num(provenance['createdAt'], 0),
      updatedAt: num(provenance['updatedAt'], 0),
    },
  });
  result.identity.name = result.identity.name || result.displayName;
  return result;
}

/** 按点路径读取槽位。extensions.* 会真正进入命名空间，不会丢未知字段。 */
export function readCharacterSlot(profile: CharacterProfile, slot: string): unknown {
  const parts = slot.split('.').filter(Boolean);
  let current: unknown = profile;
  for (const part of parts) {
    if (!current || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function slotIsEmpty(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value as Record<string, unknown>).length === 0;
  return false;
}

function splitTraits(value: string): string[] {
  return value
    .split(/[,，、;；\n]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function assetType(value: unknown): CharacterAsset['type'] {
  return oneOf(value, ['image', 'audio', 'video', 'file'] as const, 'image');
}

/**
 * 把 SillyTavern V1/V2/V3 卡导入为 CharacterProfile。
 * 未知 extensions 原样保存；V3 资产映射到 production.assets。
 */
export function importCharacterCard(input: unknown): CharacterImportResult {
  const root = record(input);
  const data = record(root['data']);
  const flat = Object.keys(data).length > 0 ? data : root;
  const warnings: string[] = [];
  const specValue = str(root['spec']);
  const detectedSpec: CharacterImportResult['detectedSpec'] =
    specValue === 'chara_card_v3' ? 'chara_card_v3' : specValue === 'chara_card_v2' ? 'chara_card_v2' : 'chara_card_v1';
  if (specValue === '' && Object.keys(data).length > 0) warnings.push('卡有 data 但没有 spec，按 V2 兼容读取');
  if (flat['name'] === undefined) warnings.push('缺少 name，使用“未命名角色”');

  const name = str(flat['name']) || '未命名角色';
  const description = str(flat['description']);
  const first = str(flat['first_mes']);
  const alternate = stringArray(flat['alternate_greetings']);
  const examples = stringArray(flat['mes_example']);
  const extensions = record(flat['extensions']);
  const knownCardFields = new Set([
    'name',
    'description',
    'personality',
    'scenario',
    'first_mes',
    'mes_example',
    'alternate_greetings',
    'system_prompt',
    'post_history_instructions',
    'creator_notes',
    'creator',
    'character_version',
    'tags',
    'extensions',
    'assets',
    'creation_date',
    'modification_date',
    'nickname',
  ]);
  const unmappedCardFields = Object.fromEntries(
    Object.entries(flat).filter(([key]) => !knownCardFields.has(key)),
  );
  const baseExtensions = { ...extensions };
  if (str(flat['creator'])) baseExtensions['creator'] = str(flat['creator']);
  if (str(flat['nickname'])) baseExtensions['nickname'] = str(flat['nickname']);
  const importedExtensions = Object.keys(unmappedCardFields).length > 0
    ? {
        ...baseExtensions,
        imported: { ...(record(extensions['imported'])), ...unmappedCardFields },
      }
    : baseExtensions;
  const assets = Array.isArray(flat['assets'])
    ? flat['assets'].map((item, index) => {
        const asset = record(item);
        return {
          id: str(asset['name']) ? characterSlug(str(asset['name'])) : `asset-${index + 1}`,
          type: assetType(asset['type'] === 'icon' ? 'image' : asset['type']),
          role: str(asset['type']) || 'other',
          url: str(asset['uri']),
          name: str(asset['name']),
          mime: str(asset['ext']),
        };
      }).filter((item) => item.url)
    : [];

  const profile = defaultCharacterProfile({
    id: `character.${characterSlug(name)}`,
    version: str(flat['character_version']) || '1.0',
    displayName: name,
    kind: 'character',
    status: 'active',
    tags: stringArray(flat['tags']),
    identity: {
      name,
      aliases: [],
      age: '',
      gender: '',
      roles: [],
      summary: description,
    },
    persona: {
      summary: description,
      traits: splitTraits(str(flat['personality'])),
      values: [],
      fears: [],
      taboos: [],
      speech: { tone: '', tics: [], register: '', examples: [] },
    },
    narrative: {
      role: '',
      scenario: str(flat['scenario']),
      greetings: [first, ...alternate].filter(Boolean),
      examples,
    },
    knowledge: {
      facts: [],
      boundaries: [],
      worldbookRefs: [],
    },
    production: { appearance: '', visualPrompt: '', voice: { provider: '', voiceId: '', speed: 1, emotion: '' }, assets, modelPolicy: { model: '', temperature: 0.7, maxTokens: 4000 } },
    policy: {
      systemPrompt: str(flat['system_prompt']),
      postHistoryInstructions: str(flat['post_history_instructions']),
      language: 'zh-CN',
      maxTokens: 4000,
      forbidden: [],
    },
    extensions: importedExtensions,
    provenance: {
      sourceNoteId: '',
      sourceSections: [],
      warnings,
      creatorNotes: str(flat['creator_notes']),
      createdAt: num(flat['creation_date'], 0),
      updatedAt: num(flat['modification_date'], 0),
    },
  });
  return { profile, detectedSpec, warnings };
}
