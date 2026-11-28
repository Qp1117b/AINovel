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

export interface CharacterFunctionGroupCall {
  functionId: string;
  input?: unknown;
}

export interface CharacterFunctionGroupWorkflowOptions {
  note: string;
  calls: CharacterFunctionGroupCall[];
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

/**
 * 多函数串行片段：同一 profile 依次调用，前一步 result 接到下一步 input，
 * 各步 result 同时汇入 util.collect，便于最后统一取数组。
 *
 * 注意：串行直接传 result，不插入映射节点；下游函数入参与上游输出不一致时，
 * 需要先在本步节点里改接或插入适配节点。
 */
export function buildCharacterFunctionChainFragment(
  options: CharacterFunctionGroupWorkflowOptions,
): CharacterWorkflowFragment {
  if (!Array.isArray(options.calls) || options.calls.length < 2) {
    throw new EngineError('validation', '串行函数片段至少需要 2 个函数');
  }
  const prefix = safePrefix(options.idPrefix);
  const noteId = `${prefix}_note`;
  const compileId = `${prefix}_compile`;
  const collectId = `${prefix}_collect`;
  const nodes: NodeInstance[] = [
    { id: noteId, type: 'util.constant', params: { value: options.note } },
    {
      id: compileId,
      type: 'util.character_compile',
      params: options.profileId ? { id: options.profileId } : {},
    },
  ];
  const connections: Connection[] = [{ from: `${noteId}:text`, to: `${compileId}:note` }];
  const callIds: string[] = [];
  options.calls.forEach((call, index) => {
    const functionId = call.functionId.trim();
    if (!functionId) throw new EngineError('validation', `第 ${index + 1} 个串行调用缺少 functionId`);
    const callId = `${prefix}_call_${index + 1}`;
    callIds.push(callId);
    nodes.push({
      id: callId,
      type: 'util.function_call',
      params: { functionId, input: call.input ?? {} },
    });
    connections.push({ from: `${compileId}:profile`, to: `${callId}:profile` });
    if (index > 0) connections.push({ from: `${callIds[index - 1]}:result`, to: `${callId}:input` });
    connections.push({ from: `${callId}:result`, to: `${collectId}:values` });
  });
  nodes.push({ id: collectId, type: 'util.collect', params: {} });
  return {
    id: `character-fn-chain-${prefix}`,
    name: options.name ?? `角色函数串行 · ${callIds.length} 步`,
    format: 'character',
    entry: noteId,
    exit: collectId,
    nodes,
    connections,
  };
}

/**
 * 多函数并行片段：同一次编译出的 profile 扇出到 N 个 util.function_call，
 * 再用 util.collect（join=all）显式收齐并行结果。
 */
export function buildCharacterFunctionGroupFragment(
  options: CharacterFunctionGroupWorkflowOptions,
): CharacterWorkflowFragment {
  if (!Array.isArray(options.calls) || options.calls.length < 2) {
    throw new EngineError('validation', '并行函数片段至少需要 2 个函数');
  }
  const prefix = safePrefix(options.idPrefix);
  const noteId = `${prefix}_note`;
  const compileId = `${prefix}_compile`;
  const collectId = `${prefix}_collect`;
  const nodes: NodeInstance[] = [
    { id: noteId, type: 'util.constant', params: { value: options.note } },
    {
      id: compileId,
      type: 'util.character_compile',
      params: options.profileId ? { id: options.profileId } : {},
    },
  ];
  const connections: Connection[] = [{ from: `${noteId}:text`, to: `${compileId}:note` }];
  const callIds: string[] = [];
  options.calls.forEach((call, index) => {
    const functionId = call.functionId.trim();
    if (!functionId) throw new EngineError('validation', `第 ${index + 1} 个并行调用缺少 functionId`);
    const callId = `${prefix}_call_${index + 1}`;
    callIds.push(callId);
    nodes.push({
      id: callId,
      type: 'util.function_call',
      params: { functionId, input: call.input ?? {} },
    });
    connections.push({ from: `${compileId}:profile`, to: `${callId}:profile` });
    connections.push({ from: `${callId}:result`, to: `${collectId}:values` });
  });
  nodes.push({ id: collectId, type: 'util.collect', params: {} });
  return {
    id: `character-fn-group-${prefix}`,
    name: options.name ?? `角色函数并行 · ${callIds.length} 路`,
    format: 'character',
    entry: noteId,
    exit: collectId,
    nodes,
    connections,
  };
}
