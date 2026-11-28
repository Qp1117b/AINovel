// ║  自动化小说创作系统                                               ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module NovelCraft - 自动化小说创作系统
 */

// 核心模块
export * from './core';

// 节点
export * from './nodes';

// 编辑器
export * from './editor';

// 数据库
export * from './database';

// 生成器
export * from './generators';

// 导入器
export * from './importers';

// 资源系统
export { 
  resourceManager,
  type Resource,
  type ResourceType,
  type APIResourceData,
  type AgentRole,
  type WorkflowStage,
  type DependencyAnalysis,
  type AutoImportConfig
} from './resource';
export { 
  loadAllConfig,
  loadWorkflow,
  loadActiveWorkflow,
  analyzeDependencies,
  getParallelGroups
} from './resource';
export { 
  autoImportService 
} from './resource';

// 工作流执行器
export { 
  WorkflowExecutor,
  workflowExecutor
} from './workflow/executor';
export type { 
  ExecutionResult,
  ExecutionOptions,
  ExecutionProgress
} from './workflow';

// API 服务
export { 
  apiCallManager,
  callLLM,
  callImageGen,
  callAudioGen,
  type APICallOptions,
  type APICallResult,
  type LLMCallOptions,
  type LLMMessage,
  type LLMResponse
} from './services';

// 系统模块
export { 
  systemInitializer,
  initializeSystem,
  reinitializeSystem,
  getSystemStatus,
  ensureInitialized,
  type InitOptions,
  type InitStage,
  type InitResult
} from './system';
export { 
  logger,
  createLogger,
  getMemoryLogs,
  getLogStats,
  type LoggerInstance,
  type LogLevel
} from './system';
export { 
  eventBus,
  publish,
  subscribe,
  once,
  EventTopics
} from './system';

// 数据迁移
export { migrateFromV1, isV1Config } from './storage/migrator';
export type { MigrationResult } from './core/types';

// 版本信息
export const VERSION = '1.0.0';
export const BUILD_DATE = '2026-04-26';
export const SYSTEM_NAME = 'NovelCraft';
