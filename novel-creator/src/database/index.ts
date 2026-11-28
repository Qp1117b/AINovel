// ║  数据库模块入口                                                 ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module database
 */

export * from './schema';
export * from './connection';
export * from './characters';
export * from './workflows';
export * from './workflow-stages';
export * from './api-configs';

export { initDatabase, getDatabase, closeDatabase, saveToIndexedDB, exportDatabase, importDatabase, isInitialized } from './connection';
export { createCharacter, getCharacter, getAllCharacters, updateCharacter, deleteCharacter, searchCharacters, characterExists, getCharactersByRole } from './characters';
export { createWorkflow, getWorkflow, getAllWorkflows, getActiveWorkflow, setActiveWorkflow, updateWorkflow, deleteWorkflow, getWorkflowCharacters, generateWorkflowConfig } from './workflows';
export { createAPIConfig, updateAPIConfig, deleteAPIConfig, getAPIConfig, getAPIConfigByName, getAllAPIConfigs, getActiveAPIConfigs, apiConfigExists, testAPIConnection, setAPIConfigsActive, type APIConfig } from './api-configs';
export { 
  createWorkflowStage, updateWorkflowStage, deleteWorkflowStage, getWorkflowStages, getWorkflowStage,
  createWorkflowAgent, updateWorkflowAgent, deleteWorkflowAgent, getWorkflowAgents, getStageAgents, getWorkflowAgent,
  batchCreateAgents, moveAgentToStage, duplicateWorkflow, deleteWorkflowComplete
} from './workflow-stages';
