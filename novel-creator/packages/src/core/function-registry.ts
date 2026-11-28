/**
 * core/function-registry —— 角色 functions 的执行层
 *
 * CharacterProfile 只描述“能调用什么、参数和副作用是什么”。
 * 真正执行必须显式注册 handler，并且经过访问策略、输入/输出 schema 校验；
 * 不能因为卡片里写了一个 function，就默认可执行。
 */

import type { CharacterFunction, CharacterFunctionEffect } from './character-profile.ts';
import { EngineError, toEngineError } from './errors.ts';
import type { HostPort } from './host-port.ts';
import { validateJsonSchema } from './json-schema.ts';
import type { UsageDraft } from './types.ts';

export type FunctionLogLevel = 'debug' | 'info' | 'warn' | 'error';
export type FunctionLogger = (level: FunctionLogLevel, message: string, data?: unknown) => void;

export interface FunctionProfile {
  id: string;
  functions: CharacterFunction[];
}

export interface FunctionAccessPolicy {
  /** 允许执行的副作用等级；默认 none + read */
  allowSideEffects?: CharacterFunctionEffect[];
  /** 已授予的权限字符串；函数声明的每个 permission 都必须在这里 */
  grantedPermissions?: string[];
  /** 按 `profileId/functionId` 覆盖上面的全局策略 */
  byFunction?: Record<string, FunctionAccessPolicy>;
}

export interface FunctionCallContext {
  runId: string;
  nodeId: string;
  profileId: string;
  functionId: string;
  sideEffect: CharacterFunctionEffect;
  permissions: string[];
  host: HostPort;
  signal: AbortSignal;
  vars: Readonly<Record<string, unknown>>;
  /** 函数内部若调用了模型/媒体，把 usage 记到当前运行账本 */
  addUsage(usage: UsageDraft): void;
  log: FunctionLogger;
}

export type CharacterFunctionHandler = (
  input: unknown,
  ctx: FunctionCallContext,
) => unknown | Promise<unknown>;

export interface FunctionCallResult {
  value: unknown;
  functionId: string;
  sideEffect: CharacterFunctionEffect;
  permissions: string[];
}

const DEFAULT_SIDE_EFFECTS: CharacterFunctionEffect[] = ['none', 'read'];

export function defaultFunctionAccess(): Required<FunctionAccessPolicy> {
  return { allowSideEffects: [...DEFAULT_SIDE_EFFECTS], grantedPermissions: [], byFunction: {} };
}

function keyOf(profileId: string, functionId: string): string {
  return `${profileId}\u0000${functionId}`;
}

export class CharacterFunctionRegistry {
  private readonly handlers = new Map<string, CharacterFunctionHandler>();

  /** profileId 传 "*" 表示跨角色共享的 handler */
  register(profileId: string, functionId: string, handler: CharacterFunctionHandler): this {
    const profile = profileId.trim() || '*';
    const id = functionId.trim();
    if (!id) throw new EngineError('validation', 'functionId 不能为空');
    const key = keyOf(profile, id);
    if (this.handlers.has(key)) {
      throw new EngineError('validation', `函数 handler 重复注册：${profile}/${id}`);
    }
    this.handlers.set(key, handler);
    return this;
  }

  resolve(profileId: string, functionId: string): CharacterFunctionHandler | undefined {
    return this.handlers.get(keyOf(profileId, functionId)) ?? this.handlers.get(keyOf('*', functionId));
  }

  has(profileId: string, functionId: string): boolean {
    return this.resolve(profileId, functionId) !== undefined;
  }

  list(): Array<{ profileId: string; functionId: string }> {
    return [...this.handlers.keys()].map((key) => {
      const [profileId = '', functionId = ''] = key.split('\u0000');
      return { profileId, functionId };
    });
  }
}

export interface InvokeFunctionArgs {
  registry: CharacterFunctionRegistry;
  profile: FunctionProfile;
  functionId: string;
  input: unknown;
  access?: FunctionAccessPolicy;
  host: HostPort;
  signal: AbortSignal;
  runId: string;
  nodeId: string;
  vars?: Readonly<Record<string, unknown>>;
  addUsage?: (usage: UsageDraft) => void;
  log?: FunctionLogger;
}

function permissionProblems(definition: CharacterFunction, access: FunctionAccessPolicy): string[] {
  const granted = new Set(access.grantedPermissions ?? []);
  return definition.permissions.filter((permission) => !granted.has(permission));
}

/** 取 `profileId/functionId` 的局部授权；没有则回落到全局策略 */
export function scopedFunctionAccess(
  access: FunctionAccessPolicy,
  profileId: string,
  functionId: string,
): FunctionAccessPolicy {
  return access.byFunction?.[`${profileId}/${functionId}`] ?? access;
}

/**
 * 调用一个已声明 function。所有失败都映射成 EngineError，
 * 让工作流仍然走统一的节点错误与降级策略。
 */
export async function invokeCharacterFunction(args: InvokeFunctionArgs): Promise<FunctionCallResult> {
  const definition = args.profile.functions.find((fn) => fn.id === args.functionId);
  if (!definition) {
    throw new EngineError(
      'validation',
      `角色 ${args.profile.id} 没有声明 function "${args.functionId}"`,
      args.nodeId,
    );
  }

  const inputIssues = validateJsonSchema(args.input, definition.inputSchema);
  if (inputIssues.length > 0) {
    throw new EngineError(
      'validation',
      `函数 ${definition.id} 输入不符合 schema：${inputIssues.join('；')}`,
      args.nodeId,
    );
  }

  const access = scopedFunctionAccess(
    args.access ?? defaultFunctionAccess(),
    args.profile.id,
    args.functionId,
  );
  const missingPermissions = permissionProblems(definition, access);
  if (missingPermissions.length > 0) {
    throw new EngineError(
      'validation',
      `函数 ${definition.id} 缺少权限：${missingPermissions.join(', ')}`,
      args.nodeId,
    );
  }

  const allowed = access.allowSideEffects ?? DEFAULT_SIDE_EFFECTS;
  if (!allowed.includes(definition.sideEffect)) {
    throw new EngineError(
      'validation',
      `函数 ${definition.id} 的副作用 ${definition.sideEffect} 未被允许（当前允许：${allowed.join(', ') || '无'}）`,
      args.nodeId,
    );
  }

  const handler = args.registry.resolve(args.profile.id, args.functionId);
  if (!handler) {
    throw new EngineError(
      'host',
      `函数 ${definition.id} 没有注册 handler；请在宿主启动时通过 CharacterFunctionRegistry.register 绑定`,
      args.nodeId,
    );
  }

  const log: FunctionLogger = args.log ?? (() => {});
  let value: unknown;
  try {
    value = await handler(args.input, {
      runId: args.runId,
      nodeId: args.nodeId,
      profileId: args.profile.id,
      functionId: args.functionId,
      sideEffect: definition.sideEffect,
      permissions: [...definition.permissions],
      host: args.host,
      signal: args.signal,
      vars: args.vars ?? {},
      addUsage: args.addUsage ?? (() => {}),
      log,
    });
  } catch (error) {
    throw toEngineError(error, args.nodeId);
  }

  const outputIssues = validateJsonSchema(value, definition.outputSchema);
  if (outputIssues.length > 0) {
    throw new EngineError(
      'validation',
      `函数 ${definition.id} 输出不符合 schema：${outputIssues.join('；')}`,
      args.nodeId,
    );
  }

  return {
    value,
    functionId: definition.id,
    sideEffect: definition.sideEffect,
    permissions: [...definition.permissions],
  };
}
