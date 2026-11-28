// ║  数据库连接管理                                                ║
// ║  sql.js 连接管理，浏览器兼容（IndexedDB 持久化）                   ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module database/connection
 * 
 * Browser-compatible SQLite connection manager.
 * Uses sql.js (WASM) in memory, with IndexedDB for persistence.
 * No Node.js fs/Buffer/path dependencies.
 */

import initSqlJs, { Database as SqlJsDatabase, SqlJsStatic } from 'sql.js';
import { CREATE_TABLES_SQL, INSERT_VERSION_SQL, SCHEMA_VERSION } from './schema';

let SQL: SqlJsStatic | null = null;
let db: SqlJsDatabase | null = null;

const IDB_DB_NAME = 'SillyTavernNovelCreator';
const IDB_STORE_NAME = 'databases';
const IDB_KEY = 'main_db';

export interface DatabaseConfig {
  location?: 'memory' | 'file' | 'indexeddb';
  filename?: string;
}

export interface QueryResult {
  columns: string[];
  values: any[][];
  rows: Record<string, any>[];
}

function rowsToObjects(columns: string[], values: any[][]): Record<string, any>[] {
  return values.map(row => {
    const obj: Record<string, any> = {};
    columns.forEach((col, i) => {
      obj[col] = row[i];
    });
    return obj;
  });
}

function locateWasmFile(file: string): string {
  if (typeof window !== 'undefined') {
    const cachedScript = document.querySelector('script[src*="sql-wasm"]');
    if (cachedScript) {
      const src = (cachedScript as HTMLScriptElement).src;
      if (src) return src.replace(/sql-wasm\.wasm$/, file);
    }

    const scripts = document.querySelectorAll('script[src]');
    for (const script of scripts) {
      const src = (script as HTMLScriptElement).src;
      if (src.includes('sql.js') || src.includes('sql-wasm')) {
        return src.replace(/sql-wasm\.wasm$/, file);
      }
    }

    try {
      const baseUrl = window.location.origin + window.location.pathname.replace(/[^/]*$/, '');
      return baseUrl + file;
    } catch {
      return file;
    }
  }
  return file;
}

export async function initDatabase(config: DatabaseConfig = {}): Promise<void> {
  if (!SQL) {
    SQL = await initSqlJs({
      locateFile: locateWasmFile
    });
  }

  const persistenceMode = config.location || 'indexeddb';

  if (persistenceMode === 'indexeddb' || persistenceMode === 'file') {
    const storedDb = await loadFromIndexedDB();
    if (storedDb) {
      db = storedDb;

      const currentVersion = getSchemaVersion();
      if (currentVersion < SCHEMA_VERSION) {
        db.run(CREATE_TABLES_SQL);
        db.run(INSERT_VERSION_SQL, [SCHEMA_VERSION]);
        await saveToIndexedDB();
      }

      return;
    }
  }

  db = new SQL.Database();
  db.run(CREATE_TABLES_SQL);
  db.run(INSERT_VERSION_SQL, [SCHEMA_VERSION]);

  if (persistenceMode === 'indexeddb' || persistenceMode === 'file') {
    await saveToIndexedDB();
  }
}

export function getDatabase(): SqlJsDatabase {
  if (!db) {
    throw new Error('Database not initialized. Call initDatabase() first.');
  }
  return db;
}

export function query<T = Record<string, any>>(
  sql: string,
  params: any[] = []
): T[] {
  const database = getDatabase();
  const stmt = database.prepare(sql);
  stmt.bind(params);
  
  const results: T[] = [];
  while (stmt.step()) {
    const row = stmt.getAsObject() as T;
    results.push(row);
  }
  stmt.free();
  
  return results;
}

export function queryOne<T = Record<string, any>>(
  sql: string,
  params: any[] = []
): T | null {
  const results = query<T>(sql, params);
  return results.length > 0 ? results[0] : null;
}

export function run(sql: string, params: any[] = []): number {
  const database = getDatabase();
  database.run(sql, params);
  return database.getRowsModified();
}

export function insertAndGetId(sql: string, params: any[] = []): number {
  const database = getDatabase();
  database.run(sql, params);
  const result = database.exec('SELECT last_insert_rowid() as id');
  return result[0]?.values[0]?.[0] as number || 0;
}

export function transaction(fn: () => void): void {
  const database = getDatabase();
  database.run('BEGIN TRANSACTION');
  try {
    fn();
    database.run('COMMIT');
    saveToIndexedDB().catch(e => {
      console.error('[Database] 事务后保存失败:', e);
    });
  } catch (e) {
    database.run('ROLLBACK');
    throw e;
  }
}

async function openIndexedDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_DB_NAME, 1);

    request.onupgradeneeded = () => {
      const idb = request.result;
      if (!idb.objectStoreNames.contains(IDB_STORE_NAME)) {
        idb.createObjectStore(IDB_STORE_NAME);
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveToIndexedDB(): Promise<void> {
  const database = getDatabase();
  const data = database.export();
  const idb = await openIndexedDB();

  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE_NAME, 'readwrite');
    const store = tx.objectStore(IDB_STORE_NAME);
    const request = store.put(data, IDB_KEY);

    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function loadFromIndexedDB(): Promise<SqlJsDatabase | null> {
  try {
    const idb = await openIndexedDB();
    const tx = idb.transaction(IDB_STORE_NAME, 'readonly');
    const store = tx.objectStore(IDB_STORE_NAME);
    const request = store.get(IDB_KEY);

    return new Promise((resolve) => {
      request.onsuccess = () => {
        const data = request.result;
        if (data && data instanceof ArrayBuffer || data instanceof Uint8Array) {
          try {
            const dbData = data instanceof Uint8Array ? data : new Uint8Array(data);
            resolve(new SQL!.Database(dbData));
          } catch {
            console.warn('[Database] IndexedDB 数据损坏，将重新创建数据库');
            resolve(null);
          }
        } else {
          resolve(null);
        }
      };
      request.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export function closeDatabase(): void {
  if (db) {
    db.close();
    db = null;
  }
}

export function isInitialized(): boolean {
  return db !== null;
}

export function getSchemaVersion(): number {
  const result = queryOne<{ version: number }>('SELECT version FROM schema_version');
  return result?.version || 0;
}

export async function exportDatabase(): Promise<Uint8Array> {
  const database = getDatabase();
  return database.export();
}

export async function importDatabase(data: Uint8Array): Promise<void> {
  if (db) {
    db.close();
  }
  db = new SQL!.Database(data);
  db.run(CREATE_TABLES_SQL);
  db.run(INSERT_VERSION_SQL, [SCHEMA_VERSION]);
  await saveToIndexedDB();
}