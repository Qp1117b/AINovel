// ║  模块：配置迁移                                                 ║
// ║  从 v1 配置迁移到 v2 工作流                                      ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module storage/migrator
 */

import type { Workflow, NodeInstance, Connection, MigrationResult } from '../core/types';

/** v1 Agent 定义（简化版）*/
interface OldAgent {
  name: string;
  inputs?: string[];
  inputTemplate?: string;
  inputMode?: string[];
  autoConfig?: number[];
  inputPrompts?: string[];
  role?: string;
  stage?: string;
  displayName?: string;
  hover?: string;
  order?: number;
  required?: boolean;
  parallel?: boolean;
  apiConfigId?: string;
  review?: boolean;
  reflowConditions?: string[];
  executeInterval?: number;
}

/** v1 配置 */
interface OldConfig {
  version: string;
  mode: string;
  maxStateBooks: number;
  stateTypeLimit: number;
  maxConsecutiveReflows: number;
  maxReflowDepth: number;
  apiConfigs: Record<string, unknown>;
  workflowStages: Array<{
    stage: number;
    id: string;
    name: string;
    color: string;
    agents: string[];
    mode: string;
  }>;
  agents: Record<string, OldAgent>;
}

/**
 * 从 v1 配置迁移到 v2 工作流
 * @param oldConfig v1 配置
 * @returns 迁移结果
 */
export function migrateFromV1(oldConfig: OldConfig): MigrationResult {
  const warnings: string[] = [];
  const errors: string[] = [];

  const nodes: NodeInstance[] = [];
  const connections: Connection[] = [];
  const nodeIdMap = new Map<string, string>();

  try {
    // 1. 转换 Agent 为节点
    for (const [key, agent] of Object.entries(oldConfig.agents)) {
      const nodeId = `agent-${key}-${Date.now()}`;
      nodeIdMap.set(key, nodeId);

      const node: NodeInstance = {
        id: nodeId,
        type: mapRoleToNodeType(agent.role || ''),
        position: {
          x: Math.random() * 400 + 100,
          y: Math.random() * 300 + 100
        },
        params: {
          roleName: agent.name,
          displayName: agent.displayName || agent.name,
          hover: agent.hover || ''
        },
        inputs: {}
      };

      // 处理输入连接
      if (agent.inputs) {
        for (const input of agent.inputs) {
          if (input === 'user') {
            node.inputs['user'] = null;
          } else if (input === 'auto') {
            node.inputs['auto'] = null;
          } else if (input.endsWith('.last')) {
            const sourceKey = input.slice(0, -5);
            const sourceId = nodeIdMap.get(sourceKey);
            if (sourceId) {
              node.inputs[input] = { fromNode: sourceId, fromPort: 'result' };
            } else {
              warnings.push(`Input "${input}" references unknown agent "${sourceKey}"`);
            }
          }
        }
      }

      nodes.push(node);
    }

    // 2. 转换连接
    for (const [key, agent] of Object.entries(oldConfig.agents)) {
      if (agent.inputs) {
        const targetId = nodeIdMap.get(key)!;
        for (const input of agent.inputs) {
          if (input.endsWith('.last')) {
            const sourceKey = input.slice(0, -5);
            const sourceId = nodeIdMap.get(sourceKey);
            if (sourceId) {
              connections.push({
                id: `conn-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
                from: `${sourceId}:result`,
                to: `${targetId}:prompt`
              });
            }
          }
        }
      }
    }

    const workflow: Workflow = {
      id: `migrated-${Date.now()}`,
      name: 'Migrated Workflow',
      version: '2.0',
      nodes,
      connections,
      metadata: {
        created: Date.now(),
        modified: Date.now(),
        author: 'migration-tool',
        description: `Migrated from v1 config: ${oldConfig.version}`
      }
    };

    return { workflow, warnings, errors };
  } catch (e) {
    errors.push(e instanceof Error ? e.message : 'Unknown migration error');
    return {
      workflow: createEmptyWorkflow(),
      warnings,
      errors
    };
  }
}

/**
 * 角色类型到节点类型的映射
 */
function mapRoleToNodeType(role: string): string {
  const roleMap: Record<string, string> = {
    'finalChapter': 'llm.generate',
    'storySummarizer': 'llm.roles',
    'optimizer': 'control.branch',
    'updater': 'io.state_book',
    'imageGenerator': 'image.txt2img',
    'musicGenerator': 'audio.music',
    'voiceCloner': 'audio.voice',
    'user_input': 'io.user_input',
    'chapter': 'io.chapter',
    'memory': 'io.memory'
  };
  return roleMap[role] || 'llm.generate';
}

/**
 * 创建空工作流
 */
function createEmptyWorkflow(): Workflow {
  return {
    id: `empty-${Date.now()}`,
    name: 'Empty Workflow',
    version: '2.0',
    nodes: [],
    connections: [],
    metadata: {
      created: Date.now(),
      modified: Date.now(),
      author: 'migration-tool'
    }
  };
}

/**
 * 检测是否为 v1 配置
 */
export function isV1Config(config: unknown): boolean {
  if (!config || typeof config !== 'object') return false;
  const obj = config as Record<string, unknown>;
  return (
    obj.version !== undefined &&
    obj.agents !== undefined &&
    (obj as unknown as OldConfig).workflowStages !== undefined
  );
}
