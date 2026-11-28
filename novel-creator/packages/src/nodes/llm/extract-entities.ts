/**
 * nodes/llm/extract_entities —— 从章节正文抽取稳定实体事实
 * 只输出 JSON 数组；解析失败不拖垮章节，降级为空数组并记 warning。
 */

import { EngineError } from '../../core/errors.ts';
import type { NodeImplementation } from '../../core/registry.ts';
import type { NodeSpec } from '../../core/types.ts';
import type { EntityRecord } from '../../core/entities.ts';

const spec: NodeSpec = {
  type: 'llm.extract_entities',
  category: 'llm',
  name: '实体抽取',
  description: '用模型从正文抽取实体与稳定事实，输出结构化数组',
  inputs: [{ id: 'chapter', name: '章节正文', type: 'string' }],
  outputs: [
    { id: 'entities', name: '实体数组', type: 'object', required: true },
    { id: 'raw', name: '模型原文', type: 'string' },
  ],
  params: [
    { id: 'modelRole', name: '模型角色', type: 'select', default: '', options: ['', 'draft', 'review', 'extract'] },
    { id: 'model', name: '模型', type: 'string', default: 'mock-1' },
    { id: 'maxEntities', name: '最多实体数', type: 'number', default: 8, min: 1, max: 64 },
  ],
  implVersion: '1',
  varDeps: ['chapter'],
};

function parseEntities(text: string): EntityRecord[] | null {
  const cleaned = text.replace(/```json/gi, '```').split('```').join('');
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start < 0 || end <= start) return null;

  try {
    const parsed: unknown = JSON.parse(cleaned.slice(start, end + 1));
    if (!Array.isArray(parsed)) return null;
    const records: EntityRecord[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec['name'] !== 'string' || rec['name'].trim() === '') continue;
      const facts = Array.isArray(rec['facts'])
        ? rec['facts'].filter((f): f is string => typeof f === 'string' && f.trim() !== '')
        : [];
      if (facts.length === 0) continue;
      records.push({
        name: rec['name'].trim(),
        type: typeof rec['type'] === 'string' && rec['type'] !== '' ? rec['type'] : '角色',
        facts,
      });
    }
    return records;
  } catch {
    return null;
  }
}

const implementation: NodeImplementation = {
  spec,
  async compute(node, ctx) {
    const chapter = (ctx.inputOptional<string>('chapter') ?? ctx.var<string>('chapter') ?? '').trim();
    if (chapter === '') {
      throw new EngineError('missing_input', '实体抽取缺少正文：连 chapter 端口或用运行变量 chapter 注入', node.id);
    }
    if (!ctx.host.capabilities().text) {
      throw new EngineError('host', '当前宿主不支持文本生成', node.id);
    }

    const model = ctx.paramOrDefault<string>('model', 'mock-1');
    const modelRole = (ctx.paramOrDefault<string>('modelRole', '') ?? '').trim();
    const maxEntities = ctx.paramOrDefault<number>('maxEntities', 8);
    const prompt = [
      '你是设定管理员。只从下面章节正文里抽取「稳定事实」：身份、关系、持有物、永久伤痕、能力。',
      '不要复述剧情，不要推测未写明的内容。',
      '只输出 JSON 数组，元素形如 {"name":"林风","type":"主角","facts":["左臂有旧伤"]}，不要输出解释。',
      '',
      '正文：',
      chapter,
    ].join('\n');

    const result = await ctx.host.generateText({
      prompt,
      model,
      ...(modelRole !== '' ? { modelRole } : {}),
      temperature: 0,
      maxTokens: 800,
      signal: ctx.signal,
    });
    ctx.addUsage(result.usage);
    ctx.output('raw', result.text);

    const parsed = parseEntities(result.text);
    if (!parsed) {
      ctx.log('warn', '实体抽取返回不是合法 JSON 数组，本章按「无新增实体」处理');
      ctx.output('entities', []);
      return;
    }

    ctx.output('entities', parsed.slice(0, Math.max(1, Math.floor(maxEntities))));
  },
};

export default implementation;
