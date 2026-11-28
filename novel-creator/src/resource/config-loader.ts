// ║  数据库配置加载器                                              ║
// ║  从 SQLite 数据库加载所有配置并分配资源                          ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module resource/config-loader
 */

import { resourceManager } from './manager';
import type { 
  Resource,
  APIResourceData, 
  WorkflowConfig, 
  AgentRole,
  WorkflowStage 
} from './types';
import { query, queryOne } from '../database/connection';
import type { Character } from '../database/characters';

/**
 * API 配置行
 */
interface APIConfigRow {
  id: number;
  name: string;
  type: string;
  provider: string;
  endpoint: string;
  api_key: string;
  model: string;
  max_tokens: number;
  temperature: number;
  top_p: number;
  timeout: number;
  retry_count: number;
  is_active: number;
}

/**
 * 工作流行
 */
interface WorkflowRow {
  id: number;
  name: string;
  description: string;
  version: string;
  config: string;
  is_active: number;
  auto_import: number;
  import_path: string;
}

/**
 * Agent 角色行
 */
interface AgentRow {
  id: number;
  workflow_id: number;
  stage_id: number;
  name: string;
  role: string;
  layer: string;
  character_id: number;
  api_config_id: number;
  inputs: string;
  outputs: string;
  params: string;
  order_index: number;
  required: number;
  parallel: number;
}

/**
 * 角色行
 */
interface CharacterRow {
  id: number;
  name: string;
  description: string;
  personality: string;
  scenario: string;
  first_mes: string;
  mes_example: string;
  creator_notes: string;
  system_prompt: string;
  post_history_instructions: string;
  alternate_greetings: string;
  tags: string;
  creator: string;
  character_version: string;
  avatar_path: string;
  extensions: string;
}

/**
 * 数据库配置加载器
 */
export class DatabaseConfigLoader {
  private loadedAPIResources: Map<number, Resource<APIResourceData>> = new Map();
  private loadedCharacterResources: Map<number, Resource> = new Map();
  private currentWorkflowConfig: WorkflowConfig | null = null;

  /**
   * 从数据库加载所有配置并分配资源
   */
  async loadAll(): Promise<void> {
    console.log('[ConfigLoader] 开始从数据库加载配置...');

    // 加载 API 配置
    await this.loadAPIConfigs();

    // 加载角色
    await this.loadCharacters();

    console.log('[ConfigLoader] 配置加载完成');
    console.log('[ConfigLoader] 资源统计:', resourceManager.getStats());
  }

  /**
   * 加载 API 配置
   */
  async loadAPIConfigs(): Promise<void> {
    const rows = query<APIConfigRow>(
      'SELECT * FROM api_configs WHERE is_active = 1'
    );

    for (const row of rows) {
      const apiData: APIResourceData = {
        provider: row.provider as APIResourceData['provider'],
        endpoint: row.endpoint,
        apiKey: row.api_key,
        model: row.model,
        maxTokens: row.max_tokens,
        temperature: row.temperature
      };

      const resourceType = row.type === 'llm' ? 'api.llm' 
        : row.type === 'image' ? 'api.image' 
        : 'api.audio';

      const resource = resourceManager.allocateAPI(
        resourceType,
        row.name,
        apiData
      );

      resourceManager.updateStatus(resource.id, 'ready');
      this.loadedAPIResources.set(row.id, resource);

      console.log(`[ConfigLoader] 加载 API 资源: ${row.name} (${row.type})`);
    }
  }

  /**
   * 加载角色
   */
  async loadCharacters(): Promise<void> {
    const rows = query<CharacterRow>(
      'SELECT * FROM characters ORDER BY name'
    );

    for (const row of rows) {
      const character: Character = {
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
        extensions: JSON.parse(row.extensions || '{}')
      };

      const resource = resourceManager.allocate({
        type: 'file.card',
        name: `${row.name}_char`,
        data: character,
        metadata: { characterId: row.id, avatarPath: row.avatar_path }
      });

      resourceManager.updateStatus(resource.id, 'ready');
      this.loadedCharacterResources.set(row.id, resource);
    }

    console.log(`[ConfigLoader] 加载 ${rows.length} 个角色资源`);
  }

  /**
   * 加载指定工作流的完整配置
   */
  async loadWorkflowConfig(workflowId: number): Promise<WorkflowConfig | null> {
    // 获取工作流信息
    const workflowRow = queryOne<WorkflowRow>(
      'SELECT * FROM workflows WHERE id = ?',
      [workflowId]
    );

    if (!workflowRow) {
      console.error(`[ConfigLoader] 未找到工作流: ${workflowId}`);
      return null;
    }

    // 获取工作流阶段
    const stageRows = query<{ id: number; name: string; stage_order: number; mode: string; conditions: string }>(
      'SELECT * FROM workflow_stages WHERE workflow_id = ? ORDER BY stage_order',
      [workflowId]
    );

    const stages: WorkflowStage[] = stageRows.map(row => ({
      id: `stage_${row.id}`,
      name: row.name,
      agents: [], // 稍后填充
      mode: row.mode as 'parallel' | 'sequential',
      conditions: JSON.parse(row.conditions || '[]')
    }));

    // 获取 Agent 角色
    const agentRows = query<AgentRow>(
      'SELECT * FROM workflow_agents WHERE workflow_id = ? ORDER BY order_index',
      [workflowId]
    );

    const agents: AgentRole[] = [];
    const apiConfigMap = new Map(this.loadedAPIResources.entries());

    for (const row of agentRows) {
      // 获取角色信息
      let characterName = '';
      let characterData: Character | null = null;
      
      if (row.character_id) {
        const charResource = this.loadedCharacterResources.get(row.character_id);
        if (charResource) {
          characterData = charResource.data as Character;
          characterName = characterData.name;
        }
      }

      // 获取 API 配置
      let apiConfig: APIResourceData | undefined;
      if (row.api_config_id) {
        const apiResource = this.loadedAPIResources.get(row.api_config_id);
        if (apiResource) {
          apiConfig = apiResource.data;
        }
      }

      // 分析依赖
      const dependencies: string[] = [];
      if (row.api_config_id && apiConfig) {
        const apiResource = this.loadedAPIResources.get(row.api_config_id);
        if (apiResource) {
          dependencies.push(apiResource.id);
        }
      }

      const agent: AgentRole = {
        id: `agent_${row.id}`,
        name: row.name,
        role: row.role,
        layer: row.layer,
        characterId: row.character_id || 0,
        characterName,
        apiConfigId: row.api_config_id ? `api_${row.api_config_id}` : 'default',
        inputs: JSON.parse(row.inputs || '["user"]'),
        outputs: JSON.parse(row.outputs || '["result"]'),
        dependencies
      };

      agents.push(agent);

      // 将 agent 添加到对应阶段
      const stage = stages.find(s => s.id === `stage_${row.stage_id}`);
      if (stage) {
        stage.agents.push(agent.id);
      }
    }

    // 构建 API 配置映射
    const apiConfigs: Record<string, APIResourceData> = {};
    for (const [id, resource] of this.loadedAPIResources) {
      apiConfigs[`api_${id}`] = resource.data;
    }

    const config: WorkflowConfig = {
      id: workflowRow.id,
      name: workflowRow.name,
      description: workflowRow.description,
      version: workflowRow.version,
      stages,
      agents,
      apiConfigs,
      resources: []
    };

    this.currentWorkflowConfig = config;
    console.log(`[ConfigLoader] 加载工作流配置: ${workflowRow.name} (${agents.length} agents, ${stages.length} stages)`);

    return config;
  }

  /**
   * 获取当前加载的工作流配置
   */
  getCurrentWorkflowConfig(): WorkflowConfig | null {
    return this.currentWorkflowConfig;
  }

  /**
   * 获取活跃工作流配置
   */
  async loadActiveWorkflowConfig(): Promise<WorkflowConfig | null> {
    const row = queryOne<{ id: number }>(
      'SELECT id FROM workflows WHERE is_active = 1 LIMIT 1'
    );

    if (!row) {
      console.log('[ConfigLoader] 没有活跃的工作流');
      return null;
    }

    return this.loadWorkflowConfig(row.id);
  }

  /**
   * 获取角色资源
   */
  getCharacterResource(characterId: number): Resource | undefined {
    return this.loadedCharacterResources.get(characterId);
  }

  /**
   * 获取 API 资源
   */
  getAPIResource(apiConfigId: number): Resource<APIResourceData> | undefined {
    return this.loadedAPIResources.get(apiConfigId);
  }

  /**
   * 重新加载配置
   */
  async reload(): Promise<void> {
    // 释放所有现有资源
    resourceManager.releaseAll();
    this.loadedAPIResources.clear();
    this.loadedCharacterResources.clear();
    this.currentWorkflowConfig = null;

    // 重新加载
    await this.loadAll();
  }

  /**
   * 获取所有 API 资源
   */
  getAllAPIResources(): Resource<APIResourceData>[] {
    return Array.from(this.loadedAPIResources.values());
  }

  /**
   * 获取所有角色资源
   */
  getAllCharacterResources(): Resource[] {
    return Array.from(this.loadedCharacterResources.values());
  }
}

// 单例实例
export const configLoader = new DatabaseConfigLoader();

// 便捷函数
export async function loadAllConfig(): Promise<void> {
  return configLoader.loadAll();
}

export async function loadWorkflow(workflowId: number): Promise<WorkflowConfig | null> {
  return configLoader.loadWorkflowConfig(workflowId);
}

export async function loadActiveWorkflow(): Promise<WorkflowConfig | null> {
  return configLoader.loadActiveWorkflowConfig();
}
