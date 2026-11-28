// ║  资源管理器                                                      ║
// ║  统一管理所有资源（API、文件、脚本、配置）的注册和分配            ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module resource/manager
 */

import type { 
  Resource, 
  ResourceConfig, 
  ResourceType, 
  ResourceStatus,
  ResourcePool,
  APIResourceData
} from './types';

/**
 * 资源管理器
 * 统一管理系统中所有资源，提供资源的注册、分配、释放和查询功能
 */
export class ResourceManager implements ResourcePool {
  private resources: Map<string, Resource> = new Map();
  private listeners: Map<string, Set<(event: ResourceEvent) => void>> = new Map();
  
  // 资源类型到 ID 前缀的映射
  private static readonly TYPE_PREFIXES: Record<ResourceType, string> = {
    'api.llm': 'llm',
    'api.image': 'img',
    'api.audio': 'aud',
    'file.image': 'fimg',
    'file.audio': 'faud',
    'file.card': 'fcrd',
    'script.workflow': 'swf',
    'script.template': 'stmpl',
    'config.database': 'cdb',
    'config.settings': 'cset'
  };

  /**
   * 分配一个新资源
   */
  allocate<T>(config: ResourceConfig): Resource<T> {
    const id = this.generateId(config.type, config.name);
    const now = Date.now();

    const resource: Resource<T> = {
      id,
      type: config.type,
      name: config.name,
      status: 'pending',
      data: config.data as T,
      metadata: config.metadata || {},
      dependencies: config.dependencies || [],
      createdAt: now,
      updatedAt: now
    };

    this.resources.set(id, resource);
    this.emit('resource:allocated', { resource, action: 'allocated' });
    
    return resource;
  }

  /**
   * 分配 API 资源
   */
  allocateAPI(
    type: 'api.llm' | 'api.image' | 'api.audio',
    name: string,
    data: APIResourceData,
    dependencies: string[] = []
  ): Resource<APIResourceData> {
    return this.allocate<APIResourceData>({
      type,
      name,
      data,
      dependencies
    });
  }

  /**
   * 分配工作流脚本资源
   */
  allocateWorkflow(
    name: string,
    workflowData: unknown,
    apiDependencies: string[] = []
  ): Resource {
    return this.allocate({
      type: 'script.workflow',
      name,
      data: workflowData,
      dependencies: apiDependencies
    });
  }

  /**
   * 分配角色卡资源
   */
  allocateCharacterCard(
    characterId: number,
    name: string,
    pngBuffer: ArrayBuffer,
    jsonData: unknown
  ): Resource {
    return this.allocate({
      type: 'file.card',
      name: `${name}_card`,
      data: { characterId, pngBuffer, jsonData },
      metadata: { characterId }
    });
  }

  /**
   * 释放资源
   */
  release(id: string): boolean {
    const resource = this.resources.get(id);
    if (!resource) return false;

    // 检查是否有其他资源依赖此资源
    for (const [resId, res] of this.resources) {
      if (res.dependencies.includes(id)) {
        console.warn(`Resource ${id} is still depended on by ${resId}`);
      }
    }

    resource.status = 'released';
    this.resources.delete(id);
    this.emit('resource:released', { resource, action: 'released' });
    
    return true;
  }

  /**
   * 获取资源
   */
  get<T>(id: string): Resource<T> | undefined {
    return this.resources.get(id) as Resource<T> | undefined;
  }

  /**
   * 按类型查找资源
   */
  findByType<T>(type: ResourceType): Resource<T>[] {
    const results: Resource<T>[] = [];
    for (const resource of this.resources.values()) {
      if (resource.type === type) {
        results.push(resource as Resource<T>);
      }
    }
    return results;
  }

  /**
   * 按名称查找资源
   */
  findByName<T>(name: string): Resource<T> | undefined {
    for (const resource of this.resources.values()) {
      if (resource.name === name) {
        return resource as Resource<T>;
      }
    }
    return undefined;
  }

  /**
   * 获取所有资源
   */
  getAll(): Resource[] {
    return Array.from(this.resources.values());
  }

  /**
   * 获取指定类型的第一个资源
   */
  getFirstOfType<T>(type: ResourceType): Resource<T> | undefined {
    for (const resource of this.resources.values()) {
      if (resource.type === type) {
        return resource as Resource<T>;
      }
    }
    return undefined;
  }

  /**
   * 更新资源状态
   */
  updateStatus(id: string, status: ResourceStatus): boolean {
    const resource = this.resources.get(id);
    if (!resource) return false;

    resource.status = status;
    resource.updatedAt = Date.now();
    this.emit('resource:statusChanged', { resource, action: 'statusChanged' });
    
    return true;
  }

  /**
   * 更新资源数据
   */
  updateData<T>(id: string, data: T): boolean {
    const resource = this.resources.get(id);
    if (!resource) return false;

    resource.data = data;
    resource.updatedAt = Date.now();
    this.emit('resource:dataUpdated', { resource, action: 'dataUpdated' });
    
    return true;
  }

  /**
   * 检查资源是否就绪
   */
  isReady(id: string): boolean {
    const resource = this.resources.get(id);
    return resource?.status === 'ready';
  }

  /**
   * 检查所有依赖是否就绪
   */
  areDependenciesReady(dependencies: string[]): boolean {
    return dependencies.every(id => this.isReady(id));
  }

  /**
   * 等待资源就绪
   */
  async waitForReady(id: string, timeoutMs: number = 30000): Promise<boolean> {
    const resource = this.resources.get(id);
    if (!resource) return false;
    if (resource.status === 'ready') return true;
    if (resource.status === 'error') return false;

    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        this.removeListener(id, handler);
        resolve(false);
      }, timeoutMs);

      const handler: ResourceEventHandler = (event) => {
        if (event.resource.id === id && event.resource.status === 'ready') {
          clearTimeout(timeout);
          this.removeListener(id, handler);
          resolve(true);
        }
      };

      this.addListener(id, handler);
    });
  }

  /**
   * 批量分配资源
   */
  allocateMany(configs: ResourceConfig[]): Resource[] {
    return configs.map(config => this.allocate(config));
  }

  /**
   * 释放所有资源
   */
  releaseAll(): void {
    const ids = Array.from(this.resources.keys());
    for (const id of ids) {
      this.release(id);
    }
  }

  /**
   * 获取资源统计
   */
  getStats(): Record<ResourceType, number> {
    const stats: Partial<Record<ResourceType, number>> = {};
    
    for (const resource of this.resources.values()) {
      stats[resource.type] = (stats[resource.type] || 0) + 1;
    }
    
    return stats as Record<ResourceType, number>;
  }

  /**
   * 添加事件监听器
   */
  addListener(id: string, handler: ResourceEventHandler): void {
    if (!this.listeners.has(id)) {
      this.listeners.set(id, new Set());
    }
    this.listeners.get(id)!.add(handler);
  }

  /**
   * 移除事件监听器
   */
  removeListener(id: string, handler: ResourceEventHandler): void {
    const handlers = this.listeners.get(id);
    if (handlers) {
      handlers.delete(handler);
    }
  }

  /**
   * 触发事件
   */
  private emit(eventType: string, data: ResourceEventData): void {
    // 触发特定资源的事件
    if (data.resource) {
      const handlers = this.listeners.get(data.resource.id);
      if (handlers) {
        for (const handler of handlers) {
          try {
            handler({ type: eventType, ...data });
          } catch (e) {
            console.error(`Error in resource event handler:`, e);
          }
        }
      }
    }

    // 触发全局事件
    const globalHandlers = this.listeners.get('*');
    if (globalHandlers) {
      for (const handler of globalHandlers) {
        try {
          handler({ type: eventType, ...data });
        } catch (e) {
          console.error(`Error in global resource event handler:`, e);
        }
      }
    }
  }

  /**
   * 生成资源 ID
   */
  private generateId(type: ResourceType, name: string): string {
    const prefix = ResourceManager.TYPE_PREFIXES[type] || 'res';
    const safeName = name.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 20);
    const timestamp = Date.now().toString(36);
    return `${prefix}_${safeName}_${timestamp}`;
  }
}

// 事件类型
type ResourceEventHandler = (event: ResourceEvent) => void;

interface ResourceEvent {
  type: string;
  resource?: Resource;
  action: string;
}

interface ResourceEventData {
  resource?: Resource;
  action: string;
}

// 全局资源管理器单例
export const resourceManager = new ResourceManager();

// 便捷函数
export function allocateLLMAPI(name: string, config: APIResourceData): Resource<APIResourceData> {
  return resourceManager.allocateAPI('api.llm', name, config);
}

export function allocateImageAPI(name: string, config: APIResourceData): Resource<APIResourceData> {
  return resourceManager.allocateAPI('api.image', name, config);
}

export function allocateAudioAPI(name: string, config: APIResourceData): Resource<APIResourceData> {
  return resourceManager.allocateAPI('api.audio', name, config);
}

export function getResource<T>(id: string): Resource<T> | undefined {
  return resourceManager.get<T>(id);
}

export function releaseResource(id: string): boolean {
  return resourceManager.release(id);
}
