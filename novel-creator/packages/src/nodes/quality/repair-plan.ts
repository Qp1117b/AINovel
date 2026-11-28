/**
 * nodes/quality/repair-plan —— 六形态补齐计划编排
 *
 * 不自动改写内容，只把一个形态的失败项按“结构 → 内容/素材并行 → 复检”折叠，
 * 供下游分支、人工确认或外部工作流调度器消费。
 */

import { EngineError } from '../../core/errors.ts';
import { auditChapterFormats } from '../../core/format-audit.ts';
import { evaluateFormatGate } from '../../core/format-gate.ts';
import { buildFormatRepairPlan } from '../../core/format-repair.ts';
import { normalizeFormatProfiles } from '../../core/format-settings.ts';
import { isMediaAsset } from '../../core/media.ts';
import type { MediaAsset } from '../../core/media.ts';
import type { NodeImplementation } from '../../core/registry.ts';
import { CHAPTER_FORMATS, type ChapterFormat, type StoryGraph } from '../../core/story.ts';
import type { NodeSpec } from '../../core/types.ts';

const FORMAT_IDS = CHAPTER_FORMATS.map((item) => item.id);

function asStory(value: unknown): StoryGraph | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    record['version'] !== '1.0' ||
    !Array.isArray(record['scenes']) ||
    typeof record['entry'] !== 'string' ||
    (record['edges'] !== undefined && !Array.isArray(record['edges']))
  ) {
    return null;
  }
  return value as unknown as StoryGraph;
}

function asFormat(value: unknown): ChapterFormat {
  if (typeof value === 'string' && FORMAT_IDS.includes(value as ChapterFormat)) return value as ChapterFormat;
  throw new EngineError('validation', `未知形态：${String(value)}；可选 ${FORMAT_IDS.join(' / ')}`);
}

const spec: NodeSpec = {
  type: 'quality.repair_plan',
  category: 'control',
  name: '六形态补齐计划',
  description: '按当前故事图与形态规格，把一个形态的失败项编排成串行/并行补齐路径',
  inputs: [
    { id: 'story', name: '故事图', type: 'object', required: true },
    { id: 'media', name: '章节媒体', type: 'array' },
    { id: 'profiles', name: '形态参数（可选覆盖）', type: 'object' },
  ],
  outputs: [
    { id: 'plan', name: '补齐计划', type: 'object', required: true },
    { id: 'passed', name: '是否已通过', type: 'boolean', required: true },
    { id: 'summary', name: '路径摘要', type: 'string', required: true },
    { id: 'taskCount', name: '任务数', type: 'number', required: true },
  ],
  params: [
    {
      id: 'format',
      name: '目标形态',
      type: 'select',
      default: 'text',
      options: FORMAT_IDS,
    },
  ],
  implVersion: '1',
};

const implementation: NodeImplementation = {
  spec,
  async compute(node, ctx) {
    const story = asStory(ctx.input<unknown>('story'));
    if (!story) throw new EngineError('validation', 'story 不是合法的故事图', node.id);
    const format = asFormat(ctx.paramOrDefault<string>('format', 'text'));
    const profiles = normalizeFormatProfiles(
      ctx.inputOptional<unknown>('profiles') ?? {},
    );
    const rawMedia = ctx.inputOptional<unknown>('media');
    const media = Array.isArray(rawMedia) ? rawMedia.filter((item): item is MediaAsset => isMediaAsset(item)) : [];
    const audits = auditChapterFormats(story, media, profiles);
    const audit = audits[format];
    const gate = evaluateFormatGate(audits, {
      formats: [format],
      minScore: profiles[format].gate.minScore,
      allowedStatuses: profiles[format].gate.allowedStatuses,
    });
    const item = gate.items[0];
    if (!item) throw new EngineError('validation', `无法生成 ${format} 的门禁项`, node.id);
    const plan = buildFormatRepairPlan(audit, item);

    ctx.output('plan', plan);
    ctx.output('passed', plan.passed);
    ctx.output('summary', plan.summary);
    ctx.output('taskCount', plan.tasks.length);
  },
};

export default implementation;
