/**
 * core/character-card —— 项目级角色卡的最小可保存单元
 *
 * 角色卡以设计纪要（Markdown）为唯一事实源，保存时编译一次，取出稳定的 id 与姓名。
 * 工作流仍然只吃 CharacterProfile，不直接读这份存储记录。
 */

import { compileCharacterNote } from './character-note.ts';
import { EngineError } from './errors.ts';

export const CHARACTER_CARD_SCHEMA = 'novel-creator/character-card@1';

export interface CharacterCard {
  /** 编译后的 CharacterProfile id，例如 character.su_wanwan */
  id: string;
  name: string;
  /** 设计纪要原文，编辑与再编译的唯一来源 */
  note: string;
  updatedAt: number;
}

export interface CreateCharacterCardOptions {
  now?: number;
  /** 重命名时保留原 id，避免角色库里多出一张同名新卡 */
  id?: string;
}

export function createCharacterCard(
  note: string,
  options: CreateCharacterCardOptions = {},
): CharacterCard {
  if (typeof note !== 'string' || note.trim() === '') {
    throw new EngineError('validation', '角色卡纪要不能为空');
  }
  const now = options.now ?? Date.now();
  const compiled = compileCharacterNote(note, {
    now,
    ...(options.id ? { id: options.id } : {}),
  });
  const name = compiled.profile.identity.name.trim();
  if (!name) {
    throw new EngineError('validation', '角色卡缺少姓名：请在纪要中填写「姓名：」或 frontmatter name');
  }
  return {
    id: compiled.profile.id,
    name,
    note,
    updatedAt: now,
  };
}

export function parseCharacterCard(input: unknown): CharacterCard {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new EngineError('validation', '角色卡必须是 JSON 对象');
  }
  const record = input as Record<string, unknown>;
  if (record['schema'] !== undefined && record['schema'] !== CHARACTER_CARD_SCHEMA) {
    throw new EngineError('validation', `角色卡 schema 必须是 ${CHARACTER_CARD_SCHEMA}`);
  }
  const id = typeof record['id'] === 'string' ? record['id'].trim() : '';
  const name = typeof record['name'] === 'string' ? record['name'].trim() : '';
  const note = typeof record['note'] === 'string' ? record['note'] : '';
  if (!id) throw new EngineError('validation', '角色卡缺少 id');
  if (!name) throw new EngineError('validation', '角色卡缺少 name');
  if (!note.trim()) throw new EngineError('validation', '角色卡缺少 note 纪要');
  const updatedAt =
    typeof record['updatedAt'] === 'number' && Number.isFinite(record['updatedAt'])
      ? record['updatedAt']
      : Date.now();
  return { id, name, note, updatedAt };
}

export function serializeCharacterCard(card: CharacterCard): string {
  return JSON.stringify({ schema: CHARACTER_CARD_SCHEMA, ...card }, null, 2);
}
