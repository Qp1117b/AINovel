// ║  模块 06：工作流类                                               ║
// ║  工作流的创建、修改、验证                                          ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module Workflow — 工作流类
 */

import type { Workflow as WorkflowType, NodeInstance, Connection, NodeSpec } from './types';
import { getNodeSpec } from './node-registry';
import { validateConnection, topologicalSort } from './graph';

type WorkflowEventType = 'nodeAdded' | 'nodeRemoved' | 'nodeUpdated' | 'connectionAdded' | 'connectionRemoved' | 'metadataUpdated';

/**
 * 工作流类
 * 提供工作流的创建、修改、验证等功能
 */
export class Workflow {
  readonly id: string;
  name: string;
  version: '2.0';
  nodes: NodeInstance[];
  connections: Connection[];
  metadata: {
    created: number;
    modified: number;
    author: string;
    description?: string;
  };

  private eventHandlers: Map<string, Function[]> = new Map();

  constructor(id?: string, name?: string) {
    this.id = id || `workflow-${Date.now()}`;
    this.name = name || 'Untitled Workflow';
    this.version = '2.0';
    this.nodes = [];
    this.connections = [];
    this.metadata = {
      created: Date.now(),
      modified: Date.now(),
      author: ''
    };
  }

  // ==================== 节点操作 ====================

  /**
   * 添加节点
   * @param type 节点类型
   * @param position 节点位置
   * @param params 节点参数
   * @returns 添加的节点实例
   */
  addNode(type: string, position: { x: number; y: number }, params?: Record<string, unknown>): NodeInstance {
    const spec = getNodeSpec(type);
    if (!spec) {
      throw new Error(`Unknown node type: ${type}`);
    }

    const node: NodeInstance = {
      id: `${type}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      type,
      position: { ...position },
      params: { ...spec.defaultParams, ...params },
      inputs: {}
    };

    this.nodes.push(node);
    this.touch();
    this.emit('nodeAdded', node);
    return node;
  }

  /**
   * 移除节点
   * @param nodeId 节点 ID
   */
  removeNode(nodeId: string): void {
    const index = this.nodes.findIndex(n => n.id === nodeId);
    if (index === -1) return;

    // 移除节点
    this.nodes.splice(index, 1);

    // 移除相关连接
    this.connections = this.connections.filter(
      conn => !conn.from.startsWith(nodeId + ':') && !conn.to.startsWith(nodeId + ':')
    );

    this.touch();
    this.emit('nodeRemoved', nodeId);
  }

  /**
   * 更新节点
   * @param nodeId 节点 ID
   * @param updates 要更新的字段
   */
  updateNode(nodeId: string, updates: Partial<NodeInstance>): void {
    const node = this.nodes.find(n => n.id === nodeId);
    if (!node) return;

    if (updates.position) {
      node.position = { ...updates.position };
    }
    if (updates.params) {
      node.params = { ...node.params, ...updates.params };
    }
    if (updates.inputs) {
      node.inputs = { ...updates.inputs };
    }

    this.touch();
    this.emit('nodeUpdated', nodeId);
  }

  /**
   * 获取节点
   * @param nodeId 节点 ID
   */
  getNode(nodeId: string): NodeInstance | undefined {
    return this.nodes.find(n => n.id === nodeId);
  }

  /**
   * 移动节点
   * @param nodeId 节点 ID
   * @param position 新位置
   */
  moveNode(nodeId: string, position: { x: number; y: number }): void {
    this.updateNode(nodeId, { position });
  }

  /**
   * 获取所有节点
   */
  getNodes(): NodeInstance[] {
    return [...this.nodes];
  }

  // ==================== 连接操作 ====================

  /**
   * 添加连接
   * @param from 源 "nodeId:portId"
   * @param to 目标 "nodeId:portId"
   * @returns 添加的连接
   */
  addConnection(from: string, to: string): Connection {
    const [fromNodeId, fromPortId] = from.split(':');
    const [toNodeId, toPortId] = to.split(':');

    // 验证连接
    const error = validateConnection(
      { id: this.id, name: this.name, version: this.version, nodes: this.nodes, connections: this.connections, metadata: this.metadata },
      fromNodeId, fromPortId, toNodeId, toPortId
    );
    if (error) {
      throw new Error(`Invalid connection: ${error}`);
    }

    // 检查重复
    const exists = this.connections.some(
      conn => conn.from === from && conn.to === to
    );
    if (exists) {
      throw new Error('Connection already exists');
    }

    const connection: Connection = {
      id: `conn-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      from,
      to
    };

    this.connections.push(connection);
    this.touch();
    this.emit('connectionAdded', connection);
    return connection;
  }

  /**
   * 移除连接
   * @param connectionId 连接 ID
   */
  removeConnection(connectionId: string): void {
    const index = this.connections.findIndex(c => c.id === connectionId);
    if (index === -1) return;

    this.connections.splice(index, 1);
    this.touch();
    this.emit('connectionRemoved', connectionId);
  }

  /**
   * 获取连接
   * @param connectionId 连接 ID
   */
  getConnection(connectionId: string): Connection | undefined {
    return this.connections.find(c => c.id === connectionId);
  }

  /**
   * 获取所有连接
   */
  getConnections(): Connection[] {
    return [...this.connections];
  }

  /**
   * 获取节点的所有入站连接
   * @param nodeId 节点 ID
   */
  getInboundConnections(nodeId: string): Connection[] {
    return this.connections.filter(conn => conn.to.startsWith(nodeId + ':'));
  }

  /**
   * 获取节点的所有出站连接
   * @param nodeId 节点 ID
   */
  getOutboundConnections(nodeId: string): Connection[] {
    return this.connections.filter(conn => conn.from.startsWith(nodeId + ':'));
  }

  // ==================== 元数据操作 ====================

  /**
   * 更新元数据
   * @param metadata 要更新的元数据
   */
  updateMetadata(metadata: Partial<WorkflowType['metadata']>): void {
    this.metadata = { ...this.metadata, ...metadata };
    this.touch();
    this.emit('metadataUpdated', this.metadata);
  }

  /**
   * 设置作者
   * @param author 作者名
   */
  setAuthor(author: string): void {
    this.metadata.author = author;
    this.touch();
  }

  /**
   * 设置描述
   * @param description 描述
   */
  setDescription(description: string): void {
    this.metadata.description = description;
    this.touch();
  }

  // ==================== 验证 ====================

  /**
   * 验证工作流
   * @returns 错误数组，空数组表示验证通过
   */
  validate(): string[] {
    const errors: string[] = [];

    // 检查节点
    if (this.nodes.length === 0) {
      errors.push('Workflow must have at least one node');
    }

    // 检查重复 ID
    const ids = new Set<string>();
    for (const node of this.nodes) {
      if (ids.has(node.id)) {
        errors.push(`Duplicate node ID: ${node.id}`);
      }
      ids.add(node.id);
    }

    // 检查节点类型是否存在
    for (const node of this.nodes) {
      if (!getNodeSpec(node.type)) {
        errors.push(`Unknown node type: ${node.type}`);
      }
    }

    // 检查连接引用的节点是否存在
    for (const conn of this.connections) {
      const [fromNodeId] = conn.from.split(':');
      const [toNodeId] = conn.to.split(':');

      if (!this.nodes.some(n => n.id === fromNodeId)) {
        errors.push(`Connection references non-existent node: ${fromNodeId}`);
      }
      if (!this.nodes.some(n => n.id === toNodeId)) {
        errors.push(`Connection references non-existent node: ${toNodeId}`);
      }
    }

    // 检查循环依赖
    try {
      topologicalSort(this.toPlainObject());
    } catch (e) {
      if (e instanceof Error) {
        errors.push(e.message);
      }
    }

    return errors;
  }

  /**
   * 检查工作流是否有效
   */
  isValid(): boolean {
    return this.validate().length === 0;
  }

  // ==================== 序列化 ====================

  /**
   * 转换为普通对象
   */
  toPlainObject(): WorkflowType {
    return {
      id: this.id,
      name: this.name,
      version: this.version,
      nodes: this.nodes.map(n => ({ ...n })),
      connections: this.connections.map(c => ({ ...c })),
      metadata: { ...this.metadata }
    };
  }

  /**
   * 从普通对象创建工作流
   */
  static fromPlainObject(obj: WorkflowType): Workflow {
    const workflow = new Workflow(obj.id, obj.name);
    workflow.version = obj.version;
    workflow.nodes = obj.nodes.map(n => ({ ...n }));
    workflow.connections = obj.connections.map(c => ({ ...c }));
    workflow.metadata = { ...obj.metadata };
    return workflow;
  }

  // ==================== 事件 ====================

  /**
   * 订阅事件
   */
  on(event: WorkflowEventType, handler: Function): () => void {
    if (!this.eventHandlers.has(event)) {
      this.eventHandlers.set(event, []);
    }
    this.eventHandlers.get(event)!.push(handler);
    return () => this.off(event, handler);
  }

  /**
   * 取消订阅
   */
  off(event: string, handler: Function): void {
    const handlers = this.eventHandlers.get(event);
    if (handlers) {
      this.eventHandlers.set(event, handlers.filter(h => h !== handler));
    }
  }

  private emit(event: WorkflowEventType, data: unknown): void {
    const handlers = this.eventHandlers.get(event);
    if (handlers) {
      handlers.forEach(h => h(data));
    }
  }

  private touch(): void {
    this.metadata.modified = Date.now();
  }
}
