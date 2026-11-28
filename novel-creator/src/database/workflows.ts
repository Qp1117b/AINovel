// ║  工作流 CRUD 操作                                               ║
// ║  数据库工作流表的操作封装                                         ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module database/workflows
 */

import { query, queryOne, run, insertAndGetId, transaction } from './connection';
import type { Workflow } from '../core/workflow';
import type { Character } from './characters';

export interface WorkflowConfig {
  version?: string;
  description?: string;
  maxStateBooks?: number;
  stateTypeLimit?: number;
  maxImagesPerBook?: number;
  maxAudiosPerBook?: number;
  maxConsecutiveReflows?: number;
  maxReflowDepth?: number;
  mode?: string;
  apiConfigs?: Record<string, unknown>;
  workflowStages?: unknown[];
  agents?: Record<string, unknown>;
  categories?: Record<string, unknown>;
  categoryGroups?: unknown[];
  extensions?: Record<string, unknown>;
}

export interface WorkflowWithRoles {
  id: number;
  name: string;
  description: string;
  version: string;
  config: WorkflowConfig;
  is_active: boolean;
  created_at: number;
  updated_at: number;
  characters: WorkflowCharacterRole[];
}

export interface WorkflowCharacterRole {
  character: Character;
  role: string;
  params: Record<string, unknown>;
  order_index: number;
}

/**
 * 创建工作流
 */
export function createWorkflow(
  name: string,
  description: string = '',
  config: WorkflowConfig = {}
): number {
  return insertAndGetId(
    `INSERT INTO workflows (name, description, config, is_active) VALUES (?, ?, ?, 0)`,
    [name, description, JSON.stringify(config)]
  );
}

/**
 * 更新工作流
 */
export function updateWorkflow(
  id: number,
  updates: Partial<{
    name: string;
    description: string;
    config: WorkflowConfig;
    is_active: boolean;
  }>
): boolean {
  const updateParts: string[] = [];
  const params: any[] = [];

  if (updates.name !== undefined) {
    updateParts.push('name = ?');
    params.push(updates.name);
  }
  if (updates.description !== undefined) {
    updateParts.push('description = ?');
    params.push(updates.description);
  }
  if (updates.config !== undefined) {
    updateParts.push('config = ?');
    params.push(JSON.stringify(updates.config));
  }
  if (updates.is_active !== undefined) {
    updateParts.push('is_active = ?');
    params.push(updates.is_active ? 1 : 0);
  }

  if (updateParts.length === 0) return false;

  updateParts.push('updated_at = strftime("%s", "now")');
  params.push(id);

  const sql = `UPDATE workflows SET ${updateParts.join(', ')} WHERE id = ?`;
  return run(sql, params) > 0;
}

/**
 * 删除工作流
 */
export function deleteWorkflow(id: number): boolean {
  return run('DELETE FROM workflows WHERE id = ?', [id]) > 0;
}

/**
 * 获取工作流
 */
export function getWorkflow(id: number): WorkflowWithRoles | null {
  const row = queryOne<Record<string, any>>(
    'SELECT * FROM workflows WHERE id = ?',
    [id]
  );
  if (!row) return null;

  return parseWorkflowRow(row);
}

/**
 * 获取工作流（按名称）
 */
export function getWorkflowByName(name: string): WorkflowWithRoles | null {
  const row = queryOne<Record<string, any>>(
    'SELECT * FROM workflows WHERE name = ?',
    [name]
  );
  if (!row) return null;

  return parseWorkflowRow(row);
}

/**
 * 获取所有工作流
 */
export function getAllWorkflows(): WorkflowWithRoles[] {
  const rows = query<Record<string, any>>('SELECT * FROM workflows ORDER BY name');
  return rows.map(parseWorkflowRow);
}

/**
 * 获取活动工作流
 */
export function getActiveWorkflow(): WorkflowWithRoles | null {
  const row = queryOne<Record<string, any>>(
    'SELECT * FROM workflows WHERE is_active = 1 LIMIT 1'
  );
  if (!row) return null;

  return parseWorkflowRow(row);
}

/**
 * 设置活动工作流
 */
export function setActiveWorkflow(id: number): boolean {
  transaction(() => {
    run('UPDATE workflows SET is_active = 0');
    run('UPDATE workflows SET is_active = 1 WHERE id = ?', [id]);
  });
  return true;
}

/**
 * 为工作流添加角色
 */
export function addCharacterToWorkflow(
  workflowId: number,
  characterId: number,
  role: string,
  params: Record<string, unknown> = {},
  orderIndex: number = 0
): void {
  run(
    `INSERT OR REPLACE INTO workflow_characters 
     (workflow_id, character_id, role, params, order_index) 
     VALUES (?, ?, ?, ?, ?)`,
    [workflowId, characterId, role, JSON.stringify(params), orderIndex]
  );
}

/**
 * 从工作流移除角色
 */
export function removeCharacterFromWorkflow(
  workflowId: number,
  characterId: number,
  role: string
): boolean {
  return run(
    `DELETE FROM workflow_characters WHERE workflow_id = ? AND character_id = ? AND role = ?`,
    [workflowId, characterId, role]
  ) > 0;
}

/**
 * 更新工作流角色参数
 */
export function updateWorkflowCharacterParams(
  workflowId: number,
  characterId: number,
  role: string,
  params: Record<string, unknown>
): boolean {
  return run(
    `UPDATE workflow_characters SET params = ? WHERE workflow_id = ? AND character_id = ? AND role = ?`,
    [JSON.stringify(params), workflowId, characterId, role]
  ) > 0;
}

/**
 * 获取工作流角色列表
 */
export function getWorkflowCharacters(workflowId: number): WorkflowCharacterRole[] {
  const rows = query<Record<string, any>>(
    `SELECT wc.*, c.*, wc.params as wc_params, wc.order_index as wc_order
     FROM workflow_characters wc
     INNER JOIN characters c ON wc.character_id = c.id
     WHERE wc.workflow_id = ?
     ORDER BY wc.order_index`,
    [workflowId]
  );

  return rows.map(row => ({
    character: {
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
    },
    role: row.role,
    params: JSON.parse(row.wc_params || '{}'),
    order_index: row.wc_order
  }));
}

/**
 * 生成 v2 工作流配置
 */
export function generateWorkflowConfig(workflowId: number): WorkflowConfig | null {
  const workflow = getWorkflow(workflowId);
  if (!workflow) return null;

  const characters = workflow.characters;
  
  const apiConfigs: Record<string, unknown> = {
    default: {
      type: 'text',
      source: 'openai',
      apiUrl: 'https://api.openai.com/v1',
      key: '',
      model: 'gpt-4'
    }
  };

  const stageIds = [...new Set(characters.map(c => c.role.split('.')[0]))];
  
  const workflowStages = stageIds.map((stage, idx) => ({
    stage: idx + 1,
    id: stage.toLowerCase(),
    name: stage,
    color: '#9b59b6',
    description: `${stage} stage`,
    agents: characters
      .filter(c => c.role.split('.')[0] === stage)
      .map(c => c.role)
  }));

  const agents: Record<string, unknown> = {};
  characters.forEach((c, idx) => {
    agents[c.role] = {
      name: c.character.name,
      displayName: c.character.name,
      hover: c.role,
      layer: c.role.split('.')[0].toLowerCase(),
      order: idx,
      required: true,
      parallel: false,
      inputs: ['user'],
      inputTemplate: '【】',
      inputMode: ['txt'],
      autoConfig: [0],
      role: c.role,
      reflowConditions: [],
      executeInterval: 0,
      inputPrompts: [],
      apiConfigId: 'default',
      review: false
    };
  });

  return {
    version: '2.0',
    description: workflow.description,
    maxStateBooks: 10,
    stateTypeLimit: 100,
    maxConsecutiveReflows: 3,
    maxReflowDepth: 100,
    mode: 'normal',
    apiConfigs,
    workflowStages,
    agents,
    categories: {},
    categoryGroups: []
  };
}

/**
 * 解析工作流行数据
 */
function parseWorkflowRow(row: Record<string, any>): WorkflowWithRoles {
  const config = JSON.parse(row.config || '{}');
  
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    version: row.version,
    config,
    is_active: row.is_active === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
    characters: getWorkflowCharacters(row.id)
  };
}
