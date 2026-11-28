/**
 * nodes/llm/check_consistency —— 连续性审校
 * 对照实体档案检查章节矛盾；只报告，不阻断章节落库。
 */

import { EngineError } from '../../core/errors.ts';
import type { NodeImplementation } from '../../core/registry.ts';
import type { NodeSpec } from '../../core/types.ts';

export interface ConsistencyIssue {
  severity: 'error' | 'warn';
  entity: string;
  message: string;
}

const spec: NodeSpec = {
  type: 'llm.check_consistency',
  category: 'llm',
  name: '一致性审校',
  description: '对照实体档案检查章节矛盾，输出问题清单',
  inputs: [{ id: 'chapter', name: '章节正文', type: 'string' }],
  outputs: [
    { id: 'issues', name: '问题清单', type: 'object', required: true },
    { id: 'blocking', name: '存在阻断问题', type: 'boolean', required: true },
    { id: 'raw', name: '模型原文', type: 'string' },
  ],
  params: [
    { id: 'modelRole', name: '模型角色', type: 'select', default: '', options: ['', 'draft', 'review', 'extract'] },
    { id: 'model', name: '模型', type: 'string', default: 'mock-1' },
    { id: 'maxIssues', name: '最多问题数', type: 'number', default: 10, min: 1, max: 50 },
  ],
  implVersion: '1',
  varDeps: ['chapter', 'memory'],
};

function parseIssues(text: string, limit: number): ConsistencyIssue[] | null {
  const cleaned = text.replace(/```json/gi, '```').split('```').join('');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;

  try {
    const parsed: unknown = JSON.parse(cleaned.slice(start, end + 1));
    if (!parsed || typeof parsed !== 'object') return null;
    const raw = (parsed as Record<string, unknown>)['issues'];
    if (!Array.isArray(raw)) return null;

    const issues: ConsistencyIssue[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec['message'] !== 'string' || rec['message'].trim() === '') continue;
      issues.push({
        severity: rec['severity'] === 'error' ? 'error' : 'warn',
        entity: typeof rec['entity'] === 'string' ? rec['entity'] : '未指明',
        message: rec['message'],
      });
    }
    return issues.slice(0, limit);
  } catch {
    return null;
  }
}

const implementation: NodeImplementation = {
  spec,
  async compute(node, ctx) {
    const chapter = (ctx.inputOptional<string>('chapter') ?? ctx.var<string>('chapter') ?? '').trim();
    if (chapter === '') {
      throw new EngineError('missing_input', '一致性审校缺少正文', node.id);
    }
    if (!ctx.host.capabilities().text) {
      throw new EngineError('host', '当前宿主不支持文本生成', node.id);
    }

    const model = ctx.paramOrDefault<string>('model', 'mock-1');
    const modelRole = (ctx.paramOrDefault<string>('modelRole', '') ?? '').trim();
    const limit = ctx.paramOrDefault<number>('maxIssues', 10);
    const memory = (ctx.var<string>('memory') ?? '').trim();

    const prompt = [
      '你是连续性审校。对照「设定档案」检查「章节正文」是否矛盾：身份、关系、持有物、生死/在场、时间线。',
      '只输出 JSON 对象：{"issues":[{"severity":"error|warn","entity":"林风","message":"..."}]}；没有矛盾输出 {"issues":[]}。',
      '',
      '设定档案：',
      memory === '' ? '（无）' : memory,
      '',
      '章节正文：',
      chapter,
    ].join('\n');

    const result = await ctx.host.generateText({
      prompt,
      model,
      ...(modelRole !== '' ? { modelRole } : {}),
      temperature: 0,
      maxTokens: 600,
      signal: ctx.signal,
    });
    ctx.addUsage(result.usage);
    ctx.output('raw', result.text);

    const issues = parseIssues(result.text, limit);
    if (!issues) {
      ctx.log('warn', '一致性审校返回不是合法 JSON，按「无问题」处理');
      ctx.output('issues', []);
      ctx.output('blocking', false);
      return;
    }

    ctx.output('issues', issues);
    ctx.output('blocking', issues.some((i) => i.severity === 'error'));
  },
};

export default implementation;
