// ║  事件总线                                                      ║
// ║  统一的事件发布/订阅系统                                         ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module system/event-bus
 */

export type EventHandler<T = unknown> = (event: T) => void | Promise<void>;

export interface EventSubscription {
  unsubscribe(): void;
}

export interface EventBus {
  publish<T>(topic: string, data?: T): void;
  subscribe<T>(topic: string, handler: EventHandler<T>): EventSubscription;
  once<T>(topic: string, handler: EventHandler<T>): EventSubscription;
  unsubscribe(topic: string, handler?: EventHandler): void;
  hasSubscribers(topic: string): boolean;
}

/**
 * 事件总线实现
 */
class SimpleEventBus implements EventBus {
  private handlers: Map<string, Set<EventHandler>> = new Map();
  private eventHistory: Map<string, Array<{ data: unknown; timestamp: number }>> = new Map();
  private maxHistorySize = 100;

  /**
   * 发布事件
   */
  publish<T>(topic: string, data?: T): void {
    const handlers = this.handlers.get(topic);
    if (!handlers || handlers.size === 0) return;

    const eventData = {
      data,
      timestamp: Date.now()
    };

    // 记录历史
    this.recordHistory(topic, data);

    // 异步执行所有处理器
    for (const handler of handlers) {
      try {
        const result = handler(data as T);
        if (result instanceof Promise) {
          result.catch((e: Error) => {
            console.error(`[EventBus] Async handler error for ${topic}:`, e);
          });
        }
      } catch (e) {
        console.error(`[EventBus] Handler error for ${topic}:`, e);
      }
    }
  }

  /**
   * 订阅事件
   */
  subscribe<T>(topic: string, handler: EventHandler<T>): EventSubscription {
    if (!this.handlers.has(topic)) {
      this.handlers.set(topic, new Set());
    }
    
    this.handlers.get(topic)!.add(handler as EventHandler);

    return {
      unsubscribe: () => this.unsubscribe(topic, handler)
    };
  }

  /**
   * 订阅一次
   */
  once<T>(topic: string, handler: EventHandler<T>): EventSubscription {
    const wrappedHandler: EventHandler<T> = (data) => {
      this.unsubscribe(topic, wrappedHandler);
      return handler(data);
    };

    return this.subscribe(topic, wrappedHandler);
  }

  /**
   * 取消订阅
   */
  unsubscribe(topic: string, handler?: EventHandler): void {
    const handlers = this.handlers.get(topic);
    if (!handlers) return;

    if (handler) {
      handlers.delete(handler);
    } else {
      handlers.clear();
    }

    if (handlers.size === 0) {
      this.handlers.delete(topic);
    }
  }

  /**
   * 检查是否有订阅者
   */
  hasSubscribers(topic: string): boolean {
    const handlers = this.handlers.get(topic);
    return handlers !== undefined && handlers.size > 0;
  }

  /**
   * 获取历史事件
   */
  getHistory(topic: string, limit?: number): Array<{ data: unknown; timestamp: number }> {
    const history = this.eventHistory.get(topic) || [];
    return limit ? history.slice(-limit) : [...history];
  }

  /**
   * 清除历史
   */
  clearHistory(topic?: string): void {
    if (topic) {
      this.eventHistory.delete(topic);
    } else {
      this.eventHistory.clear();
    }
  }

  /**
   * 获取所有主题
   */
  getTopics(): string[] {
    return [...this.handlers.keys()];
  }

  /**
   * 获取订阅者数量
   */
  getSubscriberCount(topic: string): number {
    return this.handlers.get(topic)?.size || 0;
  }

  /**
   * 记录历史
   */
  private recordHistory(topic: string, data: unknown): void {
    if (!this.eventHistory.has(topic)) {
      this.eventHistory.set(topic, []);
    }

    const history = this.eventHistory.get(topic)!;
    history.push({ data, timestamp: Date.now() });

    // 限制历史大小
    if (history.length > this.maxHistorySize) {
      history.shift();
    }
  }
}

// 全局事件总线
export const eventBus = new SimpleEventBus();

// 预设事件主题
export const EventTopics = {
  // 系统事件
  SYSTEM_INIT: 'system:init',
  SYSTEM_READY: 'system:ready',
  SYSTEM_ERROR: 'system:error',

  // 工作流事件
  WORKFLOW_LOADED: 'workflow:loaded',
  WORKFLOW_START: 'workflow:start',
  WORKFLOW_PROGRESS: 'workflow:progress',
  WORKFLOW_COMPLETE: 'workflow:complete',
  WORKFLOW_ERROR: 'workflow:error',
  WORKFLOW_ABORT: 'workflow:abort',

  // Agent 事件
  AGENT_START: 'agent:start',
  AGENT_COMPLETE: 'agent:complete',
  AGENT_ERROR: 'agent:error',

  // 阶段事件
  STAGE_START: 'stage:start',
  STAGE_COMPLETE: 'stage:complete',
  STAGE_ERROR: 'stage:error',

  // 角色事件
  CHARACTER_CREATED: 'character:created',
  CHARACTER_UPDATED: 'character:updated',
  CHARACTER_DELETED: 'character:deleted',
  CHARACTER_IMPORTED: 'character:imported',

  // API 配置事件
  API_CONFIG_CREATED: 'api:config:created',
  API_CONFIG_UPDATED: 'api:config:updated',
  API_CONFIG_DELETED: 'api:config:deleted',
  API_CALL_START: 'api:call:start',
  API_CALL_COMPLETE: 'api:call:complete',
  API_CALL_ERROR: 'api:call:error',

  // 资源事件
  RESOURCE_ALLOCATED: 'resource:allocated',
  RESOURCE_RELEASED: 'resource:released',
  RESOURCE_ERROR: 'resource:error',

  // 数据库事件
  DB_INIT: 'db:init',
  DB_READY: 'db:ready',
  DB_ERROR: 'db:error',
  DB_CHANGED: 'db:changed',

  // UI 事件
  UI_UPDATE: 'ui:update',
  UI_REFRESH: 'ui:refresh',
  UI_MODAL_OPEN: 'ui:modal:open',
  UI_MODAL_CLOSE: 'ui:modal:close',
} as const;

export type EventTopic = typeof EventTopics[keyof typeof EventTopics];

// 便捷发布函数
export function publish<T>(topic: string, data?: T): void {
  eventBus.publish(topic, data);
}

// 便捷订阅函数
export function subscribe<T>(topic: string, handler: EventHandler<T>): EventSubscription {
  return eventBus.subscribe(topic, handler);
}

// 便捷一次性订阅函数
export function once<T>(topic: string, handler: EventHandler<T>): EventSubscription {
  return eventBus.once(topic, handler);
}
