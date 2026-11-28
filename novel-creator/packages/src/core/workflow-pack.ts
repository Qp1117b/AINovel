/**
 * core/workflow-pack —— 工作流模板包
 *
 * 模板是跨项目复用的最小单位；模板包把多个模板打成一份带 schema 的 JSON，
 * 用于导出到另一台机器/另一个项目，再导入画布模板库。导入不覆盖现有模板：
 * 同 id 自动改名，超出上限的条目跳过，保证画布模板库始终可用。
 */

import {
  WORKFLOW_TEMPLATE_SCHEMA,
  parseWorkflowTemplate,
  type WorkflowTemplate,
} from './workflow-template.ts';

export const WORKFLOW_TEMPLATE_PACK_SCHEMA = 'novel-creator/workflow-template-pack@1' as const;
export const WORKFLOW_TEMPLATE_PACK_LIMIT = 16;

export interface WorkflowTemplatePack {
  schema: typeof WORKFLOW_TEMPLATE_PACK_SCHEMA;
  name: string;
  description: string;
  exportedAt: number;
  templates: WorkflowTemplate[];
}

export interface WorkflowTemplateImportResult {
  templates: WorkflowTemplate[];
  imported: number;
  renamed: number;
  skipped: number;
  existing: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nextTemplateId(base: string, used: Set<string>): string {
  let suffix = 2;
  while (true) {
    const candidate = `${base.slice(0, 74)}_${suffix}`;
    if (!used.has(candidate)) return candidate;
    suffix += 1;
  }
}

export function createWorkflowTemplatePack(
  templates: WorkflowTemplate[],
  options: { name?: string; description?: string; now?: number } = {},
): WorkflowTemplatePack {
  if (!Array.isArray(templates) || templates.length === 0) {
    throw new Error('模板包至少要有 1 个模板');
  }
  if (templates.length > WORKFLOW_TEMPLATE_PACK_LIMIT) {
    throw new Error(`模板包最多 ${WORKFLOW_TEMPLATE_PACK_LIMIT} 个模板`);
  }
  const parsed = templates.map((template) => parseWorkflowTemplate(template));
  const ids = new Set(parsed.map((template) => template.id));
  if (ids.size !== parsed.length) throw new Error('模板包存在重复模板 id');
  const now = options.now ?? Date.now();
  return {
    schema: WORKFLOW_TEMPLATE_PACK_SCHEMA,
    name: (options.name ?? '工作流模板包').trim().slice(0, 80) || '工作流模板包',
    description: (options.description ?? '').trim().slice(0, 240),
    exportedAt: now,
    templates: parsed,
  };
}

export function parseWorkflowTemplatePack(raw: unknown): WorkflowTemplatePack {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      throw new Error('模板包不是合法 JSON');
    }
  }
  if (!isRecord(value)) throw new Error('模板包必须是对象');
  if (value.schema !== WORKFLOW_TEMPLATE_PACK_SCHEMA) {
    throw new Error(`模板包 schema 必须是 ${WORKFLOW_TEMPLATE_PACK_SCHEMA}`);
  }
  if (!Array.isArray(value.templates) || value.templates.length === 0) {
    throw new Error('模板包至少要有 1 个模板');
  }
  if (value.templates.length > WORKFLOW_TEMPLATE_PACK_LIMIT) {
    throw new Error(`模板包最多 ${WORKFLOW_TEMPLATE_PACK_LIMIT} 个模板`);
  }
  const templates = value.templates.map((template) => parseWorkflowTemplate(template));
  const ids = new Set(templates.map((template) => template.id));
  if (ids.size !== templates.length) throw new Error('模板包存在重复模板 id');
  const name = typeof value.name === 'string' ? value.name.trim().slice(0, 80) : '';
  const description = typeof value.description === 'string' ? value.description.trim().slice(0, 240) : '';
  const exportedAt = Number(value.exportedAt);
  if (!Number.isFinite(exportedAt)) throw new Error('模板包导出时间非法');
  return {
    schema: WORKFLOW_TEMPLATE_PACK_SCHEMA,
    name: name || '工作流模板包',
    description,
    exportedAt,
    templates,
  };
}

export function serializeWorkflowTemplatePack(pack: WorkflowTemplatePack): string {
  return JSON.stringify(parseWorkflowTemplatePack(pack), null, 2);
}

/**
 * 把模板包并入现有模板库。
 * 规则：同 id 不覆盖，导入项自动加 `_2` 后缀；上限 16，超出部分计入 skipped。
 */
export function mergeWorkflowTemplatePack(
  existingTemplates: WorkflowTemplate[],
  packTemplates: WorkflowTemplate[],
  options: { limit?: number } = {},
): WorkflowTemplateImportResult {
  const limit = options.limit ?? WORKFLOW_TEMPLATE_PACK_LIMIT;
  const existing = existingTemplates.map((template) => parseWorkflowTemplate(template));
  const used = new Set(existing.map((template) => template.id));
  const templates = [...existing];
  let renamed = 0;
  let skipped = 0;
  for (const raw of packTemplates) {
    const template = parseWorkflowTemplate(raw);
    if (templates.length >= limit) {
      skipped += 1;
      continue;
    }
    let id = template.id;
    if (used.has(id)) {
      id = nextTemplateId(id, used);
      renamed += 1;
    }
    used.add(id);
    templates.push({ ...template, id });
  }
  return {
    templates,
    imported: templates.length - existing.length,
    renamed,
    skipped,
    existing: existing.length,
  };
}

export const WORKFLOW_TEMPLATE_PACK_META = {
  schema: WORKFLOW_TEMPLATE_PACK_SCHEMA,
  templateSchema: WORKFLOW_TEMPLATE_SCHEMA,
  limit: WORKFLOW_TEMPLATE_PACK_LIMIT,
} as const;
