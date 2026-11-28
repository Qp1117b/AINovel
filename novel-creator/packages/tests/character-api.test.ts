import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CHARACTER_API_BUNDLE_SCHEMA,
  MCP_TOOLS_SCHEMA,
  buildCharacterApiBundle,
} from '../src/core/character-api.ts';
import { compileCharacterNote } from '../src/core/character-note.ts';
import type { CharacterFunction, CharacterInterface, CharacterProfile } from '../src/core/character-profile.ts';

function profile(): CharacterProfile {
  const compiled = compileCharacterNote('---\nname: 苏婉婉\nkind: character\n---\n\n# 苏婉婉\n\n## 身份\n姓名：苏婉婉\n概述：守墓人\n', {
    id: 'character.su_wanwan',
    now: 100,
  });
  return compiled.profile;
}

function guide(permissions: string[] = ['read:graveyard']): CharacterFunction {
  return {
    id: 'guide_in_graveyard',
    name: '墓园引路',
    description: '给出安全路线',
    inputSchema: {
      type: 'object',
      properties: { from: { type: 'string' }, to: { type: 'string' } },
      required: ['from', 'to'],
    },
    outputSchema: {
      type: 'object',
      properties: { route: { type: 'array', items: { type: 'string' } } },
      required: ['route'],
    },
    permissions,
    sideEffect: 'read',
    tags: ['graveyard'],
  };
}

function iface(url = 'http://127.0.0.1:4319/tools/guide'): CharacterInterface {
  return {
    id: 'http-tools',
    name: 'HTTP 工具',
    protocol: 'openai.tools',
    endpoint: url,
    functionIds: ['guide_in_graveyard'],
    description: '本地 HTTP',
  };
}

test('角色接口包：OpenAPI 路径、schema 引用与权限扩展齐全', () => {
  const base = profile();
  base.functions = [guide()];
  base.interfaces = [iface()];
  const bundle = buildCharacterApiBundle(base, { now: 200 });
  assert.equal(bundle.openapi.openapi, '3.1.0');
  assert.equal(bundle.openapi.info.title, '苏婉婉 Agent API');
  assert.deepEqual(bundle.openapi.servers, [{ url: 'http://127.0.0.1:4319', description: '角色接口服务' }]);
  const operation = (bundle.openapi.paths['/functions/guide_in_graveyard'] as Record<string, any>).post;
  assert.equal(operation.operationId, 'call_guide_in_graveyard');
  assert.deepEqual(operation['x-novel-creator'].permissions, ['read:graveyard']);
  assert.equal(operation.requestBody.content['application/json'].schema.$ref, '#/components/schemas/FunctionInput_guide_in_graveyard');
  assert.equal(operation.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/FunctionOutput_guide_in_graveyard');
  assert.ok(bundle.openapi.components.schemas['FunctionInput_guide_in_graveyard']);
  assert.equal(bundle.openapi['x-novel-creator'].schema, CHARACTER_API_BUNDLE_SCHEMA);
  assert.equal(bundle.warnings.length, 0);
});

test('角色接口包：MCP tools 的只读与外部世界注解来自副作用', () => {
  const base = profile();
  base.functions = [
    guide(),
    { ...guide(['read:graveyard', 'external:web']), id: 'search_web', name: '查资料', sideEffect: 'external' },
    { ...guide(['write:grave']), id: 'write_grave', name: '刻碑', sideEffect: 'write' },
  ];
  base.interfaces = [];
  const bundle = buildCharacterApiBundle(base);
  assert.equal(bundle.mcp.schema, MCP_TOOLS_SCHEMA);
  assert.equal(bundle.mcp.server.name, 'character.su_wanwan');
  const byName = Object.fromEntries(bundle.mcp.tools.map((tool) => [tool.name, tool]));
  assert.equal(byName.guide_in_graveyard!.annotations.readOnlyHint, true);
  assert.equal(byName.search_web!.annotations.openWorldHint, true);
  assert.equal(byName.write_grave!.annotations.destructiveHint, true);
  assert.equal(byName.write_grave!.annotations.readOnlyHint, false);
  assert.deepEqual(byName.guide_in_graveyard!._meta.permissions, ['read:graveyard']);
  assert.match(bundle.readme, /MCP tools/);
  assert.match(bundle.readme, /write.*默认应拒绝/s);
});

test('角色接口包：同 id 功能与悬空接口引用被拒绝', () => {
  const base = profile();
  base.functions = [guide(), guide()];
  base.interfaces = [];
  assert.throws(() => buildCharacterApiBundle(base), /功能 id 重复/);

  const second = profile();
  second.functions = [guide()];
  second.interfaces = [{ ...iface(), functionIds: ['missing'] }];
  assert.throws(() => buildCharacterApiBundle(second), /不存在的功能/);
});

test('角色接口包：没有功能或没有 http endpoint 时给出明确边界', () => {
  const base = profile();
  base.functions = [];
  base.interfaces = [];
  assert.throws(() => buildCharacterApiBundle(base), /没有可导出的功能/);

  const noServer = profile();
  noServer.functions = [guide()];
  noServer.interfaces = [{ ...iface('file:///tmp/tool'), protocol: 'custom' }];
  const bundle = buildCharacterApiBundle(noServer);
  assert.equal(bundle.openapi.servers, undefined);
  assert.match(bundle.warnings.join('\n'), /未写 servers/);
});
