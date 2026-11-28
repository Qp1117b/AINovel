/**
 * migrate/v1-config —— 把 v1 配置文件转成 v3 节点图
 *
 * 原则：
 * 1. 迁移结果必须能通过 v3 静态校验，否则视为迁移失败（宁可报错也不产出跑不通的图）。
 * 2. 语义有损的地方一律写 warning，不静默吞掉。
 * 3. 同样的输入必须产出同样的图（id、顺序、连线都确定）。
 */

import { z } from 'zod';
import { EngineError } from '../core/errors.ts';
import type { Connection, NodeInstance, Workflow } from '../core/types.ts';
import { validateWorkflow } from '../core/graph.ts';
import { createDefaultRegistry } from '../nodes/index.ts';

const agentSchema = z.object({
  name: z.string().default(''),
  displayName: z.string().default(''),
  hover: z.string().default(''),
  role: z.string().default(''),
  stage: z.string().default(''),
  order: z.number().default(0),
  required: z.boolean().default(false),
  parallel: z.boolean().default(false),
  apiConfigId: z.string().default(''),
  inputs: z.array(z.string()).default([]),
  inputTemplate: z.string().default(''),
  inputMode: z.array(z.string()).default([]),
  autoConfig: z.array(z.number()).default([]),
  inputPrompts: z.array(z.string()).default([]),
  outputs: z.array(z.string()).default([]),
  description: z.string().default(''),
  reflowConditions: z.array(z.unknown()).default([]),
  review: z.boolean().default(false),
});

const stageSchema = z.object({
  id: z.string().default(''),
  name: z.string().default(''),
  stage: z.number().default(0),
  description: z.string().default(''),
  agents: z.array(z.string()).default([]),
  mode: z.string().default('serial'),
});

const configSchema = z.object({
  version: z.string().default('2.0'),
  description: z.string().default(''),
  mode: z.string().default('novel'),
  agents: z.record(z.string(), agentSchema).default({}),
  workflowStages: z.array(stageSchema).default([]),
  apiConfigs: z.unknown().default({}),
  categories: z.unknown().default({}),
  categoryGroups: z.unknown().default({}),
  extensions: z.unknown().default({}),
});

type V1Config = z.infer<typeof configSchema>;
type V1Agent = z.infer<typeof agentSchema>;

export interface MigrationStats {
  agents: number;
  textAgents: number;
  mediaAgents: string[];
  nodes: number;
  connections: number;
}

export interface MigrationResult {
  workflow: Workflow;
  warnings: string[];
  errors: string[];
  stats: MigrationStats;
}

const MEDIA_PATTERNS: { kind: 'image' | 'audio'; re: RegExp }[] = [
  { kind: 'image', re: /生图|绘图|图像|插画|立绘|image|img/i },
  { kind: 'audio', re: /语音|音频|配音|音乐|tts|audio|voice/i },
];

function detectMedia(agent: V1Agent): 'image' | 'audio' | null {
  const text = `${agent.displayName} ${agent.name} ${agent.description} ${agent.hover}`;
  for (const p of MEDIA_PATTERNS) {
    if (p.re.test(text)) return p.kind;
  }
  return null;
}

function nodeId(prefix: string, key: string): string {
  return `${prefix}_${key.replace(/:/g, '-')}`;
}

function modelFor(config: V1Config, apiConfigId: string): string {
  if (!apiConfigId) return 'mock-1';
  const apis = config.apiConfigs;
  if (!apis || typeof apis !== 'object' || Array.isArray(apis)) return 'mock-1';
  const api = (apis as Record<string, unknown>)[apiConfigId];
  if (api && typeof api === 'object' && !Array.isArray(api)) {
    const rec = api as Record<string, unknown>;
    for (const key of ['model', 'modelName', 'model_name']) {
      const value = rec[key];
      if (typeof value === 'string' && value.trim() !== '') return value;
    }
  }
  return 'mock-1';
}

function hasEntries(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (value && typeof value === 'object') return Object.keys(value as Record<string, unknown>).length > 0;
  return false;
}

export function migrateV1Config(input: unknown): MigrationResult {
  const parsed = configSchema.safeParse(input);
  if (!parsed.success) {
    throw new EngineError(
      'validation',
      'v1 配置结构不合法：\n' + parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n'),
    );
  }

  const config = parsed.data;
  const warnings: string[] = [];
  const errors: string[] = [];
  const warned = new Set<string>();
  const warn = (message: string): void => {
    if (warned.has(message)) return;
    warned.add(message);
    warnings.push(message);
  };

  const agentKeys = Object.keys(config.agents);
  const ordered = orderAgents(config);
  if (ordered.length === 0) {
    throw new EngineError('validation', 'v1 配置里没有任何 agent，无法迁移');
  }

  const nodes: NodeInstance[] = [];
  const connections: Connection[] = [];
  const connectedPorts = new Set<string>();
  const mediaAgents: string[] = [];
  const textAgents: string[] = [];

  const connect = (from: string, to: string): void => {
    if (connectedPorts.has(to)) {
      warn(`端口 ${to} 收到多个来源，已保留第一个（${from} 被忽略）`);
      return;
    }
    connectedPorts.add(to);
    connections.push({ from, to });
  };

  // 共享节点：用户输入 / auto 占位 / 未解析占位 / 跨章记忆占位
  const shared = new Map<string, string>();

  const ensureUser = (): string => {
    const existing = shared.get('user');
    if (existing) return existing;
    nodes.push({
      id: 'user',
      type: 'io.user_input',
      params: { prompt: '请输入本章的创作需求', mode: 'text' },
    });
    shared.set('user', 'user');
    return 'user';
  };

  const ensureConstant = (suffix: string, value: string): string => {
    const key = `const_${suffix}`;
    const existing = shared.get(key);
    if (existing) return existing;
    nodes.push({ id: key, type: 'util.constant', params: { value } });
    shared.set(key, key);
    return key;
  };

  let index = 0;
  for (const key of ordered) {
    const agent = config.agents[key];
    if (!agent) continue;

    const media = detectMedia(agent);
    if (media) {
      mediaAgents.push(key);
      nodes.push({
        id: nodeId('const', key),
        type: 'util.constant',
        params: { value: `[${media === 'image' ? '图像' : '音频'}节点「${agent.displayName || key}」未迁移]` },
        position: { x: index * 320, y: 180 },
      });
      warn(`agent ${key}（${agent.displayName || key}）是${media === 'image' ? '图像' : '音频'}节点，P2 尚未实现对应节点，已用常量占位`);
      index++;
      continue;
    }

    textAgents.push(key);

    const template = buildTemplate(agent, warn);
    const tplId = nodeId('tpl', key);
    const genId = nodeId('gen', key);

    nodes.push({
      id: tplId,
      type: 'util.template',
      params: { template },
      position: { x: index * 320, y: 0 },
    });
    nodes.push({
      id: genId,
      type: 'llm.generate',
      params: {
        model: modelFor(config, agent.apiConfigId),
        temperature: 0.8,
        maxTokens: 2000,
      },
      position: { x: index * 320, y: 180 },
    });
    connect(`${tplId}:text`, `${genId}:prompt`);

    agent.inputs.forEach((ref, i) => {
      const source = resolveInput(ref, key, ordered, config, ensureUser, ensureConstant, warn);
      if (!source) return;
      connect(source, `${tplId}:in${i}`);
    });

    if (agent.reflowConditions.length > 0) {
      warn(`agent ${key} 带 ${agent.reflowConditions.length} 条回流条件：P2 未实现控制流节点，回流条件被丢弃`);
    }
    if (agent.parallel) warn(`agent ${key} 标记为并行：迁移后仍按拓扑依赖执行，不保证与 v1 相同的并行分组`);
    if (agent.review) warn(`agent ${key} 开启了人工审核：v3 暂无审核闸门`);
    if (agent.required) {
      // required 在 v3 里对应“必选节点”，当前图里本来就是必执行节点，仅提示语义变化
      warn(`agent ${key} 的 required 语义已由图的连通性取代`);
    }

    index++;
  }

  // 章节落盘节点（互动小说模式不生成章节）
  if (config.mode === 'interactive') {
    warn(`配置模式为 interactive：不生成章节节点，产物由互动脚本导出（P4 实现）`);
  } else {
    const last = [...textAgents].reverse().find((k) => config.agents[k]);
    if (last) {
      nodes.push({
        id: 'chapter',
        type: 'io.chapter',
        params: { index: 1, title: config.description ? firstLine(config.description) : '第一章' },
        position: { x: Math.max(0, (index - 1) * 320), y: 360 },
      });
      connect(`${nodeId('gen', last)}:text`, 'chapter:content');
    }
  }

  if (hasEntries(config.categories)) {
    warn('categories 预选树未迁移：v3 用模板 + 向导替代，旧预选配置不再生效');
  }
  if (config.mode === 'interactive') {
    warn('互动小说控件/变量/分支逻辑未迁移（P4 的 Galgame 插件负责）');
  }

  const workflow: Workflow = {
    id: `migrated-${config.mode || 'novel'}-${agentKeys.length}`,
    name: config.description ? firstLine(config.description) : '迁移自 v1 配置',
    version: '2.0',
    nodes,
    connections,
  };

  const registry = createDefaultRegistry();
  const issues = validateWorkflow(workflow, (node) => registry.specFor(node));
  for (const issue of issues) {
    errors.push(issue.message);
  }

  return {
    workflow,
    warnings,
    errors,
    stats: {
      agents: agentKeys.length,
      textAgents: textAgents.length,
      mediaAgents,
      nodes: nodes.length,
      connections: connections.length,
    },
  };
}

function firstLine(text: string): string {
  const line = text.split('\n')[0] ?? '';
  return line.trim().slice(0, 40) || '迁移工作流';
}

function orderAgents(config: V1Config): string[] {
  const fromStages: string[] = [];
  for (const stage of [...config.workflowStages].sort((a, b) => a.stage - b.stage)) {
    for (const key of stage.agents) {
      if (config.agents[key] && !fromStages.includes(key)) fromStages.push(key);
    }
  }

  const rest = Object.keys(config.agents)
    .filter((k) => !fromStages.includes(k))
    .sort((a, b) => {
      const oa = config.agents[a]?.order ?? 0;
      const ob = config.agents[b]?.order ?? 0;
      return oa - ob;
    });

  return [...fromStages, ...rest];
}

/**
 * v1 的输入是「【】」空盒，按顺序对应 inputs。
 * 这里把它们换成 {{in0}}/{{in1}}…，端口由模板节点自动派生。
 */
function buildTemplate(agent: V1Agent, warn: (m: string) => void): string {
  const slots = agent.inputs.length;
  let used = 0;
  let template = agent.inputTemplate;
  if (!template) {
    warn(`agent ${agent.displayName || '未命名'} 没有 inputTemplate，使用空模板`);
  }

  template = template.replace(/【】/g, () => {
    if (used < slots) {
      const placeholder = `{{in${used}}}`;
      used++;
      return placeholder;
    }
    return '〔未映射的输入〕';
  });

  if (used < slots) {
    const missing: string[] = [];
    for (let i = used; i < slots; i++) missing.push(`{{in${i}}}`);
    template += '\n\n【输入】\n' + missing.join('\n\n');
    warn(`agent ${agent.displayName || '未命名'} 有 ${slots - used} 个输入在模板里没有对应空盒，已追加到末尾`);
  }

  return template;
}

function resolveInput(
  ref: string,
  agentKey: string,
  ordered: string[],
  config: V1Config,
  ensureUser: () => string,
  ensureConstant: (suffix: string, value: string) => string,
  warn: (m: string) => void,
): string | null {
  const trimmed = ref.trim();

  if (trimmed === 'user') {
    return `${ensureUser()}:result`;
  }

  if (trimmed === 'auto') {
    warn(`agent ${agentKey} 的 auto 输入没有可自动生成的内容，已用空常量占位`);
    return `${ensureConstant('auto', '')}:text`;
  }

  if (trimmed === 'before') {
    const position = ordered.indexOf(agentKey);
    const prev = position > 0 ? ordered[position - 1] : undefined;
    if (!prev) return null;
    const prevAgent = config.agents[prev];
    if (!prevAgent) return null;
    const prefix = detectMedia(prevAgent) ? 'const' : 'gen';
    return `${nodeId(prefix, prev)}:text`;
  }

  // "X.last" 是跨章记忆，不是本章依赖：不能连到本章的 X 输出，否则必成环
  if (trimmed.includes('.')) {
    const base = trimmed.split('.')[0] ?? '';
    const target = config.agents[base];
    if (target) {
      warn(`agent ${agentKey} 引用 ${trimmed}（跨章记忆）：P2 用常量占位，P4 换成状态快照节点`);
      return `${ensureConstant(`memory_${base}`, `[上一章「${target.displayName || base}」的输出]`)}:text`;
    }
  }

  if (config.agents[trimmed]) {
    const target = config.agents[trimmed];
    const prefix = target && detectMedia(target) ? 'const' : 'gen';
    return `${nodeId(prefix, trimmed)}:text`;
  }

  warn(`agent ${agentKey} 的输入 "${ref}" 无法解析（不是 user/auto/before/已存在的 agent key），已用空常量占位`);
  return `${ensureConstant('unresolved', '')}:text`;
}
