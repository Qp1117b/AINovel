// ║  自动导入服务                                                   ║
// ║  从数据库自动生成角色卡并导入到 SillyTavern                     ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module services/auto-import
 */

import type { Character } from '../database/characters';
import type { WorkflowWithRoles, WorkflowConfig } from '../database/workflows';
import { initDatabase, saveToIndexedDB, getAllCharacters, getAllWorkflows, getActiveWorkflow } from '../database';
import { generateWorkflowConfig } from '../database/workflows';
import { characterToCard } from '../generators/character-card';
import { importViaAPI, importToDirectory, getCharactersDirectory, type SillyTavernConfig, type ImportResult } from '../importers/sillytavern';
import type { Workflow } from '../core/workflow';

export interface AutoImportConfig {
  dbPath: string;
  sillytavern?: SillyTavernConfig;
  charactersDir?: string;
}

export interface AutoImportResult {
  charactersImported: number;
  charactersFailed: number;
  workflowsGenerated: number;
  errors: string[];
}

/**
 * 自动导入所有角色到 SillyTavern
 */
export async function importAllCharacters(
  config: AutoImportConfig
): Promise<AutoImportResult> {
  const result: AutoImportResult = {
    charactersImported: 0,
    charactersFailed: 0,
    workflowsGenerated: 0,
    errors: []
  };

  // 初始化数据库（使用 IndexedDB 持久化）
  await initDatabase({ location: 'indexeddb' });

  // 获取所有角色
  const characters = getAllCharacters();
  console.log(`[AutoImport] Found ${characters.length} characters in database`);

  for (const char of characters) {
    const importResult = await importCharacter(config, char);
    
    if (importResult.success) {
      result.charactersImported++;
    } else {
      result.charactersFailed++;
      if (importResult.error) {
        result.errors.push(`${char.name}: ${importResult.error}`);
      }
    }
  }

  // 生成工作流配置
  const workflows = getAllWorkflows();
  result.workflowsGenerated = workflows.length;

  console.log(`[AutoImport] Complete: ${result.charactersImported} imported, ${result.charactersFailed} failed`);

  return result;
}

/**
 * 导入单个角色
 */
export async function importCharacter(
  config: AutoImportConfig,
  character: Character
): Promise<ImportResult> {
  // 生成角色卡
  const card = characterToCard(character);
  const cardJson = JSON.stringify(card);

  // 如果配置了 SillyTavern API，使用 API 导入
  if (config.sillytavern) {
    return importViaAPI(config.sillytavern, character);
  }

  // 如果配置了目录，直接写入
  if (config.charactersDir) {
    return importToDirectory(config.charactersDir, character);
  }

  // 如果都没有，使用默认目录
  // 这个路径需要根据实际情况调整
  const defaultDir = getCharactersDirectory('./data');
  return importToDirectory(defaultDir, character);
}

/**
 * 为工作流生成 v2 配置文件
 */
export function generateV2ConfigFile(workflowId: number): string | null {
  const config = generateWorkflowConfig(workflowId);
  if (!config) return null;
  return JSON.stringify(config, null, 2);
}

/**
 * 导出工作流配置到文件
 */
export async function exportWorkflowConfig(
  config: AutoImportConfig,
  workflowId: number,
  outputPath: string
): Promise<boolean> {
  try {
    const workflowConfig = generateV2ConfigFile(workflowId);
    if (!workflowConfig) return false;

    if (typeof window !== 'undefined' && (window as any).electronAPI) {
      await (window as any).electronAPI.invoke('fs.writeFile', outputPath, workflowConfig);
      return true;
    }

    if (typeof navigator !== 'undefined' && navigator.storage) {
      const blob = new Blob([workflowConfig], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = outputPath.split('/').pop() || 'workflow.json';
      a.click();
      URL.revokeObjectURL(url);
      return true;
    }

    console.warn('[AutoImport] No file system available for export');
    return false;
  } catch {
    return false;
  }
}

/**
 * 初始化数据库并创建示例数据
 */
export async function initWithSampleData(dbPath: string): Promise<void> {
  // 初始化数据库（使用 IndexedDB 持久化）
  await initDatabase({ location: 'indexeddb' });

  // 检查是否已有角色
  const characters = getAllCharacters();
  if (characters.length > 0) {
    console.log('[AutoImport] Database already has characters, skipping sample data');
    return;
  }

  console.log('[AutoImport] Creating sample characters...');

  // 创建示例角色
  const sampleCharacters = [
    {
      name: '最终文章师',
      description: '负责将所有素材整合成最终小说章节',
      personality: '专业、高效文风流畅',
      scenario: '小说创作场景',
      first_mes: '你好，我是最终文章师，准备好创作了吗？',
      system_prompt: '你是一个专业的小说编辑，擅长将素材整合成精美的文字。',
      tags: ['文章师', '创作', '编辑']
    },
    {
      name: '剧情概览师',
      description: '负责概述剧情发展和世界观设定',
      personality: '宏观视角善于规划',
      scenario: '小说策划阶段',
      first_mes: '让我来帮你规划故事的宏大蓝图',
      system_prompt: '你是一个资深编剧，擅长构建世界观和剧情框架。',
      tags: ['策划', '世界观', '剧情']
    },
    {
      name: '状态优化师',
      description: '优化和管理状态书中的状态条目',
      personality: '细致有条理',
      scenario: '状态管理场景',
      first_mes: '我来帮你整理和优化状态信息',
      system_prompt: '你是一个专业的状态管理器，确保信息清晰有序。',
      tags: ['状态管理', '优化']
    },
    {
      name: '生图师',
      description: '根据描述生成图像提示词',
      personality: '富有创造力',
      scenario: '图像生成场景',
      first_mes: '让我为你创作一幅精美的图像',
      system_prompt: '你是一个专业的图像Prompt工程师，擅长描述场景和人物。',
      tags: ['图像', 'Prompt', '创作']
    }
  ];

  // 导入 createCharacter
  const { createCharacter } = await import('../database/characters');
  
  for (const char of sampleCharacters) {
    createCharacter(char);
  }

  console.log(`[AutoImport] Created ${sampleCharacters.length} sample characters`);
}

/**
 * 获取数据库统计信息
 */
export function getDatabaseStats(dbPath: string): {
  characters: number;
  workflows: number;
  categories: number;
} {
  // 注意：这个函数需要在数据库已初始化的情况下调用
  try {
    const characters = getAllCharacters();
    const workflows = getAllWorkflows();

    return {
      characters: characters.length,
      workflows: workflows.length,
      categories: 0 // TODO: 添加分类统计
    };
  } catch {
    return {
      characters: 0,
      workflows: 0,
      categories: 0
    };
  }
}
