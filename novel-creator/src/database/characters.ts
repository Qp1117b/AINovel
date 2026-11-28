// ║  角色 CRUD 操作                                                ║
// ║  数据库角色表的操作封装                                         ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module database/characters
 */

import { query, queryOne, run, insertAndGetId, transaction } from './connection';

export interface Character {
  id?: number;
  name: string;
  description?: string;
  personality?: string;
  scenario?: string;
  first_mes?: string;
  mes_example?: string;
  creator_notes?: string;
  system_prompt?: string;
  post_history_instructions?: string;
  alternate_greetings?: string[];
  tags?: string[];
  creator?: string;
  character_version?: string;
  extensions?: Record<string, unknown>;
  created_at?: number;
  updated_at?: number;
}

export interface CharacterWithCategories extends Character {
  categories: string[];
}

/**
 * 创建角色
 */
export function createCharacter(char: Character): number {
  return insertAndGetId(
    `INSERT INTO characters (
      name, description, personality, scenario, first_mes, mes_example,
      creator_notes, system_prompt, post_history_instructions,
      alternate_greetings, tags, creator, character_version, extensions
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      char.name,
      char.description || '',
      char.personality || '',
      char.scenario || '',
      char.first_mes || '',
      char.mes_example || '',
      char.creator_notes || '',
      char.system_prompt || '',
      char.post_history_instructions || '',
      JSON.stringify(char.alternate_greetings || []),
      JSON.stringify(char.tags || []),
      char.creator || 'Auto-Generated',
      char.character_version || '1.0',
      JSON.stringify(char.extensions || {})
    ]
  );
}

/**
 * 更新角色
 */
export function updateCharacter(id: number, char: Partial<Character>): boolean {
  const updates: string[] = [];
  const params: any[] = [];

  if (char.name !== undefined) {
    updates.push('name = ?');
    params.push(char.name);
  }
  if (char.description !== undefined) {
    updates.push('description = ?');
    params.push(char.description);
  }
  if (char.personality !== undefined) {
    updates.push('personality = ?');
    params.push(char.personality);
  }
  if (char.scenario !== undefined) {
    updates.push('scenario = ?');
    params.push(char.scenario);
  }
  if (char.first_mes !== undefined) {
    updates.push('first_mes = ?');
    params.push(char.first_mes);
  }
  if (char.mes_example !== undefined) {
    updates.push('mes_example = ?');
    params.push(char.mes_example);
  }
  if (char.creator_notes !== undefined) {
    updates.push('creator_notes = ?');
    params.push(char.creator_notes);
  }
  if (char.system_prompt !== undefined) {
    updates.push('system_prompt = ?');
    params.push(char.system_prompt);
  }
  if (char.post_history_instructions !== undefined) {
    updates.push('post_history_instructions = ?');
    params.push(char.post_history_instructions);
  }
  if (char.alternate_greetings !== undefined) {
    updates.push('alternate_greetings = ?');
    params.push(JSON.stringify(char.alternate_greetings));
  }
  if (char.tags !== undefined) {
    updates.push('tags = ?');
    params.push(JSON.stringify(char.tags));
  }
  if (char.extensions !== undefined) {
    updates.push('extensions = ?');
    params.push(JSON.stringify(char.extensions));
  }

  if (updates.length === 0) return false;

  updates.push('updated_at = strftime("%s", "now")');
  params.push(id);

  const sql = `UPDATE characters SET ${updates.join(', ')} WHERE id = ?`;
  return run(sql, params) > 0;
}

/**
 * 删除角色
 */
export function deleteCharacter(id: number): boolean {
  return run('DELETE FROM characters WHERE id = ?', [id]) > 0;
}

/**
 * 获取角色
 */
export function getCharacter(id: number): Character | null {
  const row = queryOne<Record<string, any>>(
    'SELECT * FROM characters WHERE id = ?',
    [id]
  );
  return row ? parseCharacterRow(row) : null;
}

/**
 * 获取角色（按名称）
 */
export function getCharacterByName(name: string): Character | null {
  const row = queryOne<Record<string, any>>(
    'SELECT * FROM characters WHERE name = ?',
    [name]
  );
  return row ? parseCharacterRow(row) : null;
}

/**
 * 获取所有角色
 */
export function getAllCharacters(): Character[] {
  const rows = query<Record<string, any>>('SELECT * FROM characters ORDER BY name');
  return rows.map(parseCharacterRow);
}

/**
 * 按角色类型获取角色
 */
export function getCharactersByRole(role: string): Character[] {
  const rows = query<Record<string, any>>(
    `SELECT c.* FROM characters c
     INNER JOIN workflow_characters wc ON c.id = wc.character_id
     WHERE wc.role = ?
     ORDER BY wc.order_index`,
    [role]
  );
  return rows.map(parseCharacterRow);
}

/**
 * 搜索角色
 */
export function searchCharacters(keyword: string): Character[] {
  const pattern = `%${keyword}%`;
  const rows = query<Record<string, any>>(
    `SELECT * FROM characters 
     WHERE name LIKE ? OR description LIKE ? OR personality LIKE ?
     ORDER BY name`,
    [pattern, pattern, pattern]
  );
  return rows.map(parseCharacterRow);
}

/**
 * 检查角色是否存在
 */
export function characterExists(name: string): boolean {
  const count = queryOne<{ cnt: number }>(
    'SELECT COUNT(*) as cnt FROM characters WHERE name = ?',
    [name]
  );
  return (count?.cnt || 0) > 0;
}

/**
 * 批量创建角色
 */
export function createCharacters(chars: Character[]): number[] {
  const ids: number[] = [];
  transaction(() => {
    for (const char of chars) {
      ids.push(createCharacter(char));
    }
  });
  return ids;
}

/**
 * 角色分类管理
 */
export function addCategoryToCharacter(characterId: number, categoryId: number): void {
  run(
    'INSERT OR IGNORE INTO character_category_map (character_id, category_id) VALUES (?, ?)',
    [characterId, categoryId]
  );
}

export function removeCategoryFromCharacter(characterId: number, categoryId: number): void {
  run(
    'DELETE FROM character_category_map WHERE character_id = ? AND category_id = ?',
    [characterId, categoryId]
  );
}

export function getCharacterCategories(characterId: number): string[] {
  const rows = query<{ name: string }>(
    `SELECT cat.name FROM character_categories cat
     INNER JOIN character_category_map map ON cat.id = map.category_id
     WHERE map.character_id = ?`,
    [characterId]
  );
  return rows.map(r => r.name);
}

/**
 * 解析角色行数据
 */
function parseCharacterRow(row: Record<string, any>): Character {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    personality: row.personality,
    scenario: row.scenario,
    first_mes: row.first_mes,
    mes_example: row.mes_example,
    creator_notes: row.creator_notes,
    system_prompt: row.system_prompt,
    post_history_instructions: row.post_history_instructions,
    alternate_greetings: JSON.parse(row.alternate_greetings || '[]'),
    tags: JSON.parse(row.tags || '[]'),
    creator: row.creator,
    character_version: row.character_version,
    extensions: JSON.parse(row.extensions || '{}'),
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

/**
 * 角色分类管理
 */
export interface CharacterCategory {
  id?: number;
  name: string;
  description?: string;
}

export function createCategory(cat: CharacterCategory): number {
  return insertAndGetId(
    'INSERT INTO character_categories (name, description) VALUES (?, ?)',
    [cat.name, cat.description || '']
  );
}

export function deleteCategory(id: number): boolean {
  return run('DELETE FROM character_categories WHERE id = ?', [id]) > 0;
}

export function getAllCategories(): CharacterCategory[] {
  return query<CharacterCategory>('SELECT * FROM character_categories ORDER BY name');
}
