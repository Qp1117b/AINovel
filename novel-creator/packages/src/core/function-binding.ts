/**
 * core/function-binding —— 角色函数到外部 HTTP 桥的显式绑定
 *
 * 角色卡只声明 functions；要在工作流里真正调用，宿主必须把函数绑定到一个
 * 可执行的 handler。这里提供一种通用、可审计的桥：POST JSON 到用户填写的
 * HTTP 端点，响应用 { value } 或原始 JSON 返回。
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
export const FUNCTION_BINDING_SCHEMA = 'novel-creator/function-binding@1';

const EFFECTS: CharacterFunctionEffect[] = ['none', 'read', 'write', 'external'];

export interface CharacterFunctionBinding {
  schema: typeof FUNCTION_BINDING_SCHEMA;
  profileId: string;
  functionId: string;
  enabled: boolean;
  /** 函数桥地址，POST JSON */
  endpoint: string;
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
  const timeoutMs = Math.max(1000, options.timeoutMs ?? 20000);
  return async (input, ctx) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const abort = (): void => controller.abort();
    ctx.signal.addEventListener('abort', abort, { once: true });
    try {
      const response = await fetchImpl(binding.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          protocol: FUNCTION_BINDING_PROTOCOL,
          profileId: binding.profileId,
          functionId: binding.functionId,
          input,
        }),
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
