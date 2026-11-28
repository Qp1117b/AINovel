/**
 * core/character-api —— 角色功能的接口规范导出
 *
 * CharacterProfile 里的 functions/interfaces 已经在工作流和 JSON-RPC/HTTP 绑定里可用，
 * 但对第三方接入方还缺一份标准描述。这里生成：
 * - OpenAPI 3.1：每个功能一个 POST /functions/{id}，请求/响应直接复用 JSON Schema
 * - MCP tools：工具名、描述、inputSchema 与只读/破坏性/外部世界注解
 * - 接口清单：协议、endpoint 与功能引用，便于人工核对或再导入
 *
 * 只做投影，不复制第二份 schema，也不伪造鉴权；权限以 x-permissions 明示。
 */

import type { CharacterFunction, CharacterInterface, CharacterProfile } from './character-profile.ts';

export const CHARACTER_API_BUNDLE_SCHEMA = 'novel-creator/character-api-bundle@1' as const;
export const MCP_TOOLS_SCHEMA = 'novel-creator/mcp-tools@1' as const;

export interface CharacterApiOptions {
  /** OpenAPI servers 的基地址；缺省取第一个 http(s) 接口的 origin */
  serverUrl?: string | undefined;
  /** 文档标题；缺省用角色名 + Agent API */
  title?: string | undefined;
  now?: number | undefined;
}

export interface OpenApiDocument {
  openapi: '3.1.0';
  info: { title: string; version: string; description: string };
  servers?: Array<{ url: string; description?: string }>;
  tags: Array<{ name: string; description: string }>;
  paths: Record<string, unknown>;
  components: { schemas: Record<string, unknown> };
  'x-novel-creator': Record<string, unknown>;
}

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    title: string;
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
  _meta: Record<string, unknown>;
}

export interface McpToolManifest {
  schema: typeof MCP_TOOLS_SCHEMA;
  server: { name: string; version: string };
  tools: McpTool[];
  generatedAt: number;
}

export interface CharacterInterfaceCatalog {
  schema: typeof CHARACTER_API_BUNDLE_SCHEMA;
  profileId: string;
  name: string;
  version: string;
  generatedAt: number;
  interfaces: Array<{
    id: string;
    name: string;
    protocol: CharacterInterface['protocol'];
    endpoint: string;
    functionIds: string[];
    description: string;
  }>;
  functions: Array<{
    id: string;
    name: string;
    description: string;
    sideEffect: CharacterFunction['sideEffect'];
    permissions: string[];
    tags: string[];
  }>;
}

export interface CharacterApiBundle {
  openapi: OpenApiDocument;
  mcp: McpToolManifest;
  catalog: CharacterInterfaceCatalog;
  readme: string;
  warnings: string[];
}

function schemaName(prefix: string, id: string): string {
  const safe = id.replace(/[^A-Za-z0-9_]/g, '_');
  return `${prefix}_${safe}`.slice(0, 120);
}

function httpOrigin(endpoint: string): string | null {
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

function assertFunctions(profile: CharacterProfile): void {
  if (profile.functions.length === 0) throw new Error('角色没有可导出的功能');
  const ids = new Set<string>();
  for (const fn of profile.functions) {
    if (!fn.id.trim()) throw new Error('功能 id 不能为空');
    if (ids.has(fn.id)) throw new Error(`功能 id 重复：${fn.id}`);
    ids.add(fn.id);
    if (!fn.inputSchema || typeof fn.inputSchema !== 'object') throw new Error(`功能 ${fn.id} 缺少 inputSchema`);
  }
  for (const iface of profile.interfaces) {
    for (const functionId of iface.functionIds) {
      if (!ids.has(functionId)) throw new Error(`接口 ${iface.id} 引用了不存在的功能：${functionId}`);
    }
  }
}

function resolveServerUrl(profile: CharacterProfile, options: CharacterApiOptions): string | null {
  if (options.serverUrl) return options.serverUrl.replace(/\/+$/, '');
  for (const iface of profile.interfaces) {
    const origin = httpOrigin(iface.endpoint);
    if (origin) return origin;
  }
  return null;
}

function openApi(profile: CharacterProfile, options: CharacterApiOptions): OpenApiDocument {
  const serverUrl = resolveServerUrl(profile, options);
  const schemas: Record<string, unknown> = {
    ErrorResponse: {
      type: 'object',
      required: ['error', 'message'],
      properties: {
        error: { type: 'string' },
        message: { type: 'string' },
        details: { type: 'object', additionalProperties: true },
      },
    },
  };
  const paths: Record<string, unknown> = {};
  for (const fn of profile.functions) {
    const inputName = schemaName('FunctionInput', fn.id);
    const outputName = schemaName('FunctionOutput', fn.id);
    schemas[inputName] = fn.inputSchema;
    schemas[outputName] = fn.outputSchema;
    paths[`/functions/${encodeURIComponent(fn.id)}`] = {
      post: {
        tags: ['character-functions'],
        operationId: `call_${fn.id.replace(/[^A-Za-z0-9_]/g, '_')}`,
        summary: fn.name,
        description: fn.description || fn.name,
        'x-novel-creator': {
          functionId: fn.id,
          sideEffect: fn.sideEffect,
          permissions: [...fn.permissions],
          tags: [...fn.tags],
        },
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: `#/components/schemas/${inputName}` } } },
        },
        responses: {
          '200': {
            description: '功能返回值',
            content: { 'application/json': { schema: { $ref: `#/components/schemas/${outputName}` } } },
          },
          '400': {
            description: '输入 schema 不匹配',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
          '403': {
            description: '缺少所需权限或副作用未放行',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
        },
      },
    };
  }
  const document: OpenApiDocument = {
    openapi: '3.1.0',
    info: {
      title: options.title ?? `${profile.displayName || profile.identity.name} Agent API`,
      version: profile.version || '0.1.0',
      description: profile.identity.summary || profile.persona.summary || '角色功能接口',
    },
    tags: [
      {
        name: 'character-functions',
        description: '以 JSON Schema 约束输入输出；权限与副作用见每个 operation 的 x-novel-creator。',
      },
    ],
    paths,
    components: { schemas },
    'x-novel-creator': {
      schema: CHARACTER_API_BUNDLE_SCHEMA,
      profileId: profile.id,
      generatedAt: options.now ?? Date.now(),
      sideEffects: [...new Set(profile.functions.map((fn) => fn.sideEffect))],
      permissionModel: 'declared-permissions',
    },
  };
  if (serverUrl) document.servers = [{ url: serverUrl, description: '角色接口服务' }];
  return document;
}

function mcpTool(fn: CharacterFunction): McpTool {
  return {
    name: fn.id,
    description: fn.description || fn.name,
    inputSchema: fn.inputSchema,
    annotations: {
      title: fn.name,
      readOnlyHint: fn.sideEffect === 'none' || fn.sideEffect === 'read',
      destructiveHint: fn.sideEffect === 'write',
      idempotentHint: fn.sideEffect === 'none' || fn.sideEffect === 'read',
      openWorldHint: fn.sideEffect === 'external',
    },
    _meta: {
      sideEffect: fn.sideEffect,
      permissions: [...fn.permissions],
      tags: [...fn.tags],
      outputSchema: fn.outputSchema,
    },
  };
}

function catalog(profile: CharacterProfile, options: CharacterApiOptions): CharacterInterfaceCatalog {
  return {
    schema: CHARACTER_API_BUNDLE_SCHEMA,
    profileId: profile.id,
    name: profile.displayName || profile.identity.name,
    version: profile.version || '0.1.0',
    generatedAt: options.now ?? Date.now(),
    interfaces: profile.interfaces.map((iface) => ({
      id: iface.id,
      name: iface.name,
      protocol: iface.protocol,
      endpoint: iface.endpoint,
      functionIds: [...iface.functionIds],
      description: iface.description,
    })),
    functions: profile.functions.map((fn) => ({
      id: fn.id,
      name: fn.name,
      description: fn.description,
      sideEffect: fn.sideEffect,
      permissions: [...fn.permissions],
      tags: [...fn.tags],
    })),
  };
}

function readme(profile: CharacterProfile, warnings: string[]): string {
  const lines = [
    `# ${profile.displayName || profile.identity.name} 角色接口包`,
    '',
    `- 角色 id：\`${profile.id}\``,
    `- 功能数：${profile.functions.length}`,
    `- 接口数：${profile.interfaces.length}`,
    '',
    '## 文件',
    '',
    '- `openapi.json`：OpenAPI 3.1。每个功能对应 `POST /functions/{id}`，请求/响应复用角色卡里的 JSON Schema。',
    '- `mcp-tools.json`：MCP tools 清单，含 `readOnlyHint / destructiveHint / openWorldHint`。',
    '- `interface-catalog.json`：协议、endpoint 与功能引用，供人工核对。',
    '',
    '## 安全边界',
    '',
    '- 导出只描述接口，不包含密钥、token 或真实 endpoint 凭据。',
    '- 权限写在 OpenAPI 的 `x-novel-creator.permissions` 与 MCP `_meta.permissions`；服务端仍需二次校验。',
    '- `write` 副作用默认应拒绝，必须由调用方显式放行。',
  ];
  if (warnings.length > 0) {
    lines.push('', '## 注意', '', ...warnings.map((warning) => `- ${warning}`));
  }
  return `${lines.join('\n')}\n`;
}

export function buildCharacterApiBundle(
  profile: CharacterProfile,
  options: CharacterApiOptions = {},
): CharacterApiBundle {
  assertFunctions(profile);
  const warnings: string[] = [];
  const serverUrl = resolveServerUrl(profile, options);
  if (!serverUrl) warnings.push('没有可解析的 http(s) 接口 endpoint，OpenAPI 未写 servers，接入方需自行配置基地址。');
  const interfaces = profile.interfaces.filter((iface) => iface.functionIds.length > 0);
  if (interfaces.length === 0) warnings.push('角色没有声明接口，接口包只提供功能级 OpenAPI/MCP 投影。');
  const now = options.now ?? Date.now();
  const openapi = openApi(profile, { ...options, now });
  const mcp: McpToolManifest = {
    schema: MCP_TOOLS_SCHEMA,
    server: {
      name: profile.id,
      version: profile.version || '0.1.0',
    },
    tools: profile.functions.map(mcpTool),
    generatedAt: now,
  };
  return {
    openapi,
    mcp,
    catalog: catalog(profile, { ...options, now }),
    readme: readme(profile, warnings),
    warnings,
  };
}
