// ║  资源调配系统模块入口                                            ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module resource
 */

// 类型导出（WorkflowConfig 和 WorkflowStage 来自 database 模块）
export type { 
  ResourceType,
  ResourceStatus,
  Resource,
  ResourceConfig,
  ResourcePool,
  APIResourceData,
  LLMAPIResource,
  ImageAPIResource,
  AudioAPIResource,
  WorkflowScriptResource,
  CharacterCardResource,
  DependencyAnalysis,
  AgentRole,
  WorkflowStage,
  AutoImportConfig
} from './types';

// 资源管理器
export { 
  ResourceManager,
  resourceManager,
  allocateLLMAPI,
  allocateImageAPI,
  allocateAudioAPI,
  getResource,
  releaseResource
} from './manager';

// 配置加载器
export { 
  DatabaseConfigLoader,
  configLoader,
  loadAllConfig,
  loadWorkflow,
  loadActiveWorkflow
} from './config-loader';

// 依赖分析器
export { 
  DependencyAnalyzer,
  dependencyAnalyzer,
  analyzeDependencies,
  getParallelGroups
} from './dependency-analyzer';

// 自动导入服务
export { 
  AutoImportService,
  autoImportService,
  importCharacter,
  importWorkflow,
  configureAutoImport,
  enableAutoImport,
  disableAutoImport
} from './auto-import';

// 版本信息
export const RESOURCE_SYSTEM_VERSION = '1.0.0';
export const RESOURCE_SYSTEM_BUILD_DATE = '2026-04-26';
