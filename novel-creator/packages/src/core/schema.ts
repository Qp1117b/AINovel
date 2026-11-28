/**
 * core/schema —— 边界校验
 * 所有外部输入（模板文件、导入的 v1 配置、未来的画布存取）都必须先过这里。
 */

import { z } from 'zod';
import { EngineError } from './errors.ts';
import type { Workflow } from './types.ts';

const portTypeSchema = z.enum([
  'string',
  'number',
  'boolean',
  'object',
  'array',
  'image',
  'audio',
  'video',
  'any',
]);

export const portRefSchema = z
  .string()
  .refine((s) => {
    const i = s.indexOf(':');
    return i > 0 && i < s.length - 1 && s.indexOf(':', i + 1) === -1;
  }, '端口引用必须是 "nodeId:portId"');

export const nodeInstanceSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  params: z.record(z.string(), z.unknown()).default({}),
  position: z.object({ x: z.number(), y: z.number() }).optional(),
  layout: z.enum(['auto', 'manual']).optional(),
});

export const connectionSchema = z.object({
  from: portRefSchema,
  to: portRefSchema,
});

export const workflowSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  version: z.literal('2.0'),
  nodes: z.array(nodeInstanceSchema).min(1),
  connections: z.array(connectionSchema),
});

export type WorkflowInput = z.input<typeof workflowSchema>;

function formatZodError(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join('.') : '(root)';
    return `${path}: ${issue.message}`;
  });
}

/** 解析并校验工作流结构；失败抛 validation 类 EngineError */
export function parseWorkflow(input: unknown): Workflow {
  const parsed = workflowSchema.safeParse(input);
  if (!parsed.success) {
    throw new EngineError('validation', '工作流结构不合法：\n' + formatZodError(parsed.error).join('\n'));
  }
  return parsed.data as Workflow;
}

/** 校验单节点参数取值（类型/范围/枚举），供画布与导入共用 */
export function checkParams(
  nodeId: string,
  params: Record<string, unknown>,
  specs: { id: string; type: string; options?: string[]; min?: number; max?: number }[],
): string[] {
  const problems: string[] = [];
  for (const spec of specs) {
    const value = params[spec.id];
    if (value === undefined) continue;
    switch (spec.type) {
      case 'number': {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          problems.push(`${nodeId}.${spec.id} 必须是数字`);
          break;
        }
        if (spec.min !== undefined && value < spec.min) problems.push(`${nodeId}.${spec.id} 不能小于 ${spec.min}`);
        if (spec.max !== undefined && value > spec.max) problems.push(`${nodeId}.${spec.id} 不能大于 ${spec.max}`);
        break;
      }
      case 'boolean':
        if (typeof value !== 'boolean') problems.push(`${nodeId}.${spec.id} 必须是布尔值`);
        break;
      case 'select':
        if (spec.options && spec.options.length > 0 && !spec.options.includes(String(value))) {
          problems.push(`${nodeId}.${spec.id} 只能是 ${spec.options.join(' / ')}`);
        }
        break;
      case 'json':
        if (typeof value !== 'string' && typeof value !== 'object') {
          problems.push(`${nodeId}.${spec.id} 必须是 JSON 字符串或对象`);
        }
        break;
      default:
        break;
    }
  }
  return problems;
}
