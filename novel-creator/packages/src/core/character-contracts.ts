/**
 * core/character-contracts —— 角色目标契约与可接入性报告
 *
 * 工作流不认“纪要”，只认带固定槽位的契约。这里定义第一版目标适配器：
 * SillyTavern V2/V3、AgentManifest，以及生图/配音/Godot 三个投影。
 */

import {
  readCharacterSlot,
  slotIsEmpty,
  type CharacterAsset,
  type CharacterCapability,
  type CharacterProfile,
  type CharacterSlot,
} from './character-profile.ts';

export type CharacterTargetId =
  | 'sillytavern.v2'
  | 'sillytavern.v3'
  | 'workflow.agent'
  | 'image.prompt'
  | 'voice.profile'
  | 'godot.character';

export interface CharacterSlotRequirement {
  slot: CharacterSlot | string;
  label?: string;
  required?: boolean;
  fallback?: unknown;
  note?: string;
}

export interface CharacterTargetContract {
  id: CharacterTargetId;
  label: string;
  /** 主契约参与 overall 判定；投影类目标只出现在明细里 */
  primary: boolean;
  requirements: CharacterSlotRequirement[];
}

export interface CompiledCharacterTarget {
  targetId: CharacterTargetId;
  label: string;
  artifact: unknown;
  warnings: string[];
  unavailableSlots: string[];
}

export interface CharacterTargetCompatibility {
  targetId: CharacterTargetId;
  label: string;
  ready: boolean;
  score: number;
  missingRequired: string[];
  missingOptional: string[];
  fallbacks: string[];
  warnings: string[];
  compiled?: CompiledCharacterTarget | undefined;
}

export interface CharacterCompatibilityReport {
  schema: 'novel-creator/character-compatibility@1';
  profileId: string;
  checkedAt: number;
  overall: 'ready' | 'partial' | 'blocked';
  targets: CharacterTargetCompatibility[];
}

export interface CharacterContractOptions {
  now?: number | undefined;
  includeCompiled?: boolean | undefined;
}

const CORE_REQUIREMENTS: CharacterSlotRequirement[] = [
  { slot: 'identity.name', label: '角色名' },
];

export const CHARACTER_TARGET_CONTRACTS: CharacterTargetContract[] = [
  {
    id: 'sillytavern.v2',
    label: 'SillyTavern V2 角色卡',
    primary: true,
    requirements: [...CORE_REQUIREMENTS],
  },
  {
    id: 'sillytavern.v3',
    label: 'SillyTavern V3 角色卡',
    primary: true,
    requirements: [...CORE_REQUIREMENTS],
  },
  {
    id: 'workflow.agent',
    label: 'AgentManifest（工作流 / A2A）',
    primary: true,
    requirements: [
      ...CORE_REQUIREMENTS,
      { slot: 'functions', label: '可调用功能', required: false },
      { slot: 'interfaces', label: '接口声明', required: false },
    ],
  },
  {
    id: 'image.prompt',
    label: '生图提示词投影',
    primary: false,
    requirements: [...CORE_REQUIREMENTS],
  },
  {
    id: 'voice.profile',
    label: '配音档案投影',
    primary: false,
    requirements: [
      { slot: 'identity.name', label: '角色名' },
      { slot: 'production.voice.voiceId', label: '音色 ID', required: false },
    ],
  },
  {
    id: 'godot.character',
    label: 'Godot 角色投影',
    primary: false,
    requirements: [...CORE_REQUIREMENTS],
  },
];

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function requirementsFor(contract: CharacterTargetContract): CharacterSlotRequirement[] {
  return contract.requirements.map((item) => ({ required: true, ...item }));
}

function resolveRequirement(
  profile: CharacterProfile,
  requirement: CharacterSlotRequirement,
): { value: unknown; usedFallback: boolean; empty: boolean } {
  let value = readCharacterSlot(profile, requirement.slot);
  let usedFallback = false;
  if (slotIsEmpty(value) && requirement.fallback !== undefined) {
    value = requirement.fallback;
    usedFallback = true;
  }
  return { value, usedFallback, empty: slotIsEmpty(value) };
}

/**
 * 功能/接口声明的跨表一致性：
 * 接口引用的 function id 必须真实存在，同一张卡里 id 不能重复。
 * 这类问题不阻断 V2/V3 文本卡，但会让 AgentManifest 无法被安全调用。
 */
function interfaceConsistencyIssues(profile: CharacterProfile): string[] {
  const issues: string[] = [];
  const functionIds = new Set<string>();
  for (const fn of profile.functions) {
    if (functionIds.has(fn.id)) issues.push(`function id 重复：${fn.id}`);
    functionIds.add(fn.id);
  }

  const interfaceIds = new Set<string>();
  for (const iface of profile.interfaces) {
    if (interfaceIds.has(iface.id)) issues.push(`interface id 重复：${iface.id}`);
    interfaceIds.add(iface.id);
    for (const functionId of iface.functionIds) {
      if (!functionIds.has(functionId)) {
        issues.push(`接口 ${iface.id} 引用了不存在的 function：${functionId}`);
      }
    }
  }
  return issues;
}

function cardData(profile: CharacterProfile): Record<string, unknown> {
  const extensions = { ...profile.extensions };
  const characterBook = record(extensions['character_book']);
  const creator = str(extensions['creator']);
  const novelCreator = record(extensions['novel_creator']);
  if (profile.functions.length > 0 || profile.interfaces.length > 0) {
    extensions['novel_creator'] = {
      ...novelCreator,
      functions: profile.functions,
      interfaces: profile.interfaces,
    };
  }
  const data: Record<string, unknown> = {
    name: profile.identity.name || profile.displayName,
    description: [profile.identity.summary, profile.persona.summary].filter(Boolean).join('\n\n'),
    personality: profile.persona.traits.join(', '),
    scenario: profile.narrative.scenario,
    first_mes: profile.narrative.greetings[0] ?? '',
    mes_example: profile.narrative.examples.join('\n\n'),
    alternate_greetings: profile.narrative.greetings.slice(1),
    system_prompt: profile.policy.systemPrompt,
    post_history_instructions: profile.policy.postHistoryInstructions,
    creator_notes: profile.provenance.creatorNotes,
    creator,
    character_version: profile.version,
    tags: profile.tags,
    extensions,
  };
  if (Object.keys(characterBook).length > 0) data['character_book'] = characterBook;
  return data;
}

function assetExtension(url: string, mime: string): string {
  const fromUrl = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(url)?.[1];
  if (fromUrl) return fromUrl.toLowerCase();
  const fromMime = /^[^/]+\/([a-z0-9+.-]+)$/i.exec(mime)?.[1];
  return (fromMime ?? 'png').toLowerCase();
}

function compileCard(profile: CharacterProfile, spec: 'v2' | 'v3', now: number): unknown {
  const data = cardData(profile);
  if (spec === 'v2') {
    return { spec: 'chara_card_v2', spec_version: '1.0', data };
  }
  const assets: Array<Record<string, unknown>> = profile.production.assets.map((asset: CharacterAsset) => ({
    type: asset.type === 'audio' ? 'audio' : asset.type === 'video' ? 'video' : 'image',
    uri: asset.url,
    name: asset.name || asset.id,
    ext: assetExtension(asset.url, asset.mime),
  }));
  const v3data = {
    ...data,
    nickname: str(profile.extensions['nickname']) || profile.displayName,
    assets,
    group_only_greetings: Array.isArray(profile.extensions['group_only_greetings'])
      ? profile.extensions['group_only_greetings']
      : [],
    creator_notes_multilingual: record(profile.extensions['creator_notes_multilingual']),
    source: Array.isArray(profile.extensions['source']) ? profile.extensions['source'] : [],
    creation_date: Math.floor(profile.provenance.createdAt || now / 1000),
    modification_date: Math.floor(profile.provenance.updatedAt || now / 1000),
  };
  return { spec: 'chara_card_v3', spec_version: '3.0', data: v3data };
}

function skillFromCapability(capability: CharacterCapability): Record<string, unknown> {
  return {
    id: capability.id,
    name: capability.name,
    description: capability.description,
    tags: capability.tags,
    examples: capability.examples,
    inputModes: capability.inputModes.length > 0 ? capability.inputModes : ['text/plain'],
    outputModes: capability.outputModes.length > 0 ? capability.outputModes : ['text/plain'],
  };
}

function compileAgentManifest(profile: CharacterProfile): unknown {
  const skills = profile.capabilities.map(skillFromCapability);
  const description =
    profile.identity.summary ||
    profile.persona.summary ||
    `${profile.displayName} 的角色 Agent 契约`;
  return {
    schema: 'novel-creator/agent-manifest@2',
    id: profile.id,
    name: profile.identity.name || profile.displayName,
    version: profile.version,
    description,
    provider: {
      organization: str(profile.extensions['provider.organization']) || 'novel-creator',
      url: str(profile.extensions['provider.url']),
    },
    capabilities: {
      streaming: false,
      pushNotifications: false,
      stateTransitionHistory: true,
    },
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain', 'application/json'],
    skills,
    functions: profile.functions.map((fn) => ({
      id: fn.id,
      name: fn.name,
      description: fn.description,
      inputSchema: fn.inputSchema,
      outputSchema: fn.outputSchema,
      permissions: fn.permissions,
      sideEffect: fn.sideEffect,
      tags: fn.tags,
    })),
    interfaces: profile.interfaces.map((iface) => ({
      id: iface.id,
      name: iface.name,
      protocol: iface.protocol,
      endpoint: iface.endpoint,
      functionIds: iface.functionIds,
      description: iface.description,
    })),
    extensions: profile.extensions,
  };
}

function compileImagePrompt(profile: CharacterProfile): unknown {
  const positive = [
    profile.production.visualPrompt,
    profile.production.appearance,
    `${profile.identity.name || profile.displayName}，${profile.persona.traits.join('、')}`,
  ]
    .filter(Boolean)
    .join('；');
  return {
    schema: 'novel-creator/image-prompt@1',
    characterId: profile.id,
    positive,
    negative: profile.policy.forbidden.join(', '),
    aspectRatio: str(profile.extensions['image.aspectRatio']) || '3:4',
    references: profile.production.assets.filter((asset) => asset.type === 'image').map((asset) => asset.url),
  };
}

function compileVoiceProfile(profile: CharacterProfile): unknown {
  return {
    schema: 'novel-creator/voice-profile@1',
    characterId: profile.id,
    name: profile.identity.name || profile.displayName,
    provider: profile.production.voice.provider,
    voiceId: profile.production.voice.voiceId,
    speed: profile.production.voice.speed,
    emotion: profile.production.voice.emotion,
    sampleAssets: profile.production.assets.filter((asset) => asset.type === 'audio').map((asset) => asset.url),
  };
}

function compileGodotCharacter(profile: CharacterProfile): unknown {
  return {
    schema: 'novel-creator/godot-character@1',
    id: profile.id,
    displayName: profile.displayName,
    visual: {
      prompt: profile.production.visualPrompt,
      appearance: profile.production.appearance,
      assets: profile.production.assets.filter((asset) => asset.type === 'image').map((asset) => asset.url),
    },
    voice: {
      provider: profile.production.voice.provider,
      voiceId: profile.production.voice.voiceId,
    },
    dialogue: {
      greetings: profile.narrative.greetings,
      examples: profile.narrative.examples,
    },
    policy: {
      systemPrompt: profile.policy.systemPrompt,
      forbidden: profile.policy.forbidden,
    },
  };
}

function compileArtifact(targetId: CharacterTargetId, profile: CharacterProfile, now: number): unknown {
  switch (targetId) {
    case 'sillytavern.v2':
      return compileCard(profile, 'v2', now);
    case 'sillytavern.v3':
      return compileCard(profile, 'v3', now);
    case 'workflow.agent':
      return compileAgentManifest(profile);
    case 'image.prompt':
      return compileImagePrompt(profile);
    case 'voice.profile':
      return compileVoiceProfile(profile);
    case 'godot.character':
      return compileGodotCharacter(profile);
    default:
      return null;
  }
}

export function checkCharacterTarget(
  profile: CharacterProfile,
  contract: CharacterTargetContract,
  options: CharacterContractOptions = {},
): CharacterTargetCompatibility {
  const requirements = requirementsFor(contract);
  const missingRequired: string[] = [];
  const missingOptional: string[] = [];
  const fallbacks: string[] = [];
  const warnings: string[] = [];
  let requiredSatisfied = 0;
  let requiredCount = 0;

  for (const requirement of requirements) {
    const resolved = resolveRequirement(profile, requirement);
    if (requirement.required) requiredCount += 1;
    if (resolved.empty) {
      if (requirement.required) missingRequired.push(requirement.slot);
      else missingOptional.push(requirement.slot);
      if (requirement.note) warnings.push(`${requirement.slot}: ${requirement.note}`);
      continue;
    }
    if (requirement.required) requiredSatisfied += 1;
    if (resolved.usedFallback) {
      fallbacks.push(requirement.slot);
      warnings.push(`${requirement.slot} 缺失，已使用 fallback`);
    }
  }

  // AgentManifest 是唯一真正执行 functions/interfaces 的目标：
  // 声明了这两张表，就必须自洽；V2/V3 只做扩展投影，不因此阻断。
  if (contract.id === 'workflow.agent' && (profile.functions.length > 0 || profile.interfaces.length > 0)) {
    requiredCount += 1;
    const issues = interfaceConsistencyIssues(profile);
    if (issues.length === 0) {
      requiredSatisfied += 1;
    } else {
      missingRequired.push('functions.interfaces');
      warnings.push(...issues);
    }
  }

  const ready = missingRequired.length === 0;
  const score = requiredCount === 0 ? 100 : Math.round((requiredSatisfied / requiredCount) * 100);
  const compiled = ready && options.includeCompiled !== false
    ? {
        targetId: contract.id,
        label: contract.label,
        artifact: compileArtifact(contract.id, profile, options.now ?? Date.now()),
        warnings: [...warnings, ...missingOptional.map((slot) => `${slot} 为空，目标将使用默认值`)],
        unavailableSlots: [...missingRequired, ...missingOptional],
      }
    : undefined;

  return {
    targetId: contract.id,
    label: contract.label,
    ready,
    score,
    missingRequired,
    missingOptional,
    fallbacks,
    warnings,
    compiled,
  };
}

export function compileCharacterTarget(
  profile: CharacterProfile,
  targetId: CharacterTargetId,
  options: CharacterContractOptions = {},
): CompiledCharacterTarget {
  const contract = CHARACTER_TARGET_CONTRACTS.find((item) => item.id === targetId);
  if (!contract) throw new Error(`unknown character target: ${targetId}`);
  const compatibility = checkCharacterTarget(profile, contract, { ...options, includeCompiled: true });
  if (!compatibility.compiled) {
    throw new Error(`character target ${targetId} is blocked: missing ${compatibility.missingRequired.join(', ')}`);
  }
  return compatibility.compiled;
}

export function buildCharacterCompatibilityReport(
  profile: CharacterProfile,
  options: CharacterContractOptions = {},
): CharacterCompatibilityReport {
  const now = options.now ?? Date.now();
  const targets = CHARACTER_TARGET_CONTRACTS.map((contract) => checkCharacterTarget(profile, contract, { ...options, now }));
  const primary = targets.filter((target) => CHARACTER_TARGET_CONTRACTS.find((contract) => contract.id === target.targetId)?.primary);
  const readyPrimary = primary.filter((target) => target.ready).length;
  const overall = readyPrimary === primary.length ? 'ready' : readyPrimary > 0 ? 'partial' : 'blocked';
  return {
    schema: 'novel-creator/character-compatibility@1',
    profileId: profile.id,
    checkedAt: now,
    overall,
    targets,
  };
}
