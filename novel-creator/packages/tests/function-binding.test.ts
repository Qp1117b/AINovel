import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';

import {
  FUNCTION_BINDING_SCHEMA,
  buildFunctionAccess,
  buildHttpFunctionHandler,
  normalizeFunctionBinding,
  registerFunctionBindings,
} from '../src/core/function-binding.ts';
import {
  CharacterFunctionRegistry,
  invokeCharacterFunction,
  scopedFunctionAccess,
} from '../src/core/function-registry.ts';
import type { CharacterFunction } from '../src/core/character-profile.ts';
import type { FunctionCallContext } from '../src/core/function-registry.ts';
import { Engine } from '../src/core/engine.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import type { Workflow } from '../src/core/types.ts';

const BINDING = {
  schema: FUNCTION_BINDING_SCHEMA,
  profileId: 'character.su_wanwan',
  functionId: 'guide_in_graveyard',
  enabled: true,
  endpoint: 'http://127.0.0.1:4319/tools/guide',
  allowSideEffects: ['read'] as const,
  grantedPermissions: ['read:graveyard'],
  updatedAt: 1000,
};

const RESULT_SCHEMA = {
  type: 'object',
  properties: { route: { type: 'array', items: { type: 'string' } } },
  required: ['route'],
};

function fn(permissions: string[] = ['read:graveyard']): CharacterFunction {
  return {
    id: 'guide_in_graveyard',
    name: '墓园引路',
    description: '给出安全路线',
    inputSchema: {
      type: 'object',
      properties: { from: { type: 'string' }, to: { type: 'string' } },
      required: ['from', 'to'],
    },
    outputSchema: RESULT_SCHEMA,
    permissions,
    sideEffect: 'read',
    tags: [],
  };
}

function context(): FunctionCallContext {
  return {
    runId: 'run-test',
    nodeId: 'node-test',
    profileId: 'character.su_wanwan',
    functionId: 'guide_in_graveyard',
    sideEffect: 'read',
    permissions: ['read:graveyard'],
    host: {} as FunctionCallContext['host'],
    signal: new AbortController().signal,
    vars: {},
    addUsage: () => {},
    log: () => {},
  };
}

const NOTE = `---
id: character.su_wanwan
name: 苏婉婉
---

# 苏婉婉

## 身份
姓名：苏婉婉

## 功能
\`\`\`json
[
  {
    "id": "guide_in_graveyard",
    "name": "墓园引路",
    "description": "给出安全路线",
    "inputSchema": {
      "type": "object",
      "properties": { "from": { "type": "string" }, "to": { "type": "string" } },
      "required": ["from", "to"]
    },
    "outputSchema": {
      "type": "object",
      "properties": { "route": { "type": "array", "items": { "type": "string" } } },
      "required": ["route"]
    },
    "permissions": ["read:graveyard"],
    "sideEffect": "read"
  }
]
\`\`\`
`;

test('函数绑定：只允许 http/https，且不能内嵌账号密码', () => {
  const binding = normalizeFunctionBinding(BINDING);
  assert.equal(binding.schema, FUNCTION_BINDING_SCHEMA);
  assert.deepEqual(binding.allowSideEffects, ['read']);
  assert.throws(() => normalizeFunctionBinding({ ...BINDING, endpoint: 'ftp://example.com/tool' }), /http\/https/);
  assert.throws(
    () => normalizeFunctionBinding({ ...BINDING, endpoint: 'https://user:pass@example.com/tool' }),
    /账号密码/,
  );
  assert.throws(() => normalizeFunctionBinding({ ...BINDING, allowSideEffects: [] }), /副作用/);
});

test('函数绑定：POST 输入并接受 { value } 包装', async () => {
  const captured: { url?: string; body?: unknown } = {};
  const handler = buildHttpFunctionHandler(normalizeFunctionBinding(BINDING), {
    fetchImpl: async (url, init) => {
      captured.url = String(url);
      captured.body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ value: { route: ['石阶', '第七排'] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  const result = await handler({ from: '入口', to: '第七排' }, context());
  assert.deepEqual(result, { route: ['石阶', '第七排'] });
  assert.equal(captured.url, BINDING.endpoint);
  assert.deepEqual((captured.body as Record<string, unknown>).input, { from: '入口', to: '第七排' });
});

test('函数绑定：只注册 enabled 的绑定', () => {
  const registry = new CharacterFunctionRegistry();
  const count = registerFunctionBindings(registry, [
    normalizeFunctionBinding(BINDING),
    normalizeFunctionBinding({ ...BINDING, functionId: 'off', enabled: false }),
  ]);
  assert.equal(count, 1);
  assert.equal(registry.has('character.su_wanwan', 'guide_in_graveyard'), true);
  assert.equal(registry.has('character.su_wanwan', 'off'), false);
});

test('函数绑定：权威只落在绑定的函数上', () => {
  const access = buildFunctionAccess([normalizeFunctionBinding(BINDING)]);
  const allowed = scopedFunctionAccess(access, 'character.su_wanwan', 'guide_in_graveyard');
  assert.deepEqual(allowed.grantedPermissions, ['read:graveyard']);
  const other = scopedFunctionAccess(access, 'character.su_wanwan', 'recall_grave');
  assert.deepEqual(other.grantedPermissions, []);
  assert.deepEqual(other.allowSideEffects, ['none', 'read']);
});

test('函数绑定：经 Engine 工作流走 util.character_compile → util.function_call', async () => {
  let requestBody: Record<string, unknown> | null = null;
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      requestBody = JSON.parse(raw) as Record<string, unknown>;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ value: { route: ['石阶', '第七排'] } }));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('测试服务器没有端口');
    const endpoint = `http://127.0.0.1:${address.port}/tools/guide`;
    const binding = normalizeFunctionBinding({ ...BINDING, endpoint });
    const functions = new CharacterFunctionRegistry();
    registerFunctionBindings(functions, [binding]);
    const workflow: Workflow = {
      id: 'function-bridge',
      name: 'function-bridge',
      version: '2.0',
      nodes: [
        { id: 'note', type: 'util.constant', params: { value: NOTE } },
        { id: 'character', type: 'util.character_compile', params: {} },
        {
          id: 'call',
          type: 'util.function_call',
          params: { functionId: 'guide_in_graveyard', input: { from: '入口', to: '第七排' } },
        },
      ],
      connections: [
        { from: 'note:text', to: 'character:note' },
        { from: 'character:profile', to: 'call:profile' },
      ],
    };
    const engine = new Engine({
      registry: createDefaultRegistry(),
      functions,
      functionAccess: buildFunctionAccess([binding]),
      host: new MockHost(),
    });
    const summary = await engine.run(workflow);
    assert.equal(summary.status, 'completed', JSON.stringify(summary.error));
    const outputs = summary.outputs['call'] as Record<string, unknown>;
    assert.deepEqual(outputs['result'], { route: ['石阶', '第七排'] });
    assert.equal(outputs['functionId'], 'guide_in_graveyard');
    assert.deepEqual(outputs['permissions'], ['read:graveyard']);
    assert.equal(requestBody?.['functionId'], 'guide_in_graveyard');
    assert.deepEqual(requestBody?.['input'], { from: '入口', to: '第七排' });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
test('函数绑定：沿用权限与输出 schema 校验', async () => {
  const registry = new CharacterFunctionRegistry();
  registry.register('character.su_wanwan', 'guide_in_graveyard', async () => ({ route: ['石阶'] }));
  const result = await invokeCharacterFunction({
    registry,
    profile: { id: 'character.su_wanwan', functions: [fn()] },
    functionId: 'guide_in_graveyard',
    input: { from: '入口', to: '第七排' },
    access: { allowSideEffects: ['read'], grantedPermissions: ['read:graveyard'] },
    host: {} as FunctionCallContext['host'],
    signal: new AbortController().signal,
    runId: 'run-test',
    nodeId: 'node-test',
  });
  assert.deepEqual(result.value, { route: ['石阶'] });

  await assert.rejects(
    invokeCharacterFunction({
      registry,
      profile: { id: 'character.su_wanwan', functions: [fn()] },
      functionId: 'guide_in_graveyard',
      input: { from: '入口', to: '第七排' },
      access: { allowSideEffects: ['read'], grantedPermissions: [] },
      host: {} as FunctionCallContext['host'],
      signal: new AbortController().signal,
      runId: 'run-test',
      nodeId: 'node-test',
    }),
    /缺少权限/,
  );
});
