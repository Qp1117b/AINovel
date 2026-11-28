// ║  日志系统                                                      ║
// ║  统一的日志管理，支持多级别、多输出、可配置                        ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module system/logger
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'fatal';

export interface LogEntry {
  timestamp: number;
  level: LogLevel;
  module: string;
  message: string;
  data?: unknown;
  error?: Error;
}

export interface LogFilter {
  level?: LogLevel;
  module?: string;
  minLevel?: LogLevel;
}

export interface LogOutput {
  write(entry: LogEntry): void;
}

const LOG_LEVELS: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
  fatal: 4
};

/**
 * 控制台输出
 */
class ConsoleOutput implements LogOutput {
  write(entry: LogEntry): void {
    const time = new Date(entry.timestamp).toISOString();
    const prefix = `[${time}] [${entry.level.toUpperCase()}] [${entry.module}]`;
    
    switch (entry.level) {
      case 'debug':
        console.debug(prefix, entry.message, entry.data || '');
        break;
      case 'info':
        console.info(prefix, entry.message, entry.data || '');
        break;
      case 'warn':
        console.warn(prefix, entry.message, entry.data || '');
        break;
      case 'error':
      case 'fatal':
        console.error(prefix, entry.message, entry.data || '', entry.error || '');
        break;
    }
  }
}

/**
 * 内存输出（用于存储日志）
 */
class MemoryOutput implements LogOutput {
  private entries: LogEntry[] = [];
  private maxEntries: number;

  constructor(maxEntries: number = 1000) {
    this.maxEntries = maxEntries;
  }

  write(entry: LogEntry): void {
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.shift();
    }
  }

  getEntries(filter?: LogFilter): LogEntry[] {
    let entries = [...this.entries];
    
    if (filter) {
      if (filter.level) {
        entries = entries.filter(e => e.level === filter.level);
      }
      if (filter.module) {
        entries = entries.filter(e => e.module === filter.module);
      }
      if (filter.minLevel) {
        const minLevel = LOG_LEVELS[filter.minLevel];
        entries = entries.filter(e => LOG_LEVELS[e.level] >= minLevel);
      }
    }
    
    return entries;
  }

  clear(): void {
    this.entries = [];
  }

  getCount(): number {
    return this.entries.length;
  }
}

/**
 * 文件输出（用于 Electron 主进程）
 */
class FileOutput implements LogOutput {
  private filepath: string;
  private buffer: string[] = [];
  private flushInterval: number;
  private maxBufferSize: number;

  constructor(filepath: string, maxBufferSize: number = 100, flushInterval: number = 5000) {
    this.filepath = filepath;
    this.maxBufferSize = maxBufferSize;
    this.flushInterval = flushInterval;

    // 定期刷新
    setInterval(() => this.flush(), this.flushInterval);
  }

  write(entry: LogEntry): void {
    const time = new Date(entry.timestamp).toISOString();
    const line = JSON.stringify({
      timestamp: time,
      level: entry.level,
      module: entry.module,
      message: entry.message,
      data: entry.data,
      error: entry.error ? {
        message: entry.error.message,
        stack: entry.error.stack
      } : undefined
    });
    
    this.buffer.push(line);
    
    if (this.buffer.length >= this.maxBufferSize) {
      this.flush();
    }
  }

  flush(): void {
    if (this.buffer.length === 0) return;
    
    if (typeof window !== 'undefined' && (window as any).electronAPI) {
      (window as any).electronAPI.invoke('fs.appendFile', this.filepath, this.buffer.join('\n') + '\n', 'utf8')
        .catch((e: unknown) => console.error('Failed to write log:', e));
      this.buffer = [];
      return;
    }

    if (typeof window !== 'undefined') {
      try {
        const storageKey = `logs_${this.filepath.replace(/[^a-zA-Z0-9]/g, '_')}`;
        const existing = localStorage.getItem(storageKey) || '';
        localStorage.setItem(storageKey, existing + this.buffer.join('\n') + '\n');
      } catch {
        // localStorage may be full or unavailable
      }
      this.buffer = [];
      return;
    }

    try {
      console.warn('[Logger] FileOutput.flush: No persistent storage available in this environment.');
      this.buffer = [];
    } catch (e) {
      console.error('Failed to write log:', e);
    }
  }
}

/**
 * 日志系统
 */
class Logger {
  private outputs: LogOutput[] = [new ConsoleOutput(), new MemoryOutput()];
  private moduleLevels: Map<string, LogLevel> = new Map();
  private globalMinLevel: LogLevel = 'debug';
  private enabledModules: Set<string> = new Set();
  private disabledModules: Set<string> = new Set(['*']);

  constructor() {
    // 默认启用所有模块
    this.enabledModules.add('*');
  }

  /**
   * 添加输出
   */
  addOutput(output: LogOutput): void {
    this.outputs.push(output);
  }

  /**
   * 设置模块的日志级别
   */
  setModuleLevel(module: string, level: LogLevel): void {
    this.moduleLevels.set(module, level);
  }

  /**
   * 设置全局最小日志级别
   */
  setMinLevel(level: LogLevel): void {
    this.globalMinLevel = level;
  }

  /**
   * 启用模块
   */
  enableModule(module: string): void {
    this.enabledModules.add(module);
    this.disabledModules.delete(module);
  }

  /**
   * 禁用模块
   */
  disableModule(module: string): void {
    this.disabledModules.add(module);
    this.enabledModules.delete(module);
  }

  /**
   * 检查模块是否启用
   */
  private isModuleEnabled(module: string): boolean {
    if (this.disabledModules.has('*') && this.disabledModules.size === 1) {
      // 默认启用所有
      return !this.disabledModules.has(module);
    }
    return this.enabledModules.has('*') || this.enabledModules.has(module);
  }

  /**
   * 获取模块的日志级别
   */
  private getModuleLevel(module: string): LogLevel {
    return this.moduleLevels.get(module) || this.globalMinLevel;
  }

  /**
   * 检查是否应该记录
   */
  private shouldLog(module: string, level: LogLevel): boolean {
    if (!this.isModuleEnabled(module)) return false;
    
    const moduleLevel = this.getModuleLevel(module);
    return LOG_LEVELS[level] >= LOG_LEVELS[moduleLevel];
  }

  /**
   * 记录日志
   */
  log(level: LogLevel, module: string, message: string, data?: unknown, error?: Error): void {
    if (!this.shouldLog(module, level)) return;

    const entry: LogEntry = {
      timestamp: Date.now(),
      level,
      module,
      message,
      data,
      error
    };

    for (const output of this.outputs) {
      try {
        output.write(entry);
      } catch (e) {
        console.error('Log output error:', e);
      }
    }
  }

  /**
   * Debug 级别日志
   */
  debug(module: string, message: string, data?: unknown): void {
    this.log('debug', module, message, data);
  }

  /**
   * Info 级别日志
   */
  info(module: string, message: string, data?: unknown): void {
    this.log('info', module, message, data);
  }

  /**
   * Warn 级别日志
   */
  warn(module: string, message: string, data?: unknown): void {
    this.log('warn', module, message, data);
  }

  /**
   * Error 级别日志
   */
  error(module: string, message: string, error?: Error, data?: unknown): void {
    this.log('error', module, message, data, error);
  }

  /**
   * Fatal 级别日志
   */
  fatal(module: string, message: string, error?: Error, data?: unknown): void {
    this.log('fatal', module, message, data, error);
  }

  /**
   * 创建带模块名的 logger
   */
  getLogger(module: string): LoggerInstance {
    return {
      debug: (message: string, data?: unknown) => this.debug(module, message, data),
      info: (message: string, data?: unknown) => this.info(module, message, data),
      warn: (message: string, data?: unknown) => this.warn(module, message, data),
      error: (message: string, error?: Error, data?: unknown) => this.error(module, message, error, data),
      fatal: (message: string, error?: Error, data?: unknown) => this.fatal(module, message, error, data)
    };
  }

  /**
   * 获取内存中的日志
   */
  getMemoryLogs(filter?: LogFilter): LogEntry[] {
    const memoryOutput = this.outputs.find(o => o instanceof MemoryOutput) as MemoryOutput | undefined;
    return memoryOutput ? memoryOutput.getEntries(filter) : [];
  }

  /**
   * 清空内存日志
   */
  clearMemoryLogs(): void {
    const memoryOutput = this.outputs.find(o => o instanceof MemoryOutput) as MemoryOutput | undefined;
    memoryOutput?.clear();
  }

  /**
   * 获取日志统计
   */
  getStats(): Record<LogLevel, number> {
    const logs = this.getMemoryLogs();
    const stats: Record<LogLevel, number> = {
      debug: 0,
      info: 0,
      warn: 0,
      error: 0,
      fatal: 0
    };

    for (const log of logs) {
      stats[log.level]++;
    }

    return stats;
  }

  /**
   * 创建带时间的测量器
   */
  startTimer(module: string, label: string): () => void {
    const start = Date.now();
    return () => {
      const duration = Date.now() - start;
      this.debug(module, `${label} 耗时: ${duration}ms`);
    };
  }
}

export interface LoggerInstance {
  debug(message: string, data?: unknown): void;
  info(message: string, data?: unknown): void;
  warn(message: string, data?: unknown): void;
  error(message: string, error?: Error, data?: unknown): void;
  fatal(message: string, error?: Error, data?: unknown): void;
}

// 全局 logger 实例
export const logger = new Logger();

// 便捷函数
export const createLogger = (module: string): LoggerInstance => logger.getLogger(module);
export const getMemoryLogs = (filter?: LogFilter): LogEntry[] => logger.getMemoryLogs(filter);
export const getLogStats = (): Record<LogLevel, number> => logger.getStats();

// 预设模块 logger
export const systemLogger = logger.getLogger('system');
export const resourceLogger = logger.getLogger('resource');
export const workflowLogger = logger.getLogger('workflow');
export const databaseLogger = logger.getLogger('database');
export const importLogger = logger.getLogger('import');
