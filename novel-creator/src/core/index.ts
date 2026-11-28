// ║  模块 00：核心模块入口                                            ║
// ║  统一导出所有核心模块                                            ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module Core — 核心模块入口
 */

// 类型定义
export * from './types';

// 节点注册表
export { registerNode, registerNodes, getNodeSpec, getAllNodeSpecs, getNodeSpecsByCategory, isNodeRegistered, unregisterNode, clearRegistry, getRegisteredTypes, validateNodeSpec } from './node-registry';

// 事件总线
export { EventBus, globalEventBus } from './event-bus';

// 图算法
export { buildAdjacencyList, topologicalSort, getDependencies, getDownstream, isNodeReady, getReadyNodes, detectDeadlock, getNodeDepth, getRootNodes, getLeafNodes, findAllPaths, validateConnection } from './graph';

// 执行引擎
export { Executor } from './executor';

// 工作流
export { Workflow } from './workflow';

// 连接管理
export { parseConnectionString, createConnectionString, serializeConnection, deserializeConnection, connectionsEqual, connectionInvolvesNode, getConnectionBreakpoints, calculateBezierControlPoints, isPointNearConnection, getPortType, isConnectionDuplicate, getNodeConnections } from './connection';
