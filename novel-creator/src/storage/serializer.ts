// ║  模块：序列化                                                   ║
// ║  YAML/JSON 序列化与反序列化                                      ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module storage/serializer
 */

import type { Workflow } from '../core/types';

/**
 * 序列化为 JSON
 * @param workflow 工作流
 * @returns JSON 字符串
 */
export function toJSON(workflow: Workflow): string {
  return JSON.stringify(workflow, null, 2);
}

/**
 * 从 JSON 反序列化
 * @param json JSON 字符串
 * @returns 工作流
 */
export function fromJSON(json: string): Workflow {
  const workflow = JSON.parse(json) as Workflow;
  validateVersion(workflow);
  return workflow;
}

/**
 * 序列化为 YAML
 * @param workflow 工作流
 * @returns YAML 字符串
 */
export function toYAML(workflow: Workflow): string {
  // 简化实现，实际项目中应使用 js-yaml 库
  return toJSON(workflow);
}

/**
 * 从 YAML 反序列化
 * @param yamlStr YAML 字符串
 * @returns 工作流
 */
export function fromYAML(yamlStr: string): Workflow {
  // 简化实现，实际项目中应使用 js-yaml 库
  return fromJSON(yamlStr);
}

/**
 * 验证工作流版本
 * @param workflow 工作流
 */
function validateVersion(workflow: Workflow): void {
  if (!workflow.version) {
    throw new Error('Missing workflow version');
  }
  if (workflow.version !== '2.0') {
    throw new Error(`Unsupported workflow version: ${workflow.version}`);
  }
}

/**
 * 导出为文件格式
 * @param workflow 工作流
 * @param format 格式 'json' | 'yaml'
 * @returns 格式化字符串
 */
export function exportWorkflow(workflow: Workflow, format: 'json' | 'yaml'): string {
  return format === 'yaml' ? toYAML(workflow) : toJSON(workflow);
}

/**
 * 导入文件格式
 * @param content 文件内容
 * @param format 格式 'json' | 'yaml'
 * @returns 工作流
 */
export function importWorkflow(content: string, format: 'json' | 'yaml'): Workflow {
  return format === 'yaml' ? fromYAML(content) : fromJSON(content);
}
