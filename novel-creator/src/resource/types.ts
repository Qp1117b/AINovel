// ║  资源调配系统架构设计                                            ║
// ║                                                                   ║
// ║  核心理念：所有资源（API、文件、脚本、配置）都由资源管理器调配      ║
// ║                                                                   ║
// ║  架构分层：                                                       ║
// ║  ┌─────────────────────────────────────────────────────────────┐   ║
// ║  │                    Resource Manager (资源管理器)             │   ║
// ║  │  ┌─────────────┬─────────────┬─────────────┬─────────────┐ │   ║
// ║  │  │  API资源    │  文件资源   │  脚本资源   │  配置资源   │ │   ║
// ║  │  │  (LLM/Img)  │  (PNG/Audio)│  (Workflow)│  (Settings)│ │   ║
// ║  │  └─────────────┴─────────────┴─────────────┴─────────────┘ │   ║
// ║  └─────────────────────────────────────────────────────────────┘   ║
// ║                              ↓                                     ║
// ║  ┌─────────────────────────────────────────────────────────────┐   ║
// ║  │              Database Config Loader (数据库配置加载器)        │   ║
// ║  │  从 SQLite 加载所有配置 → 实例化资源 → 分配给使用者          │   ║
// ║  └─────────────────────────────────────────────────────────────┘   ║
// ║                              ↓                                     ║
// ║  ┌─────────────────────────────────────────────────────────────┐   ║
// ║  │              Agent Dependency Analyzer (依赖分析器)          │   ║
// ║  │  自动分析工作流中 agent 的依赖关系 → 生成依赖图 → 排序执行    │   ║
// ║  └─────────────────────────────────────────────────────────────┘   ║
// ║                              ↓                                     ║
// ║  ┌─────────────────────────────────────────────────────────────┐   ║
// ║  │              Agent Generator (Agent 生成器)                   │   ║
// ║  │  从数据库角色生成 SillyTavern JSON 角色卡 → PNG 角色卡       │   ║
// ║  └─────────────────────────────────────────────────────────────┘   ║
// ║                              ↓                                     ║
// ║  ┌─────────────────────────────────────────────────────────────┐   ║
// ║  │              Auto-Import Service (自动导入服务)              │   ║
// ║  │  监控资源变化 → 自动导入新角色到 SillyTavern → 通知UI更新   │   ║
// ║  └─────────────────────────────────────────────────────────────┘   ║
// ╚═══════════════════════════════════════════════════════════════════╝

/**
 * @module resource-system
 */

// 资源类型枚举
export type ResourceType = 
  | 'api.llm'          // LLM API 资源
  | 'api.image'        // 图像生成 API 资源
  | 'api.audio'        // 音频生成 API 资源
  | 'file.image'       // 图像文件资源
  | 'file.audio'       // 音频文件资源
  | 'file.card'        // 角色卡文件资源
  | 'script.workflow'  // 工作流脚本资源
  | 'script.template'  // 模板脚本资源
  | 'config.database'   // 数据库配置资源
  | 'config.settings'; // 设置配置资源

// 资源状态
export type ResourceStatus = 'pending' | 'loading' | 'ready' | 'error' | 'released';

// 资源接口
export interface Resource<T = unknown> {
  id: string;
  type: ResourceType;
  name: string;
  status: ResourceStatus;
  data: T;
  metadata: Record<string, unknown>;
  dependencies: string[];  // 依赖的资源ID
  createdAt: number;
  updatedAt: number;
}

// 资源配置
export interface ResourceConfig {
  id?: string;
  type: ResourceType;
  name: string;
  data: unknown;
  metadata?: Record<string, unknown>;
  dependencies?: string[];
}

// 资源池
export interface ResourcePool {
  allocate<T>(config: ResourceConfig): Resource<T>;
  release(id: string): boolean;
  get<T>(id: string): Resource<T> | undefined;
  findByType<T>(type: ResourceType): Resource<T>[];
}

// API 资源配置
export interface APIResourceData {
  provider: 'openai' | 'anthropic' | 'local' | 'custom';
  endpoint: string;
  apiKey?: string;
  model?: string;
  maxTokens?: number;
  temperature?: number;
}

// LLM API 资源
export interface LLMAPIResource extends Resource<APIResourceData> {
  type: 'api.llm';
}

// 图像 API 资源  
export interface ImageAPIResource extends Resource<APIResourceData> {
  type: 'api.image';
}

// 音频 API 资源
export interface AudioAPIResource extends Resource<APIResourceData> {
  type: 'api.audio';
}

// 工作流脚本资源
export interface WorkflowScriptResource extends Resource {
  type: 'script.workflow';
  dependencies: string[]; // 依赖的 API 资源 ID
}

// 角色卡资源
export interface CharacterCardResource extends Resource {
  type: 'file.card';
  data: {
    characterId: number;
    pngBuffer: ArrayBuffer;
    jsonData: unknown;
  };
}

// 依赖分析结果
export interface DependencyAnalysis {
  graph: Map<string, string[]>;  // nodeId -> dependencies
  sortedOrder: string[];        // 拓扑排序后的执行顺序
  criticalPath: string[];       // 关键路径
  missingDependencies: string[]; // 缺失的依赖
}

// Agent 角色定义
export interface AgentRole {
  id: string;
  name: string;
  role: string;
  layer: string;
  characterId: number;
  characterName: string;
  apiConfigId: string;
  inputs: string[];
  outputs: string[];
  dependencies: string[];
}

// 工作流配置
export interface WorkflowConfig {
  id: number;
  name: string;
  description: string;
  version: string;
  stages: WorkflowStage[];
  agents: AgentRole[];
  apiConfigs: Record<string, APIResourceData>;
  resources: ResourceConfig[];
}

// 工作流阶段
export interface WorkflowStage {
  id: string;
  name: string;
  agents: string[];  // agent role IDs
  mode: 'parallel' | 'sequential';
  conditions?: string[];
}

// 自动导入配置
export interface AutoImportConfig {
  enabled: boolean;
  importPath: string;       // SillyTavern characters 目录
  watchChanges: boolean;    // 监听数据库变化
  autoGenerateCard: boolean; // 自动生成 PNG 角色卡
  conflictStrategy: 'skip' | 'overwrite' | 'rename';
}
