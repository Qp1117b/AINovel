// ║  系统初始化管理器                                              ║
// ║  管理系统启动、资源加载和初始化流程                              ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module system/initializer
 */

import { resourceManager } from '../resource/manager';
import { configLoader, loadAllConfig, loadActiveWorkflow } from '../resource/config-loader';
import { autoImportService } from '../resource/auto-import';
import { initDatabase, getDatabase, closeDatabase } from '../database/connection';
import { getActiveWorkflow } from '../database/workflows';
import { importAllFromFiles, getImportStats } from '../services/file-importer';
import type { WorkflowConfig, AutoImportConfig } from '../resource/types';

export interface InitOptions {
  loadDatabase?: boolean;
  loadAPIConfigs?: boolean;
  loadCharacters?: boolean;
  loadActiveWorkflow?: boolean;
  enableAutoImport?: boolean;
  autoImportConfig?: Partial<AutoImportConfig>;
  importFromFiles?: boolean;
  configsDir?: string;
  agentsDir?: string;
  onProgress?: (stage: InitStage) => void;
  onError?: (error: Error, stage: InitStage) => void;
}

export interface InitStage {
  name: string;
  status: 'pending' | 'running' | 'completed' | 'error';
  progress: number;
  message?: string;
}

export interface InitResult {
  success: boolean;
  stages: InitStage[];
  workflow?: WorkflowConfig | null;
  error?: Error;
  duration: number;
}

const DEFAULT_OPTIONS: InitOptions = {
  loadDatabase: true,
  loadAPIConfigs: true,
  loadCharacters: true,
  loadActiveWorkflow: true,
  enableAutoImport: false,
  importFromFiles: true
};

/**
 * 系统初始化管理器
 */
export class SystemInitializer {
  private stages: Map<string, InitStage> = new Map();
  private isInitialized = false;
  private initResult: InitResult | null = null;

  /**
   * 初始化系统
   */
  async initialize(options: InitOptions = {}): Promise<InitResult> {
    if (this.isInitialized) {
      console.log('[Initializer] 系统已初始化，跳过');
      return this.initResult!;
    }

    const opts = { ...DEFAULT_OPTIONS, ...options };
    const startTime = Date.now();
    const result: InitResult = {
      success: true,
      stages: [],
      duration: 0
    };

    console.log('[Initializer] 开始系统初始化...');

    // 定义初始化阶段
    const stageDefinitions = [
      { name: 'database', label: '初始化数据库', fn: () => this.initDatabase(opts) },
      { name: 'import_files', label: '导入文件到数据库', fn: () => this.importFiles(opts) },
      { name: 'api_configs', label: '加载 API 配置', fn: () => this.loadAPIConfigs(opts) },
      { name: 'characters', label: '加载角色', fn: () => this.loadCharacters(opts) },
      { name: 'workflow', label: '加载工作流', fn: () => this.loadWorkflow(opts) },
      { name: 'auto_import', label: '配置自动导入', fn: () => this.setupAutoImport(opts) }
    ];

    for (const stage of stageDefinitions) {
      const initStage: InitStage = {
        name: stage.label,
        status: 'running',
        progress: 0
      };

      this.stages.set(stage.name, initStage);
      result.stages.push(initStage);
      opts.onProgress?.(initStage);

      try {
        console.log(`[Initializer] ${stage.label}...`);
        await stage.fn();
        
        initStage.status = 'completed';
        initStage.progress = 100;
        initStage.message = '完成';
        console.log(`[Initializer] ${stage.label} 完成`);
      } catch (e) {
        initStage.status = 'error';
        initStage.message = e instanceof Error ? e.message : '未知错误';
        result.success = false;
        result.error = e instanceof Error ? e : new Error(String(e));
        console.error(`[Initializer] ${stage.label} 失败:`, e);
        opts.onError?.(result.error, initStage);
        break;
      }
    }

    result.duration = Date.now() - startTime;

    if (result.success) {
      this.isInitialized = true;
      console.log(`[Initializer] 系统初始化完成，耗时 ${result.duration}ms`);
    } else {
      console.error(`[Initializer] 系统初始化失败`);
    }

    this.initResult = result;
    return result;
  }

  /**
   * 初始化数据库
   */
  private async initDatabase(opts: InitOptions): Promise<void> {
    if (opts.loadDatabase !== false) {
      await initDatabase({ location: 'indexeddb' });
      console.log('[Initializer] 数据库已初始化');
    }
  }

  /**
   * 导入文件到数据库
   */
  private async importFiles(opts: InitOptions): Promise<void> {
    if (opts.importFromFiles !== true) return;

    console.log('[Initializer] 开始导入文件到数据库...');
    
    const result = await importAllFromFiles({
      configsDir: opts.configsDir || './configs',
      agentsDir: opts.agentsDir || './agents',
      skipExisting: true
    });

    console.log(`[Initializer] 文件导入完成: ${result.charactersImported} 角色, ${result.workflowsImported} 工作流, ${result.apiConfigsImported} API配置`);

    if (result.errors.length > 0) {
      console.warn('[Initializer] 导入过程中的错误:', result.errors);
    }
  }

  /**
   * 加载 API 配置
   */
  private async loadAPIConfigs(opts: InitOptions): Promise<void> {
    if (!opts.loadAPIConfigs) return;
    await loadAllConfig();
  }

  /**
   * 加载角色
   */
  private async loadCharacters(opts: InitOptions): Promise<void> {
    if (!opts.loadCharacters) return;
    // 角色已经在 loadAllConfig 中加载
  }

  /**
   * 加载工作流
   */
  private async loadWorkflow(opts: InitOptions): Promise<void> {
    if (!opts.loadActiveWorkflow) return;
    
    const workflow = await loadActiveWorkflow();
    if (workflow) {
      console.log(`[Initializer] 已加载工作流: ${workflow.name}`);
    }
  }

  /**
   * 配置自动导入
   */
  private async setupAutoImport(opts: InitOptions): Promise<void> {
    if (!opts.enableAutoImport) return;

    autoImportService.configure(opts.autoImportConfig || {});
    await autoImportService.enable();
  }

  /**
   * 重新初始化
   */
  async reinitialize(options?: InitOptions): Promise<InitResult> {
    console.log('[Initializer] 重新初始化系统...');
    this.isInitialized = false;
    this.stages.clear();
    
    // 释放所有资源
    resourceManager.releaseAll();
    
    // 关闭数据库
    closeDatabase();
    
    // 重新初始化
    return this.initialize(options);
  }

  /**
   * 获取初始化状态
   */
  getStatus(): { initialized: boolean; stages: InitStage[] } {
    return {
      initialized: this.isInitialized,
      stages: Array.from(this.stages.values())
    };
  }

  /**
   * 获取当前工作流配置
   */
  getCurrentWorkflow(): WorkflowConfig | null {
    return configLoader.getCurrentWorkflowConfig();
  }

  /**
   * 检查是否已初始化
   */
  checkInitialized(): boolean {
    return this.isInitialized;
  }

  /**
   * 确保系统已初始化
   */
  async ensureInitialized(options?: InitOptions): Promise<void> {
    if (!this.isInitialized) {
      await this.initialize(options);
    }
  }

  /**
   * 获取资源统计
   */
  getResourceStats(): Record<string, number> {
    return resourceManager.getStats();
  }

  /**
   * 获取自动导入统计
   */
  getAutoImportStats(): { total: number; success: number; failed: number; skipped: number } {
    return autoImportService.getStats();
  }

  /**
   * 获取阶段状态
   */
  getStage(name: string): InitStage | undefined {
    return this.stages.get(name);
  }
}

// 单例
export const systemInitializer = new SystemInitializer();

// 便捷函数
export async function initializeSystem(options?: InitOptions): Promise<InitResult> {
  return systemInitializer.initialize(options);
}

export async function reinitializeSystem(options?: InitOptions): Promise<InitResult> {
  return systemInitializer.reinitialize(options);
}

export function getSystemStatus(): { initialized: boolean; stages: InitStage[] } {
  return systemInitializer.getStatus();
}

export async function ensureInitialized(options?: InitOptions): Promise<void> {
  return systemInitializer.ensureInitialized(options);
}
