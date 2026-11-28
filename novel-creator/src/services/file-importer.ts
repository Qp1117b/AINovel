// ║  文件批量导入服务                                              ║
// ║  从 configs/ 和 agents/ 目录批量导入工作流和角色到数据库          ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module services/file-importer
 * 
 * Browser-compatible batch import service.
 * Uses Electron IPC to read files from disk, parses JSON, and populates the database.
 * Works in conjunction with SillyTavern's Electron environment.
 */

import { characterToCard, importFromV2JSON, type CharacterCardV2 } from '../generators/character-card';
import { createCharacter, getAllCharacters, type Character } from '../database/characters';
import { createWorkflow, getWorkflowByName, getAllWorkflows, type WorkflowConfig as DBWorkflowConfig } from '../database/workflows';
import { createWorkflowStage, getWorkflowStages, createWorkflowAgent, getWorkflowAgents } from '../database/workflow-stages';
import { createAPIConfig, getAPIConfigByName, getAllAPIConfigs } from '../database/api-configs';

export interface ImportOptions {
  configsDir?: string;
  agentsDir?: string;
  overwrite?: boolean;
  skipExisting?: boolean;
}

export interface ImportResult {
  success: boolean;
  workflowsImported: number;
  charactersImported: number;
  apiConfigsImported: number;
  errors: string[];
  warnings: string[];
}

interface WorkflowConfigJSON {
  version?: string;
  description?: string;
  mode?: string;
  maxStateBooks?: number;
  stateTypeLimit?: number;
  maxConsecutiveReflows?: number;
  maxReflowDepth?: number;
  workflowStages?: Array<{
    stage?: number;
    id?: string;
    name?: string;
    color?: string;
    description?: string;
    agents?: string[];
    mode?: string;
  }>;
  agents?: Record<string, {
    name?: string;
    displayName?: string;
    hover?: string;
    role?: string;
    stage?: string;
    order?: number;
    required?: boolean;
    parallel?: boolean;
    inputs?: string[];
    inputTemplate?: string;
    inputMode?: string[];
    autoConfig?: number[];
    inputPrompts?: string[];
    outputs?: string[];
    description?: string;
    reflowConditions?: string[];
    executeInterval?: number;
    apiConfigId?: string;
    review?: boolean;
  }>;
  categories?: Record<string, unknown>;
  categoryGroups?: unknown[];
  extensions?: Record<string, unknown>;
  apiConfigs?: Record<string, {
    type?: string;
    source?: string;
    mode?: string;
    apiUrl?: string;
    key?: string;
    model?: string;
    maxTokens?: number;
    temperature?: number;
  }>;
}

interface AgentCardJSON {
  spec?: string;
  spec_version?: string;
  data?: {
    name?: string;
    description?: string;
    personality?: string;
    scenario?: string;
    first_mes?: string;
    alternate_greetings?: string[];
    system_prompt?: string;
    post_history_instructions?: string;
    creator_notes?: string;
    creator?: string;
    character_version?: string;
    tags?: string[];
    extensions?: Record<string, unknown>;
  };
}

const DEFAULT_CONFIGS_DIR = './configs';
const DEFAULT_AGENTS_DIR = './agents';

class FileImporter {
  private baseDir: string;

  constructor(baseDir: string = '') {
    this.baseDir = baseDir;
  }

  private async electronReadDir(dirPath: string): Promise<string[]> {
    if (typeof window !== 'undefined' && (window as any).electronAPI) {
      try {
        const result = await (window as any).electronAPI.invoke('fs.readDir', dirPath);
        return Array.isArray(result) ? result : [];
      } catch {
        return [];
      }
    }
    return [];
  }

  private async electronReadFile(filepath: string): Promise<string | null> {
    if (typeof window !== 'undefined' && (window as any).electronAPI) {
      try {
        const result = await (window as any).electronAPI.invoke('fs.readFile', filepath, 'utf8');
        return result;
      } catch {
        return null;
      }
    }
    return null;
  }

  private async electronFileExists(filepath: string): Promise<boolean> {
    if (typeof window !== 'undefined' && (window as any).electronAPI) {
      try {
        return await (window as any).electronAPI.invoke('fs.exists', filepath);
      } catch {
        return false;
      }
    }
    return false;
  }

  private resolvePath(relativePath: string): string {
    if (this.baseDir && !relativePath.startsWith('/') && !relativePath.match(/^[A-Za-z]:/)) {
      return `${this.baseDir}/${relativePath}`;
    }
    return relativePath;
  }

  private parseWorkflowConfig(json: string): WorkflowConfigJSON | null {
    try {
      const parsed = JSON.parse(json);
      if (!parsed.workflowStages && !parsed.agents) {
        return null;
      }
      return parsed as WorkflowConfigJSON;
    } catch {
      return null;
    }
  }

  private parseAgentCard(json: string): AgentCardJSON | null {
    try {
      const parsed = JSON.parse(json);
      if (parsed.spec !== 'chara_card_v2' && parsed.spec !== 'chara_card_v3') {
        return null;
      }
      return parsed as AgentCardJSON;
    } catch {
      return null;
    }
  }

  async importAllCharacters(options: ImportOptions = {}): Promise<{ imported: number; skipped: number; errors: string[] }> {
    const agentsDir = this.resolvePath(options.agentsDir || DEFAULT_AGENTS_DIR);
    const result = { imported: 0, skipped: 0, errors: [] as string[] };

    const existingChars = getAllCharacters();
    const existingNames = new Set(existingChars.map(c => c.name));

    const subdirs = ['general', 'illustrated-novel', 'interactive', 'workshop'];

    for (const subdir of subdirs) {
      const fullPath = `${agentsDir}/${subdir}`;
      const files = await this.electronReadDir(fullPath);
      
      for (const file of files) {
        if (!file.endsWith('.json')) continue;
        
        const filePath = `${fullPath}/${file}`;
        const content = await this.electronReadFile(filePath);
        if (!content) {
          result.errors.push(`无法读取文件: ${filePath}`);
          continue;
        }

        const card = this.parseAgentCard(content);
        if (!card || !card.data) {
          continue;
        }

        const charName = card.data.name || `Unknown_${file}`;
        
        if (existingNames.has(charName)) {
          if (options.skipExisting) {
            result.skipped++;
            continue;
          }
          if (!options.overwrite) {
            result.skipped++;
            continue;
          }
        }

        const char = importFromV2JSON(content);
        if (char) {
          const id = createCharacter(char);
          if (id > 0) {
            result.imported++;
          } else {
            result.errors.push(`创建角色失败: ${charName}`);
          }
        } else {
          const altChar: Character = {
            name: charName,
            description: card.data.description || '',
            personality: card.data.personality || '',
            scenario: card.data.scenario || '',
            first_mes: card.data.first_mes || '',
            mes_example: '',
            creator_notes: card.data.creator_notes || '',
            system_prompt: card.data.system_prompt || '',
            post_history_instructions: card.data.post_history_instructions || '',
            alternate_greetings: card.data.alternate_greetings || [],
            tags: card.data.tags || [],
            creator: card.data.creator || 'Imported',
            character_version: card.data.character_version || '1.0',
            extensions: card.data.extensions || {}
          };
          const id = createCharacter(altChar);
          if (id > 0) {
            result.imported++;
          } else {
            result.errors.push(`创建角色失败: ${charName}`);
          }
        }
      }
    }

    return result;
  }

  async importAllWorkflowConfigs(options: ImportOptions = {}): Promise<{ imported: number; skipped: number; errors: string[] }> {
    const configsDir = this.resolvePath(options.configsDir || DEFAULT_CONFIGS_DIR);
    const result = { imported: 0, skipped: 0, errors: [] as string[] };

    const existingWorkflows = getAllWorkflows();
    const existingNames = new Set(existingWorkflows.map(w => w.name));

    const files = await this.electronReadDir(configsDir);
    
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      
      const filePath = `${configsDir}/${file}`;
      const content = await this.electronReadFile(filePath);
      if (!content) {
        result.errors.push(`无法读取文件: ${filePath}`);
        continue;
      }

      const config = this.parseWorkflowConfig(content);
      if (!config) {
        result.errors.push(`无效的工作流配置: ${filePath}`);
        continue;
      }

      const workflowName = config.description?.split('\n')[0] || file.replace('.json', '');
      
      if (existingNames.has(workflowName)) {
        if (options.skipExisting) {
          result.skipped++;
          continue;
        }
        if (!options.overwrite) {
          result.skipped++;
          continue;
        }
      }

      try {
        const workflowId = this.importWorkflowConfig(config, workflowName);
        if (workflowId > 0) {
          result.imported++;
        } else {
          result.errors.push(`创建工作流失败: ${workflowName}`);
        }
      } catch (e) {
        result.errors.push(`导入工作流失败 ${workflowName}: ${e instanceof Error ? e.message : 'Unknown error'}`);
      }
    }

    return result;
  }

  private importWorkflowConfig(config: WorkflowConfigJSON, name: string): number {
    const dbConfig: DBWorkflowConfig = {
      version: config.version || '2.0',
      description: config.description || '',
      mode: config.mode,
      maxStateBooks: config.maxStateBooks,
      stateTypeLimit: config.stateTypeLimit,
      maxConsecutiveReflows: config.maxConsecutiveReflows,
      maxReflowDepth: config.maxReflowDepth,
      workflowStages: config.workflowStages as any,
      agents: config.agents as any,
      categories: config.categories,
      categoryGroups: config.categoryGroups,
      extensions: config.extensions
    };

    const workflowId = createWorkflow(name, config.description || '', dbConfig);

    const agentNameToCharId = new Map<string, number>();
    const allChars = getAllCharacters();
    for (const char of allChars) {
      agentNameToCharId.set(char.name, char.id);
    }

    if (config.apiConfigs) {
      for (const [apiId, apiConfig] of Object.entries(config.apiConfigs)) {
        const existing = getAPIConfigByName(apiId);
        if (!existing) {
          const providerMap: Record<string, 'openai' | 'anthropic' | 'local' | 'custom'> = {
            openai: 'openai',
            anthropic: 'anthropic',
            local: 'local'
          };
          const provider = providerMap[apiConfig.source || ''] || 'custom';
          createAPIConfig({
            name: apiId,
            type: apiConfig.type === 'image' ? 'image' : apiConfig.type === 'audio' ? 'audio' : 'llm',
            provider,
            endpoint: apiConfig.apiUrl || '',
            api_key: apiConfig.key || '',
            model: apiConfig.model || '',
            max_tokens: apiConfig.maxTokens || 4096,
            temperature: apiConfig.temperature ?? 0.7,
            top_p: 1.0,
            timeout: 60000,
            retry_count: 3,
            metadata: {},
            is_active: 1
          });
        }
      }
    }

    const allApiConfigs = getAllAPIConfigs();
    const apiNameToId = new Map<string, number>();
    for (const api of allApiConfigs) {
      apiNameToId.set(api.name, api.id);
    }

    if (config.workflowStages) {
      for (const stage of config.workflowStages) {
        const stageId = createWorkflowStage(
          workflowId,
          stage.name || stage.id || `stage_${stage.stage}`,
          stage.mode === 'serial' ? 'sequential' : 'parallel',
          stage.stage
        );

        if (stage.agents && config.agents) {
          for (const agentRoleId of stage.agents) {
            const agentDef = config.agents[agentRoleId];
            if (!agentDef) continue;

            const charId = agentNameToCharId.get(agentDef.name || agentRoleId) || null;
            const apiConfigId = agentDef.apiConfigId ? apiNameToId.get(agentDef.apiConfigId) || null : null;

            const inputs = Array.isArray(agentDef.inputs) ? agentDef.inputs : [];
            const outputs = Array.isArray(agentDef.outputs) ? agentDef.outputs : ['result'];

            createWorkflowAgent(
              workflowId,
              agentDef.displayName || agentDef.name || agentRoleId,
              agentRoleId,
              {
                stageId,
                layer: agentDef.stage || 'default',
                characterId: charId,
                apiConfigId,
                inputs: inputs,
                outputs: outputs,
                params: {},
                required: agentDef.required !== false,
                parallel: agentDef.parallel === true
              }
            );
          }
        }
      }
    }

    return workflowId;
  }

  async scanAndImport(options: ImportOptions = {}): Promise<ImportResult> {
    const result: ImportResult = {
      success: false,
      workflowsImported: 0,
      charactersImported: 0,
      apiConfigsImported: 0,
      errors: [],
      warnings: []
    };

    try {
      const charResult = await this.importAllCharacters(options);
      result.charactersImported = charResult.imported;
      result.errors.push(...charResult.errors);

      const wfResult = await this.importAllWorkflowConfigs(options);
      result.workflowsImported = wfResult.imported;
      result.errors.push(...wfResult.errors);

      const allApiConfigs = getAllAPIConfigs();
      result.apiConfigsImported = allApiConfigs.length;

      result.success = result.errors.length === 0;
    } catch (e) {
      result.errors.push(e instanceof Error ? e.message : 'Unknown import error');
      result.success = false;
    }

    return result;
  }

  getStats(): { characters: number; workflows: number; apiConfigs: number } {
    return {
      characters: getAllCharacters().length,
      workflows: getAllWorkflows().length,
      apiConfigs: getAllAPIConfigs().length
    };
  }
}

let fileImporterInstance: FileImporter | null = null;

export function getFileImporter(baseDir?: string): FileImporter {
  if (!fileImporterInstance) {
    fileImporterInstance = new FileImporter(baseDir);
  }
  return fileImporterInstance;
}

export async function importAllFromFiles(options: ImportOptions = {}): Promise<ImportResult> {
  return getFileImporter().scanAndImport(options);
}

export function getImportStats(): { characters: number; workflows: number; apiConfigs: number } {
  return getFileImporter().getStats();
}

export { FileImporter };
