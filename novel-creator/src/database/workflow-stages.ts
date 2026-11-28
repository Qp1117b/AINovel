// ║  工作流阶段和 Agent 管理                                        ║
// ║  工作流阶段和 Agent 角色的 CRUD 操作                              ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module database/workflow-stages
 */

import { query, queryOne, run, insertAndGetId, transaction } from './connection';

export interface WorkflowStageRow {
  id: number;
  workflow_id: number;
  name: string;
  stage_order: number;
  mode: 'parallel' | 'sequential';
  conditions: string;
  metadata: string;
}

export interface WorkflowAgentRow {
  id: number;
  workflow_id: number;
  stage_id: number;
  name: string;
  role: string;
  layer: string;
  character_id: number | null;
  api_config_id: number | null;
  inputs: string;
  outputs: string;
  params: string;
  order_index: number;
  required: number;
  parallel: number;
}

/**
 * 创建工作流阶段
 */
export function createWorkflowStage(
  workflowId: number,
  name: string,
  mode: 'parallel' | 'sequential' = 'parallel',
  order?: number
): number {
  const orderIndex = order ?? getMaxStageOrder(workflowId) + 1;
  
  return insertAndGetId(
    `INSERT INTO workflow_stages (workflow_id, name, stage_order, mode, conditions, metadata)
     VALUES (?, ?, ?, ?, '[]', '{}')`,
    [workflowId, name, orderIndex, mode]
  );
}

/**
 * 更新工作流阶段
 */
export function updateWorkflowStage(
  id: number,
  updates: Partial<{
    name: string;
    stage_order: number;
    mode: 'parallel' | 'sequential';
    conditions: string[];
    metadata: Record<string, unknown>;
  }>
): boolean {
  const fields: string[] = [];
  const params: unknown[] = [];

  if (updates.name !== undefined) {
    fields.push('name = ?');
    params.push(updates.name);
  }
  if (updates.stage_order !== undefined) {
    fields.push('stage_order = ?');
    params.push(updates.stage_order);
  }
  if (updates.mode !== undefined) {
    fields.push('mode = ?');
    params.push(updates.mode);
  }
  if (updates.conditions !== undefined) {
    fields.push('conditions = ?');
    params.push(JSON.stringify(updates.conditions));
  }
  if (updates.metadata !== undefined) {
    fields.push('metadata = ?');
    params.push(JSON.stringify(updates.metadata));
  }

  if (fields.length === 0) return false;

  params.push(id);
  return run(`UPDATE workflow_stages SET ${fields.join(', ')} WHERE id = ?`, params) > 0;
}

/**
 * 删除工作流阶段
 */
export function deleteWorkflowStage(id: number): boolean {
  return run('DELETE FROM workflow_stages WHERE id = ?', [id]) > 0;
}

/**
 * 获取工作流的所有阶段
 */
export function getWorkflowStages(workflowId: number): WorkflowStageRow[] {
  return query<WorkflowStageRow>(
    'SELECT * FROM workflow_stages WHERE workflow_id = ? ORDER BY stage_order',
    [workflowId]
  );
}

/**
 * 获取单个阶段
 */
export function getWorkflowStage(id: number): WorkflowStageRow | null {
  return queryOne<WorkflowStageRow>(
    'SELECT * FROM workflow_stages WHERE id = ?',
    [id]
  );
}

/**
 * 获取阶段最大排序号
 */
function getMaxStageOrder(workflowId: number): number {
  const row = queryOne<{ max_order: number }>(
    'SELECT MAX(stage_order) as max_order FROM workflow_stages WHERE workflow_id = ?',
    [workflowId]
  );
  return row?.max_order || 0;
}

/**
 * 创建 Agent 角色
 */
export function createWorkflowAgent(
  workflowId: number,
  name: string,
  role: string,
  options: Partial<{
    stageId: number;
    layer: string;
    characterId: number;
    apiConfigId: number;
    inputs: string[];
    outputs: string[];
    params: Record<string, unknown>;
    required: boolean;
    parallel: boolean;
  }> = {}
): number {
  const orderIndex = options.stageId ? getMaxAgentOrder(options.stageId) + 1 : 0;

  return insertAndGetId(
    `INSERT INTO workflow_agents 
     (workflow_id, stage_id, name, role, layer, character_id, api_config_id, 
      inputs, outputs, params, order_index, required, parallel)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      workflowId,
      options.stageId || null,
      name,
      role,
      options.layer || 'default',
      options.characterId || null,
      options.apiConfigId || null,
      JSON.stringify(options.inputs || ['user']),
      JSON.stringify(options.outputs || ['result']),
      JSON.stringify(options.params || {}),
      orderIndex,
      options.required !== false ? 1 : 0,
      options.parallel ? 1 : 0
    ]
  );
}

/**
 * 更新 Agent 角色
 */
export function updateWorkflowAgent(
  id: number,
  updates: Partial<{
    name: string;
    role: string;
    layer: string;
    stageId: number;
    characterId: number;
    apiConfigId: number;
    inputs: string[];
    outputs: string[];
    params: Record<string, unknown>;
    required: boolean;
    parallel: boolean;
    orderIndex: number;
  }>
): boolean {
  const fields: string[] = [];
  const params: unknown[] = [];

  if (updates.name !== undefined) {
    fields.push('name = ?');
    params.push(updates.name);
  }
  if (updates.role !== undefined) {
    fields.push('role = ?');
    params.push(updates.role);
  }
  if (updates.layer !== undefined) {
    fields.push('layer = ?');
    params.push(updates.layer);
  }
  if (updates.stageId !== undefined) {
    fields.push('stage_id = ?');
    params.push(updates.stageId);
  }
  if (updates.characterId !== undefined) {
    fields.push('character_id = ?');
    params.push(updates.characterId);
  }
  if (updates.apiConfigId !== undefined) {
    fields.push('api_config_id = ?');
    params.push(updates.apiConfigId);
  }
  if (updates.inputs !== undefined) {
    fields.push('inputs = ?');
    params.push(JSON.stringify(updates.inputs));
  }
  if (updates.outputs !== undefined) {
    fields.push('outputs = ?');
    params.push(JSON.stringify(updates.outputs));
  }
  if (updates.params !== undefined) {
    fields.push('params = ?');
    params.push(JSON.stringify(updates.params));
  }
  if (updates.required !== undefined) {
    fields.push('required = ?');
    params.push(updates.required ? 1 : 0);
  }
  if (updates.parallel !== undefined) {
    fields.push('parallel = ?');
    params.push(updates.parallel ? 1 : 0);
  }
  if (updates.orderIndex !== undefined) {
    fields.push('order_index = ?');
    params.push(updates.orderIndex);
  }

  if (fields.length === 0) return false;

  params.push(id);
  return run(`UPDATE workflow_agents SET ${fields.join(', ')} WHERE id = ?`, params) > 0;
}

/**
 * 删除 Agent 角色
 */
export function deleteWorkflowAgent(id: number): boolean {
  return run('DELETE FROM workflow_agents WHERE id = ?', [id]) > 0;
}

/**
 * 获取工作流的所有 Agent
 */
export function getWorkflowAgents(workflowId: number): WorkflowAgentRow[] {
  return query<WorkflowAgentRow>(
    'SELECT * FROM workflow_agents WHERE workflow_id = ? ORDER BY order_index',
    [workflowId]
  );
}

/**
 * 获取指定阶段的 Agent
 */
export function getStageAgents(stageId: number): WorkflowAgentRow[] {
  return query<WorkflowAgentRow>(
    'SELECT * FROM workflow_agents WHERE stage_id = ? ORDER BY order_index',
    [stageId]
  );
}

/**
 * 获取单个 Agent
 */
export function getWorkflowAgent(id: number): WorkflowAgentRow | null {
  return queryOne<WorkflowAgentRow>(
    'SELECT * FROM workflow_agents WHERE id = ?',
    [id]
  );
}

/**
 * 获取 Agent 最大排序号
 */
function getMaxAgentOrder(stageId: number): number {
  const row = queryOne<{ max_order: number }>(
    'SELECT MAX(order_index) as max_order FROM workflow_agents WHERE stage_id = ?',
    [stageId]
  );
  return row?.max_order || 0;
}

/**
 * 批量创建 Agent
 */
export function batchCreateAgents(
  workflowId: number,
  agents: Array<{
    name: string;
    role: string;
    stageId?: number;
    layer?: string;
    characterId?: number;
    apiConfigId?: number;
  }>
): number[] {
  const ids: number[] = [];

  transaction(() => {
    for (const agent of agents) {
      const id = createWorkflowAgent(workflowId, agent.name, agent.role, {
        stageId: agent.stageId,
        layer: agent.layer,
        characterId: agent.characterId,
        apiConfigId: agent.apiConfigId
      });
      ids.push(id);
    }
  });

  return ids;
}

/**
 * 移动 Agent 到其他阶段
 */
export function moveAgentToStage(agentId: number, newStageId: number): boolean {
  return updateWorkflowAgent(agentId, { stageId: newStageId });
}

/**
 * 复制工作流（包括所有阶段和 Agent）
 */
export function duplicateWorkflow(
  sourceWorkflowId: number,
  newName: string
): number | null {
  // 获取源工作流
  const sourceWorkflow = queryOne<{
    id: number;
    description: string;
    version: string;
    config: string;
  }>(
    'SELECT * FROM workflows WHERE id = ?',
    [sourceWorkflowId]
  );

  if (!sourceWorkflow) return null;

  // 创建新的工作流
  const newWorkflowId = insertAndGetId(
    `INSERT INTO workflows (name, description, version, config)
     VALUES (?, ?, ?, ?)`,
    [newName, sourceWorkflow.description, sourceWorkflow.version, sourceWorkflow.config]
  );

  // 复制阶段
  const stages = getWorkflowStages(sourceWorkflowId);
  const stageIdMap = new Map<number, number>();

  transaction(() => {
    for (const stage of stages) {
      const newStageId = createWorkflowStage(
        newWorkflowId,
        stage.name,
        stage.mode as 'parallel' | 'sequential',
        stage.stage_order
      );
      stageIdMap.set(stage.id, newStageId);
    }

    // 复制 Agent
    const agents = getWorkflowAgents(sourceWorkflowId);
    for (const agent of agents) {
      createWorkflowAgent(newWorkflowId, agent.name, agent.role, {
        stageId: stageIdMap.get(agent.stage_id) || undefined,
        layer: agent.layer,
        characterId: agent.character_id || undefined,
        apiConfigId: agent.api_config_id || undefined,
        inputs: JSON.parse(agent.inputs),
        outputs: JSON.parse(agent.outputs),
        params: JSON.parse(agent.params),
        required: agent.required === 1,
        parallel: agent.parallel === 1
      });
    }
  });

  return newWorkflowId;
}

/**
 * 删除工作流及其所有阶段和 Agent
 */
export function deleteWorkflowComplete(workflowId: number): boolean {
  // 外键会级联删除阶段和 Agent
  return run('DELETE FROM workflows WHERE id = ?', [workflowId]) > 0;
}
