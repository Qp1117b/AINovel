// ║  API 配置数据库操作                                            ║
// ║  API 配置的 CRUD 操作封装                                        ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module database/api-configs
 */

import { query, queryOne, run, insertAndGetId } from './connection';
import type { APIResourceData } from '../resource/types';

export interface APIConfig {
  id?: number;
  name: string;
  type: 'llm' | 'image' | 'audio';
  provider: 'openai' | 'anthropic' | 'local' | 'custom';
  endpoint: string;
  api_key: string;
  model: string;
  max_tokens: number;
  temperature: number;
  top_p: number;
  timeout: number;
  retry_count: number;
  metadata: Record<string, unknown>;
  is_active: number;
  created_at?: number;
  updated_at?: number;
}

/**
 * 创建 API 配置
 */
export function createAPIConfig(config: Omit<APIConfig, 'id' | 'created_at' | 'updated_at'>): number {
  return insertAndGetId(
    `INSERT INTO api_configs (
      name, type, provider, endpoint, api_key, model,
      max_tokens, temperature, top_p, timeout, retry_count,
      metadata, is_active
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      config.name,
      config.type,
      config.provider,
      config.endpoint,
      config.api_key || '',
      config.model || '',
      config.max_tokens || 4096,
      config.temperature || 0.7,
      config.top_p || 1.0,
      config.timeout || 60000,
      config.retry_count || 3,
      JSON.stringify(config.metadata || {}),
      config.is_active ?? 1
    ]
  );
}

/**
 * 更新 API 配置
 */
export function updateAPIConfig(id: number, updates: Partial<APIConfig>): boolean {
  const fields: string[] = [];
  const params: unknown[] = [];

  if (updates.name !== undefined) {
    fields.push('name = ?');
    params.push(updates.name);
  }
  if (updates.type !== undefined) {
    fields.push('type = ?');
    params.push(updates.type);
  }
  if (updates.provider !== undefined) {
    fields.push('provider = ?');
    params.push(updates.provider);
  }
  if (updates.endpoint !== undefined) {
    fields.push('endpoint = ?');
    params.push(updates.endpoint);
  }
  if (updates.api_key !== undefined) {
    fields.push('api_key = ?');
    params.push(updates.api_key);
  }
  if (updates.model !== undefined) {
    fields.push('model = ?');
    params.push(updates.model);
  }
  if (updates.max_tokens !== undefined) {
    fields.push('max_tokens = ?');
    params.push(updates.max_tokens);
  }
  if (updates.temperature !== undefined) {
    fields.push('temperature = ?');
    params.push(updates.temperature);
  }
  if (updates.top_p !== undefined) {
    fields.push('top_p = ?');
    params.push(updates.top_p);
  }
  if (updates.timeout !== undefined) {
    fields.push('timeout = ?');
    params.push(updates.timeout);
  }
  if (updates.retry_count !== undefined) {
    fields.push('retry_count = ?');
    params.push(updates.retry_count);
  }
  if (updates.metadata !== undefined) {
    fields.push('metadata = ?');
    params.push(JSON.stringify(updates.metadata));
  }
  if (updates.is_active !== undefined) {
    fields.push('is_active = ?');
    params.push(updates.is_active);
  }

  if (fields.length === 0) return false;

  fields.push('updated_at = strftime("%s", "now")');
  params.push(id);

  const sql = `UPDATE api_configs SET ${fields.join(', ')} WHERE id = ?`;
  return run(sql, params) > 0;
}

/**
 * 删除 API 配置
 */
export function deleteAPIConfig(id: number): boolean {
  return run('DELETE FROM api_configs WHERE id = ?', [id]) > 0;
}

/**
 * 获取 API 配置
 */
export function getAPIConfig(id: number): APIConfig | null {
  const row = queryOne<Record<string, unknown>>(
    'SELECT * FROM api_configs WHERE id = ?',
    [id]
  );
  return row ? parseAPIConfigRow(row) : null;
}

/**
 * 获取 API 配置（按名称）
 */
export function getAPIConfigByName(name: string): APIConfig | null {
  const row = queryOne<Record<string, unknown>>(
    'SELECT * FROM api_configs WHERE name = ?',
    [name]
  );
  return row ? parseAPIConfigRow(row) : null;
}

/**
 * 获取所有 API 配置
 */
export function getAllAPIConfigs(): APIConfig[] {
  const rows = query<Record<string, unknown>>('SELECT * FROM api_configs ORDER BY name');
  return rows.map(parseAPIConfigRow);
}

/**
 * 获取活跃的 API 配置
 */
export function getActiveAPIConfigs(type?: 'llm' | 'image' | 'audio'): APIConfig[] {
  let sql = 'SELECT * FROM api_configs WHERE is_active = 1';
  const params: unknown[] = [];
  
  if (type) {
    sql += ' AND type = ?';
    params.push(type);
  }
  
  sql += ' ORDER BY name';
  
  const rows = query<Record<string, unknown>>(sql, params);
  return rows.map(parseAPIConfigRow);
}

/**
 * 检查 API 配置是否存在
 */
export function apiConfigExists(name: string): boolean {
  const count = queryOne<{ cnt: number }>(
    'SELECT COUNT(*) as cnt FROM api_configs WHERE name = ?',
    [name]
  );
  return (count?.cnt || 0) > 0;
}

/**
 * 将 APIConfig 转换为 APIResourceData
 */
export function apiConfigToResourceData(config: APIConfig): APIResourceData {
  return {
    provider: config.provider,
    endpoint: config.endpoint,
    apiKey: config.api_key,
    model: config.model,
    maxTokens: config.max_tokens,
    temperature: config.temperature
  };
}

/**
 * 解析 API 配置行数据
 */
function parseAPIConfigRow(row: Record<string, unknown>): APIConfig {
  return {
    id: row.id as number,
    name: row.name as string,
    type: row.type as 'llm' | 'image' | 'audio',
    provider: row.provider as 'openai' | 'anthropic' | 'local' | 'custom',
    endpoint: row.endpoint as string,
    api_key: row.api_key as string,
    model: row.model as string,
    max_tokens: row.max_tokens as number,
    temperature: row.temperature as number,
    top_p: row.top_p as number,
    timeout: row.timeout as number,
    retry_count: row.retry_count as number,
    metadata: JSON.parse((row.metadata as string) || '{}'),
    is_active: row.is_active as number,
    created_at: row.created_at as number,
    updated_at: row.updated_at as number
  };
}

/**
 * 批量启用/禁用 API 配置
 */
export function setAPIConfigsActive(ids: number[], active: boolean): void {
  const value = active ? 1 : 0;
  for (const id of ids) {
    run('UPDATE api_configs SET is_active = ?, updated_at = strftime("%s", "now") WHERE id = ?', [value, id]);
  }
}

/**
 * 测试 API 配置连接
 */
export async function testAPIConnection(config: APIConfig): Promise<{ success: boolean; error?: string }> {
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    };

    if (config.api_key) {
      if (config.provider === 'openai') {
        headers['Authorization'] = `Bearer ${config.api_key}`;
      }
    }

    const response = await fetch(config.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: 'user', content: 'test' }],
        max_tokens: 10
      })
    });

    if (response.ok) {
      return { success: true };
    } else {
      const error = await response.text();
      return { success: false, error: `HTTP ${response.status}: ${error}` };
    }
  } catch (e) {
    return { 
      success: false, 
      error: e instanceof Error ? e.message : 'Unknown error' 
    };
  }
}
