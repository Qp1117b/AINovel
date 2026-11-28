/**
 * nodes/util/function-call —— 调用角色卡 functions
 *
 * 上游接 util.character_compile 的 profile；本节点只负责取参数、调用与投影结果。
 * 权限、副作用、输入/输出 schema 校验全部在 core/function-registry 里统一做。
 */

import type { FunctionProfile } from '../../core/function-registry.ts';
import { EngineError } from '../../core/errors.ts';
import type { NodeImplementation } from '../../core/registry.ts';
import type { NodeSpec } from '../../core/types.ts';

function asProfile(value: unknown): FunctionProfile | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record['id'] !== 'string' || !Array.isArray(record['functions'])) return null;
  return value as unknown as FunctionProfile;
}

const spec: NodeSpec = {
  type: 'util.function_call',
  category: 'utility',
  name: '角色函数调用',
  description: '从角色卡 functions 中选择一个已注册函数，校验参数与权限后执行',
  inputs: [
    { id: 'profile', name: '角色档案', type: 'object', required: true },
    { id: 'functionId', name: '函数 ID（可选覆盖）', type: 'string' },
    { id: 'input', name: '调用参数', type: 'object' },
  ],
  outputs: [
    { id: 'result', name: '返回值', type: 'any', required: true },
    { id: 'functionId', name: '函数 ID', type: 'string', required: true },
    { id: 'sideEffect', name: '副作用', type: 'string', required: true },
    { id: 'permissions', name: '权限', type: 'array', required: true },
  ],
  params: [
    { id: 'functionId', name: '函数 ID', type: 'string', default: '' },
    { id: 'input', name: '调用参数（JSON）', type: 'json', default: {} },
  ],
  requiresSlots: ['functions'],
};

const implementation: NodeImplementation = {
  spec,
  async compute(node, ctx) {
    const profile = asProfile(ctx.input<unknown>('profile'));
    if (!profile) {
      throw new EngineError(
        'validation',
        `节点 ${node.id} 的 profile 不是 CharacterProfile（缺少 id 或 functions）`,
        node.id,
      );
    }

    const fromPort = ctx.inputOptional<string>('functionId');
    const functionId = String(fromPort ?? ctx.paramOrDefault<string>('functionId', '')).trim();
    if (!functionId) {
      throw new EngineError(
        'validation',
        `节点 ${node.id} 未指定 functionId：请填写参数或连接 functionId 端口`,
        node.id,
      );
    }

    const payload = ctx.inputOptional<unknown>('input') ?? ctx.paramOrDefault<unknown>('input', {});
    const result = await ctx.callFunction(profile, functionId, payload);

    ctx.output('result', result.value);
    ctx.output('functionId', result.functionId);
    ctx.output('sideEffect', result.sideEffect);
    ctx.output('permissions', result.permissions);
    ctx.log('info', `函数 ${result.functionId} 执行完成`, {
      sideEffect: result.sideEffect,
      permissions: result.permissions,
    });
  },
};

export default implementation;
