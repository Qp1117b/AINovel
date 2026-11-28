// ║  模块 03：事件总线                                                ║
// ║  轻量级事件发布/订阅系统                                          ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module EventBus — 事件总线
 */

type EventHandler = (...args: any[]) => void;

interface Subscription {
  event: string;
  handler: EventHandler;
  once: boolean;
}

/**
 * 事件总线类
 * 提供事件发布和订阅功能，支持 once、off 等操作
 */
export class EventBus {
  private subscriptions: Subscription[] = [];
  private eventParents: Map<string, string> = new Map();

  /**
   * 订阅事件
   * @param event 事件名
   * @param handler 处理函数
   * @returns 取消订阅函数
   */
  on(event: string, handler: EventHandler): () => void {
    this.subscriptions.push({ event, handler, once: false });
    return () => this.off(event, handler);
  }

  /**
   * 订阅一次性事件
   * @param event 事件名
   * @param handler 处理函数
   */
  once(event: string, handler: EventHandler): void {
    this.subscriptions.push({ event, handler, once: true });
  }

  /**
   * 取消订阅
   * @param event 事件名
   * @param handler 处理函数
   */
  off(event: string, handler: EventHandler): void {
    this.subscriptions = this.subscriptions.filter(
      sub => !(sub.event === event && sub.handler === handler)
    );
  }

  /**
   * 发布事件
   * @param event 事件名
   * @param args 事件参数
   */
  emit(event: string, ...args: any[]): void {
    const parent = this.eventParents.get(event);
    if (parent) {
      this.emit(parent, ...args);
    }

    const subs = this.subscriptions.filter(sub => sub.event === event);
    
    // 处理普通订阅
    const regular = subs.filter(sub => !sub.once);
    regular.forEach(sub => sub.handler(...args));

    // 处理一次性订阅并移除
    const once = subs.filter(sub => sub.once);
    once.forEach(sub => sub.handler(...args));
    this.subscriptions = this.subscriptions.filter(sub => !sub.once || sub.event !== event);
  }

  /**
   * 监听所有以指定前缀开头的事件
   * @param prefix 事件前缀
   * @param handler 处理函数
   * @returns 取消订阅函数
   */
  onWithPrefix(prefix: string, handler: EventHandler): () => void {
    const wrappedHandler = (event: string, ...args: any[]) => {
      if (event.startsWith(prefix)) {
        handler(event, ...args);
      }
    };
    return this.on.bind(this)('', wrappedHandler) as () => void;
  }

  /**
   * 设置事件父子关系（用于事件冒泡）
   * @param child 子事件名
   * @param parent 父事件名
   */
  setParent(child: string, parent: string): void {
    this.eventParents.set(child, parent);
  }

  /**
   * 清除所有订阅
   */
  clear(): void {
    this.subscriptions = [];
  }

  /**
   * 获取订阅数量
   */
  getSubscriptionCount(): number {
    return this.subscriptions.length;
  }

  /**
   * 获取特定事件的订阅数量
   */
  getEventSubscriptionCount(event: string): number {
    return this.subscriptions.filter(sub => sub.event === event).length;
  }
}

export const globalEventBus = new EventBus();
