// ║  模块 02：节点注册表                                              ║
// ║  管理所有节点类型的注册和查询                                      ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module NodeRegistry — 节点注册表
 */

import type { NodeSpec, NodeCategory } from './types';

const registry = new Map<string, NodeSpec>();

/**
 * 注册新节点类型
 * @param spec 节点规格定义
 * @throws {Error} 如果节点类型已存在
 */
export function registerNode(spec: NodeSpec): void {
  if (registry.has(spec.type)) {
    throw new Error(`Node type "${spec.type}" already registered`);
  }
  registry.set(spec.type, spec);
}

/**
 * 批量注册节点
 * @param specs 节点规格数组
 */
export function registerNodes(specs: NodeSpec[]): void {
  for (const spec of specs) {
    registerNode(spec);
  }
}

/**
 * 获取节点规格
 * @param type 节点类型
 * @returns 节点规格，未找到则返回 undefined
 */
export function getNodeSpec(type: string): NodeSpec | undefined {
  return registry.get(type);
}

/**
 * 获取所有已注册的节点规格
 * @returns 节点规格数组
 */
export function getAllNodeSpecs(): NodeSpec[] {
  return [...registry.values()];
}

/**
 * 按分类获取节点规格
 * @param category 节点分类
 * @returns 该分类下的所有节点规格
 */
export function getNodeSpecsByCategory(category: NodeCategory): NodeSpec[] {
  return getAllNodeSpecs().filter(spec => spec.category === category);
}

/**
 * 检查节点类型是否已注册
 * @param type 节点类型
 * @returns 是否已注册
 */
export function isNodeRegistered(type: string): boolean {
  return registry.has(type);
}

/**
 * 移除节点注册（通常用于测试）
 * @param type 节点类型
 * @returns 是否成功移除
 */
export function unregisterNode(type: string): boolean {
  return registry.delete(type);
}

/**
 * 清空注册表（通常用于测试）
 */
export function clearRegistry(): void {
  registry.clear();
}

/**
 * 获取已注册的节点类型列表
 * @returns 节点类型数组
 */
export function getRegisteredTypes(): string[] {
  return [...registry.keys()];
}

/**
 * 验证节点规格的完整性
 * @param spec 要验证的节点规格
 * @throws {Error} 如果规格不完整或无效
 */
export function validateNodeSpec(spec: NodeSpec): void {
  if (!spec.type || typeof spec.type !== 'string') {
    throw new Error('Node spec must have a valid type string');
  }
  if (!spec.category || !['llm', 'image', 'audio', 'control', 'io', 'utility'].includes(spec.category)) {
    throw new Error(`Invalid category "${spec.category}" for node "${spec.type}"`);
  }
  if (!Array.isArray(spec.inputs)) {
    throw new Error(`Node "${spec.type}" must have inputs array`);
  }
  if (!Array.isArray(spec.outputs)) {
    throw new Error(`Node "${spec.type}" must have outputs array`);
  }
  if (!Array.isArray(spec.params)) {
    throw new Error(`Node "${spec.type}" must have params array`);
  }
  if (typeof spec.defaultParams !== 'object') {
    throw new Error(`Node "${spec.type}" must have defaultParams object`);
  }
}

export { NodeSpec };
