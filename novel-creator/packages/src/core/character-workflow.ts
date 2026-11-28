/**
 * core/character-workflow —— 把一次角色函数调用落成可插入画布的子工作流
 *
 * 结构：角色纪要常量 → 编译 CharacterProfile → 调用指定 function。
 * 只负责“接线”，权限与 handler 仍由 function-bindings / registry 在执行时校验。
 */

import { EngineError } from './errors.ts';
import type { Connection, NodeInstance } from './types.ts';

export interface CharacterWorkflowFragment {
  id: string;
  name: string;
  format: string;
  entry: string;
  exit: string;
  nodes: NodeInstance[];
  connections: Connection[];
}

export interface CharacterFunctionWorkflowOptions {
  note: string;
  functionId: string;
  /** 调用参数；缺省为空对象，插入后在节点里补 */
  input?: unknown;
  /** 固定 CharacterProfile id，避免重命名后与函数绑定的 profileId 对不上 */
  profileId?: string;
  name?: string;
  idPrefix?: string;
}

function safePrefix(value: string | undefined): string {
  const cleaned = (value ?? 'character').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned || 'character';
}

export function buildCharacterFunctionFragment(
  options: CharacterFunctionWorkflowOptions,
): CharacterWorkflowFragment {
  const prefix = safePrefix(options.idPrefix);
  const noteId = `${prefix}_note`;
  const compileId = `${prefix}_compile`;
  const callId = `${prefix}_call`;
  const functionId = options.functionId.trim();
  if (!functionId) throw new EngineError('validation', 'functionId 不能为空');
  const nodes: NodeInstance[] = [
    { id: noteId, type: 'util.constant', params: { value: options.note } },
    {
      id: compileId,
      type: 'util.character_compile',
      params: options.profileId ? { id: options.profileId } : {},
    },
    {
      id: callId,
      type: 'util.function_call',
      params: { functionId, input: options.input ?? {} },
    },
  ];
  const connections: Connection[] = [
    { from: `${noteId}:text`, to: `${compileId}:note` },
    { from: `${compileId}:profile`, to: `${callId}:profile` },
  ];
  return {
    id: `character-fn-${functionId}`,
    name: options.name ?? `角色函数 · ${functionId}`,
    format: 'character',
    entry: noteId,
    exit: callId,
    nodes,
    connections,
  };
}
