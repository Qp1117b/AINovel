// ║  Agent 生成器                                                  ║
// ║  从数据库角色生成 SillyTavern 角色卡 JSON                       ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module generators/agent-generator
 */

import type { Character } from '../database/characters';
import type { AgentRole } from '../resource/types';

export interface SillyTavernCharacterV2 {
  spec: 'chara_card_v2';
  spec_version: '2.0';
  data: {
    name: string;
    description: string;
    personality: string;
    scenario: string;
    first_mes: string;
    mes_example: string;
    creator_notes: string;
    system_prompt: string;
    post_history_instructions: string;
    alternate_greetings: string[];
    character_book: null;
    tags: string[];
    creator: string;
    character_version: string;
    extensions: Record<string, unknown>;
  };
}

export interface SillyTavernCharacterV3 {
  spec: 'chara_card_v3';
  spec_version: '3.0';
  data: {
    name: string;
    description: string;
    personality: string;
    scenario: string;
    first_mes: string;
    mes_example: string;
    creator_notes: string;
    system_prompt: string;
    post_history_instructions: string;
    alternate_greetings: string[];
    character_book: {
      entries: Record<string, unknown>[];
      ignore: string[];
      scan_depth: number;
      insertion_order: number;
      enabled: boolean;
    };
    tags: string[];
    creator: string;
    character_version: string;
    extensions: Record<string, unknown>;
    avatar: string;
    chat: string;
    metadata: {
      version: number;
      created: number;
      modified: number;
      source: string;
    };
  };
}

export interface AgentGenerationOptions {
  version?: 2 | 3;
  includeAvatar?: boolean;
  customFields?: Record<string, unknown>;
  mergeSystemPrompt?: string;
}

const DEFAULT_OPTIONS: AgentGenerationOptions = {
  version: 2,
  includeAvatar: false,
  customFields: {},
  mergeSystemPrompt: ''
};

/**
 * 从角色生成 SillyTavern V2 角色卡
 */
export function generateCharacterV2(character: Character, options: AgentGenerationOptions = {}): SillyTavernCharacterV2 {
  const opts = { ...DEFAULT_OPTIONS, ...options };

  return {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: character.name,
      description: character.description || '',
      personality: character.personality || '',
      scenario: character.scenario || '',
      first_mes: character.first_mes || '',
      mes_example: character.mes_example || '',
      creator_notes: character.creator_notes || '',
      system_prompt: opts.mergeSystemPrompt 
        ? mergeSystemPrompt(character.system_prompt, opts.mergeSystemPrompt)
        : character.system_prompt || '',
      post_history_instructions: character.post_history_instructions || '',
      alternate_greetings: character.alternate_greetings || [],
      character_book: null,
      tags: character.tags || [],
      creator: character.creator || 'Auto-Generated',
      character_version: character.character_version || '1.0',
      extensions: {
        ...character.extensions,
        ...opts.customFields
      }
    }
  };
}

/**
 * 从角色生成 SillyTavern V3 角色卡
 */
export function generateCharacterV3(character: Character, options: AgentGenerationOptions = {}): SillyTavernCharacterV3 {
  const opts = { ...DEFAULT_OPTIONS, ...options };

  return {
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      name: character.name,
      description: character.description || '',
      personality: character.personality || '',
      scenario: character.scenario || '',
      first_mes: character.first_mes || '',
      mes_example: character.mes_example || '',
      creator_notes: character.creator_notes || '',
      system_prompt: opts.mergeSystemPrompt 
        ? mergeSystemPrompt(character.system_prompt, opts.mergeSystemPrompt)
        : character.system_prompt || '',
      post_history_instructions: character.post_history_instructions || '',
      alternate_greetings: character.alternate_greetings || [],
      character_book: {
        entries: [],
        ignore: [],
        scan_depth: 0,
        insertion_order: 0,
        enabled: false
      },
      tags: character.tags || [],
      creator: character.creator || 'Auto-Generated',
      character_version: character.character_version || '1.0',
      extensions: {
        ...character.extensions,
        ...opts.customFields
      },
      avatar: '',
      chat: '',
      metadata: {
        version: 3,
        created: Date.now(),
        modified: Date.now(),
        source: 'novel-creator-system'
      }
    }
  };
}

/**
 * 从 Agent 角色生成角色卡
 */
export function generateFromAgent(agent: AgentRole, character: Character, options?: AgentGenerationOptions): SillyTavernCharacterV2 | SillyTavernCharacterV3 {
  const opts = options || {};
  const mergedPrompt = opts.mergeSystemPrompt 
    ? mergeSystemPrompt(character.system_prompt, opts.mergeSystemPrompt)
    : character.system_prompt || '';

  // 为 agent 添加额外的系统提示
  const agentSystemPrompt = buildAgentSystemPrompt(agent);

  if (opts.version === 3) {
    return generateCharacterV3(character, {
      ...opts,
      mergeSystemPrompt: mergeSystemPrompt(mergedPrompt, agentSystemPrompt)
    });
  }

  return generateCharacterV2(character, {
    ...opts,
    mergeSystemPrompt: mergeSystemPrompt(mergedPrompt, agentSystemPrompt)
  });
}

/**
 * 构建 Agent 系统提示
 */
function buildAgentSystemPrompt(agent: AgentRole): string {
  const parts: string[] = [];

  parts.push(`【角色扮演配置】`);
  parts.push(`角色名称: ${agent.name}`);
  parts.push(`角色类型: ${agent.role}`);
  parts.push(`层级: ${agent.layer}`);
  parts.push(`输入模式: ${agent.inputs.join(', ')}`);
  parts.push(`输出模式: ${agent.outputs.join(', ')}`);

  if (agent.dependencies.length > 0) {
    parts.push(`依赖角色: ${agent.dependencies.join(', ')}`);
  }

  return parts.join('\n');
}

/**
 * 合并系统提示
 */
function mergeSystemPrompt(original: string, additional: string): string {
  if (!original) return additional;
  if (!additional) return original;
  return `${original}\n\n${additional}`;
}

/**
 * 生成角色卡 JSON 字符串
 */
export function generateCharacterJSON(
  character: Character, 
  agent?: AgentRole,
  options?: AgentGenerationOptions
): string {
  const card = agent 
    ? generateFromAgent(agent, character, options)
    : (options?.version === 3 
        ? generateCharacterV3(character, options)
        : generateCharacterV2(character, options));
  
  return JSON.stringify(card, null, 2);
}

/**
 * 解析角色卡 JSON 为 Character 对象
 */
export function parseCharacterJSON(json: string): Partial<Character> | null {
  try {
    const card = JSON.parse(json);
    
    // 支持 V2 和 V3 格式
    const data = card.data || card;
    
    return {
      name: data.name,
      description: data.description || '',
      personality: data.personality || '',
      scenario: data.scenario || '',
      first_mes: data.first_mes || '',
      mes_example: data.mes_example || '',
      creator_notes: data.creator_notes || '',
      system_prompt: data.system_prompt || '',
      post_history_instructions: data.post_history_instructions || '',
      alternate_greetings: data.alternate_greetings || [],
      tags: data.tags || [],
      creator: data.creator || 'Imported',
      character_version: data.character_version || '1.0',
      extensions: data.extensions || {}
    };
  } catch {
    return null;
  }
}

/**
 * 验证角色卡 JSON 格式
 */
export function validateCharacterJSON(json: string): { valid: boolean; version?: 2 | 3; error?: string } {
  try {
    const card = JSON.parse(json);
    
    if (card.spec !== 'chara_card_v2' && card.spec !== 'chara_card_v3') {
      return { valid: false, error: 'Invalid spec: must be chara_card_v2 or chara_card_v3' };
    }

    if (!card.data || !card.data.name) {
      return { valid: false, error: 'Missing required field: data.name' };
    }

    return { 
      valid: true, 
      version: card.spec === 'chara_card_v2' ? 2 : 3 
    };
  } catch (e) {
    return { valid: false, error: e instanceof Error ? e.message : 'JSON parse error' };
  }
}

/**
 * 从角色卡提取头像（如果有）
 */
export function extractAvatarFromV3(card: SillyTavernCharacterV3): string | null {
  if (card.data.avatar) {
    return card.data.avatar;
  }
  return null;
}

/**
 * 为角色卡设置头像
 */
export function setAvatar(card: SillyTavernCharacterV3, avatarBase64: string): SillyTavernCharacterV3 {
  return {
    ...card,
    data: {
      ...card.data,
      avatar: avatarBase64
    }
  };
}

/**
 * 批量生成角色卡
 */
export function generateBatchCharacters(
  characters: Character[],
  agents?: Map<number, AgentRole>,
  options?: AgentGenerationOptions
): Map<number, SillyTavernCharacterV2 | SillyTavernCharacterV3> {
  const results = new Map<number, SillyTavernCharacterV2 | SillyTavernCharacterV3>();

  for (const character of characters) {
    if (character.id) {
      const agent = agents?.get(character.id);
      const card = agent 
        ? generateFromAgent(agent, character, options)
        : (options?.version === 3 
            ? generateCharacterV3(character, options)
            : generateCharacterV2(character, options));
      results.set(character.id, card);
    }
  }

  return results;
}
