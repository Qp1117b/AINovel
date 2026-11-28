import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CharacterFunctionRegistry,
  Engine,
  createRegistry,
  validateJsonSchema,
  type FunctionCallContext,
} from '../src/core/index.ts';
import { MockHost } from '../src/host/mock.ts';
import characterCompile from '../src/nodes/util/character.ts';
import functionCall from '../src/nodes/util/function-call.ts';

interface NoteOptions {
  permissions?: string[];
  sideEffect?: 'none' | 'read' | 'write' | 'external';
  outputSchema?: Record<string, unknown>;
}

function note(options: NoteOptions = {}): string {
  const definition = {
    id: 'guide_in_graveyard',
    name: '墓园引路',
    description: '按墓碑编号读取残念',
    inputSchema: {
      type: 'object',
      properties: {
        graveId: { type: 'string', minLength: 2 },
        depth: { type: 'integer', minimum: 0 },
      },
      required: ['graveId'],
      additionalProperties: false,
    },
    outputSchema: options.outputSchema ?? {
      type: 'object',
      properties: { reply: { type: 'string' } },
      required: ['reply'],
    },
    permissions: options.permissions ?? [],
    sideEffect: options.sideEffect ?? 'read',
    tags: ['graveyard'],
  };
  return `---
id: character.su_wanwan
name: 苏婉婉
---

# 苏婉婉

## 身份
姓名：苏婉婉

## 功能
\`\`\`json
${JSON.stringify([definition], null, 2)}
\`\`\`
`;
}

function workflow(noteText: string, input: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 'function-call',
    name: '函数调用',
    version: '2.0',
    nodes: [
      { id: 'compile', type: 'util.character_compile', params: { note: noteText, now: 1764000000000 } },
      { id: 'call', type: 'util.function_call', params: { functionId: 'guide_in_graveyard', input } },
    ],
    connections: [{ from: 'compile:profile', to: 'call:profile' }],
  };
}

function engineWith(handler: (input: unknown, ctx: FunctionCallContext) => unknown): Engine {
  const functions = new CharacterFunctionRegistry().register('character.su_wanwan', 'guide_in_graveyard', handler);
  return new Engine({
    registry: createRegistry([characterCompile, functionCall]),
    host: new MockHost({ latencyMs: 0 }),
    functions,
  });
}

test('JSON Schema：必填、类型、附加字段与范围都能定位到具体路径', () => {
  const schema = {
    type: 'object',
    properties: {
      graveId: { type: 'string', minLength: 2 },
      depth: { type: 'integer', minimum: 0 },
      tags: { type: 'array', items: { type: 'string' } },
    },
    required: ['graveId'],
    additionalProperties: false,
  };
  assert.deepEqual(validateJsonSchema({ graveId: 'g1', depth: 2, tags: ['雾'] }, schema), []);
  assert.deepEqual(validateJsonSchema({ depth: 1 }, schema), ['$.graveId 是必填字段']);
  assert.deepEqual(validateJsonSchema({ graveId: 'g', depth: 1 }, schema), ['$.graveId 长度不能小于 2']);
  assert.deepEqual(validateJsonSchema({ graveId: 'g1', depth: -1 }, schema), ['$.depth 不能小于 0']);
  assert.deepEqual(validateJsonSchema({ graveId: 'g1', extra: true }, schema), ['$.extra 不是允许的字段']);
  assert.deepEqual(validateJsonSchema({ graveId: 'g1', tags: ['雾', 3] }, schema), ['$.tags[1] 类型应为 string']);
});

test('角色函数：注册 handler 后工作流能真正调用并投影结果', async () => {
  const seen: FunctionCallContext[] = [];
  const engine = engineWith((input, ctx) => {
    seen.push(ctx);
    ctx.addUsage({ inputTokens: 12, outputTokens: 3, provider: 'mock', model: 'function-call' });
    const graveId = (input as { graveId: string }).graveId;
    return { reply: `墓碑 ${graveId} 下传来第二次敲击` };
  });

  const summary = await engine.run(workflow(note(), { graveId: 'g-17', depth: 2 }), {
    runId: 'function-ok',
    functionAccess: { allowSideEffects: ['none', 'read'] },
  });

  assert.equal(summary.status, 'completed', JSON.stringify(summary.error));
  assert.equal((summary.outputs.call?.['result'] as Record<string, unknown>)['reply'], '墓碑 g-17 下传来第二次敲击');
  assert.equal(summary.outputs.call?.['functionId'], 'guide_in_graveyard');
  assert.equal(summary.outputs.call?.['sideEffect'], 'read');
  assert.deepEqual(summary.outputs.call?.['permissions'], []);
  assert.equal(summary.usage.inputTokens, 12, 'handler 内调用模型的 usage 应并入运行账本');
  assert.equal(summary.usage.outputTokens, 3);
  const callContext = seen[0];
  assert.ok(callContext);
  assert.equal(callContext.profileId, 'character.su_wanwan');
  assert.equal(callContext.nodeId, 'call');
  assert.equal(callContext.runId, 'function-ok');
});

test('角色函数：未授予权限时在调用前拒绝', async () => {
  const engine = engineWith((input) => ({ reply: String((input as { graveId: string }).graveId) }));
  const summary = await engine.run(workflow(note({ permissions: ['read:grave'] }), { graveId: 'g-1' }), {
    runId: 'function-permission',
  });

  assert.equal(summary.status, 'failed');
  assert.equal(summary.error?.kind, 'validation');
  assert.match(String(summary.error?.message), /缺少权限：read:grave/);
});

test('角色函数：write 副作用默认拒绝，显式放行后才执行', async () => {
  const writeNote = note({ sideEffect: 'write' });
  let hits = 0;
  const engine = engineWith(() => {
    hits += 1;
    return { reply: '写入完成' };
  });

  const denied = await engine.run(workflow(writeNote, { graveId: 'g-1' }), { runId: 'function-write-denied' });
  assert.equal(denied.status, 'failed');
  assert.match(String(denied.error?.message), /副作用 write 未被允许/);
  assert.equal(hits, 0);

  const allowed = await engine.run(workflow(writeNote, { graveId: 'g-1' }), {
    runId: 'function-write-allowed',
    functionAccess: { allowSideEffects: ['none', 'read', 'write'] },
  });
  assert.equal(allowed.status, 'completed');
  assert.equal(hits, 1);
});

test('角色函数：输入 schema 不通过时不会触达 handler', async () => {
  let hits = 0;
  const engine = engineWith(() => {
    hits += 1;
    return { reply: '不该出现' };
  });

  const missing = await engine.run(workflow(note(), { depth: 1 }), { runId: 'function-input-missing' });
  assert.equal(missing.status, 'failed');
  assert.match(String(missing.error?.message), /graveId 是必填字段/);
  assert.equal(hits, 0);

  const extra = await engine.run(workflow(note(), { graveId: 'g-1', extra: true }), { runId: 'function-input-extra' });
  assert.equal(extra.status, 'failed');
  assert.match(String(extra.error?.message), /extra 不是允许的字段/);
  assert.equal(hits, 0);
});

test('角色函数：输出 schema 不通过时整次调用失败', async () => {
  const engine = engineWith(() => ({ reply: 42 }));
  const summary = await engine.run(workflow(note(), { graveId: 'g-1' }), { runId: 'function-output-bad' });

  assert.equal(summary.status, 'failed');
  assert.equal(summary.error?.kind, 'validation');
  assert.match(String(summary.error?.message), /输出不符合 schema/);
  assert.match(String(summary.error?.message), /reply 类型应为 string/);
});

test('角色函数：没有注册 handler 时明确报 host，而不是假装成功', async () => {
  const engine = new Engine({
    registry: createRegistry([characterCompile, functionCall]),
    host: new MockHost({ latencyMs: 0 }),
  });
  const summary = await engine.run(workflow(note(), { graveId: 'g-1' }), { runId: 'function-no-handler' });

  assert.equal(summary.status, 'failed');
  assert.equal(summary.error?.kind, 'host');
  assert.match(String(summary.error?.message), /没有注册 handler/);
});
