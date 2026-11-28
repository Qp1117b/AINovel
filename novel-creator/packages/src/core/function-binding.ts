/**
 * core/function-binding —— 角色函数到外部 HTTP 桥的显式绑定
 *
 * 角色卡只声明 functions；要在工作流里真正调用，宿主必须把函数绑定到一个
 * 可执行的 handler。这里提供一种通用、可审计的桥：POST JSON 到用户填写的
 * HTTP 端点，支持轻量信封或 JSON-RPC 2.0，可带自定义请求头与单条超时。
 *
 * 约束：
 * - 只有显式 enabled 的绑定才会注册 handler；
 * - 端点必须是 http/https，且不允许把账号密码写进 URL；
 * - 权限与副作用仍由 function-registry 在执行前校验。
 */

import type { CharacterFunctionEffect } from './character-profile.ts';
import { EngineError } from './errors.ts';
import type {
  CharacterFunctionHandler,
  CharacterFunctionRegistry,
  FunctionAccessPolicy,
} from './function-registry.ts';

export const FUNCTION_BINDING_PROTOCOL = 'http';
export const FUNCTION_BINDING_PROTOCOLS = ['http', 'jsonrpc'] as const;
export type FunctionBindingProtocol = (typeof FUNCTION_BINDING_PROTOCOLS)[number];
export const FUNCTION_BINDING_SCHEMA = 'novel-creator/function-binding@1';

const EFFECTS: CharacterFunctionEffect[] = ['none', 'read', 'write', 'external'];
const RESERVED_HEADERS = new Set(['host', 'content-length', 'content-type', 'connection', 'transfer-encoding']);
const HEADER_KEY = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

export interface CharacterFunctionBinding {
  schema: typeof FUNCTION_BINDING_SCHEMA;
  profileId: string;
  functionId: string;
  enabled: boolean;
  /** 函数桥地址，POST JSON */
  endpoint: string;
  /** http = 自定义轻量信封；jsonrpc = JSON-RPC 2.0 */
  protocol: FunctionBindingProtocol;
  /** 额外请求头；敏感值会随项目保存，生产环境建议交给本地代理注入 */
  headers: Record<string, string>;
  /** 单条桥请求超时，1000–120000ms */
  timeoutMs: number;
  allowSideEffects: CharacterFunctionEffect[];
  grantedPermissions: string[];
  updatedAt: number;
}

function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new EngineError('validation', `函数绑定缺少 ${field}`);
  }
  return value.trim();
}

function normalizeProtocol(value: unknown): FunctionBindingProtocol {
  if (value === undefined) return FUNCTION_BINDING_PROTOCOL;
  if (typeof value !== 'string' || !FUNCTION_BINDING_PROTOCOLS.includes(value as FunctionBindingProtocol)) {
    throw new EngineError('validation', `函数桥协议只支持 ${FUNCTION_BINDING_PROTOCOLS.join(' / ')}`);
  }
  return value as FunctionBindingProtocol;
}

function normalizeHeaders(value: unknown): Record<string, string> {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new EngineError('validation', '函数桥 headers 必须是键值对象');
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 16) throw new EngineError('validation', '函数桥 headers 最多 16 条');
  const headers: Record<string, string> = {};
  for (const [rawKey, rawValue] of entries) {
    const key = rawKey.trim().toLowerCase();
    if (!HEADER_KEY.test(key)) throw new EngineError('validation', `函数桥 header 名称非法：${rawKey}`);
    if (RESERVED_HEADERS.has(key)) {
      throw new EngineError('validation', `函数桥 header「${key}」由宿主管理，不能自定义`);
    }
    if (typeof rawValue !== 'string') throw new EngineError('validation', `函数桥 header「${key}」的值必须是字符串`);
    const value = rawValue.trim();
    if (value.length > 1024) throw new EngineError('validation', `函数桥 header「${key}」的值过长`);
    if (value.includes('\r') || value.includes('\n')) {
      throw new EngineError('validation', `函数桥 header「${key}」不能包含换行`);
    }
    headers[key] = value;
  }
  return headers;
}

function normalizeTimeout(value: unknown): number {
  if (value === undefined) return 20000;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new EngineError('validation', '函数桥 timeoutMs 必须是数字');
  }
  const timeout = Math.round(value);
  if (timeout < 1000 || timeout > 120000) {
    throw new EngineError('validation', '函数桥 timeoutMs 必须在 1000–120000ms 之间');
  }
  return timeout;
}

export function normalizeFunctionBinding(input: unknown): CharacterFunctionBinding {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new EngineError('validation', '函数绑定必须是 JSON 对象');
  }
  const record = input as Record<string, unknown>;
  if (record['schema'] !== undefined && record['schema'] !== FUNCTION_BINDING_SCHEMA) {
    throw new EngineError('validation', `函数绑定 schema 必须是 ${FUNCTION_BINDING_SCHEMA}`);
  }
  const profileId = text(record['profileId'], 'profileId');
  const functionId = text(record['functionId'], 'functionId');
  const endpoint = text(record['endpoint'], 'endpoint');
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new EngineError('validation', `函数桥地址不是合法 URL：${endpoint}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new EngineError('validation', '函数桥只支持 http/https');
  }
  if (url.username || url.password) {
    throw new EngineError('validation', '函数桥地址不能内嵌账号密码，请改用宿主注入的凭据');
  }
  const effects = Array.isArray(record['allowSideEffects'])
    ? record['allowSideEffects'].filter((item): item is CharacterFunctionEffect =>
        typeof item === 'string' && EFFECTS.includes(item as CharacterFunctionEffect),
      )
    : [];
  if (effects.length === 0) {
    throw new EngineError('validation', '函数绑定至少要允许一种副作用等级');
  }
  const grantedPermissions = Array.isArray(record['grantedPermissions'])
    ? record['grantedPermissions'].filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim())
    : [];
  const updatedAt =
    typeof record['updatedAt'] === 'number' && Number.isFinite(record['updatedAt'])
      ? record['updatedAt']
      : Date.now();
  return {
    schema: FUNCTION_BINDING_SCHEMA,
    profileId,
    functionId,
    enabled: record['enabled'] !== false,
    endpoint,
    protocol: normalizeProtocol(record['protocol']),
    headers: normalizeHeaders(record['headers']),
    timeoutMs: normalizeTimeout(record['timeoutMs']),
    allowSideEffects: [...new Set(effects)],
    grantedPermissions: [...new Set(grantedPermissions)],
    updatedAt,
  };
}

export interface HttpFunctionBridgeOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** 单条绑定非法时回调；运行时选择跳过而不是拖垮整次运行 */
  onInvalid?: (error: unknown, binding: CharacterFunctionBinding) => void;
}

/** 把一个绑定编译成 CharacterFunctionHandler；注册前不会自动启用 */
export function buildHttpFunctionHandler(
  bindingInput: CharacterFunctionBinding,
  options: HttpFunctionBridgeOptions = {},
): CharacterFunctionHandler {
  const binding = normalizeFunctionBinding(bindingInput);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = Math.max(1000, options.timeoutMs ?? binding.timeoutMs);
  return async (input, ctx) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const abort = (): void => controller.abort();
    ctx.signal.addEventListener('abort', abort, { once: true });
    try {
      const payload =
        binding.protocol === 'jsonrpc'
          ? {
              jsonrpc: '2.0',
              id: `${binding.profileId}/${binding.functionId}/${Date.now()}`,
              method: binding.functionId,
              params: { profileId: binding.profileId, input },
            }
          : {
              protocol: FUNCTION_BINDING_PROTOCOL,
              profileId: binding.profileId,
              functionId: binding.functionId,
              input,
            };
      const response = await fetchImpl(binding.endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-function-protocol': binding.protocol,
          ...binding.headers,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const body = await response.text();
      if (!response.ok) {
        throw new EngineError(
          'host',
          `函数桥 HTTP ${response.status}：${body.slice(0, 240) || '空响应'}`,
          ctx.nodeId,
        );
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        throw new EngineError('host', '函数桥响应不是 JSON（应返回 { value } 或原始 JSON）', ctx.nodeId);
      }
      if (binding.protocol === 'jsonrpc') {
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const record = parsed as Record<string, unknown>;
          if (record['error'] !== undefined) {
            const error = record['error'];
            const message =
              error && typeof error === 'object' && 'message' in error
                ? String((error as Record<string, unknown>)['message'])
                : JSON.stringify(error);
            throw new EngineError('host', `函数桥 JSON-RPC error：${message}`, ctx.nodeId);
          }
          if ('result' in record) return record['result'];
        }
        throw new EngineError('host', '函数桥 JSON-RPC 响应缺少 result / error', ctx.nodeId);
      }
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'value' in parsed) {
        return (parsed as Record<string, unknown>)['value'];
      }
      return parsed;
    } catch (error) {
      if (error instanceof EngineError) throw error;
      if (controller.signal.aborted) {
        throw new EngineError('timeout', `函数桥超时（>${timeoutMs}ms）`, ctx.nodeId, error);
      }
      throw new EngineError('host', `函数桥请求失败：${error instanceof Error ? error.message : String(error)}`, ctx.nodeId, error);
    } finally {
      clearTimeout(timer);
      ctx.signal.removeEventListener('abort', abort);
    }
  };
}

/**
 * 把项目里 enabled 的函数绑定注册进 registry。
 * 同一 profile/function 只取一条，避免重复注册导致整个运行失败。
 */
export function registerFunctionBindings(
  registry: CharacterFunctionRegistry,
  bindings: CharacterFunctionBinding[],
  options: HttpFunctionBridgeOptions = {},
): number {
  const seen = new Set<string>();
  let count = 0;
  for (const input of bindings) {
    let binding: CharacterFunctionBinding;
    try {
      binding = normalizeFunctionBinding(input);
    } catch (error) {
      options.onInvalid?.(error, input);
      continue;
    }
    if (!binding.enabled) continue;
    const key = `${binding.profileId}\u0000${binding.functionId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      registry.register(binding.profileId, binding.functionId, buildHttpFunctionHandler(binding, options));
      count += 1;
    } catch (error) {
      options.onInvalid?.(error, binding);
    }
  }
  return count;
}

/**
 * 把绑定编译成 Engine 的 functionAccess：每条绑定只授权自己那个函数，
 * 不把 write/external 权限放大到其它函数。
 */
export function buildFunctionAccess(bindings: CharacterFunctionBinding[]): FunctionAccessPolicy {
  const byFunction: Record<string, FunctionAccessPolicy> = {};
  for (const input of bindings) {
    let binding: CharacterFunctionBinding;
    try {
      binding = normalizeFunctionBinding(input);
    } catch {
      continue;
    }
    if (!binding.enabled) continue;
    byFunction[`${binding.profileId}/${binding.functionId}`] = {
      allowSideEffects: [...binding.allowSideEffects],
      grantedPermissions: [...binding.grantedPermissions],
    };
  }
  return { allowSideEffects: ['none', 'read'], grantedPermissions: [], byFunction };
}
