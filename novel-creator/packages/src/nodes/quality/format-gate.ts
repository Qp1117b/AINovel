/**
 * nodes/quality/format-gate —— 六形态发布门禁
 *
 * report 模式输出完整审校与补齐计划，供下游分支/人工确认；
 * enforce 模式在未达标时抛 validation，阻断发布链路。
 */

import { EngineError } from '../../core/errors.ts';
import { auditChapterFormats, type AuditStatus } from '../../core/format-audit.ts';
import { evaluateFormatGate } from '../../core/format-gate.ts';
import { normalizeFormatProfiles, type FormatGatePolicy } from '../../core/format-settings.ts';
import type { MediaAsset } from '../../core/media.ts';
import type { NodeImplementation } from '../../core/registry.ts';
import { CHAPTER_FORMATS, normalizeFormats, type ChapterFormat, type StoryGraph } from '../../core/story.ts';
import type { NodeSpec } from '../../core/types.ts';

const DEFAULT_FORMATS = CHAPTER_FORMATS.map((item) => item.id).join(',');
const STATUSES: AuditStatus[] = ['ready', 'partial', 'empty'];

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
  for (const scene of record['scenes']) {
    if (
      !scene ||
      typeof scene !== 'object' ||
      typeof (scene as Record<string, unknown>)['id'] !== 'string' ||
      typeof (scene as Record<string, unknown>)['title'] !== 'string' ||
      typeof (scene as Record<string, unknown>)['content'] !== 'string'
    ) {
      return null;
    }
  }
  return value as unknown as StoryGraph;
}

function parseFormats(value: unknown): ReturnType<typeof normalizeFormats> {
  const raw = String(value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return normalizeFormats(raw.length > 0 ? raw : DEFAULT_FORMATS.split(','));
}

function parseStatuses(value: unknown): AuditStatus[] {
  const raw = String(value ?? 'ready')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const invalid = raw.filter((item) => !STATUSES.includes(item as AuditStatus));
  if (invalid.length > 0) {
    throw new EngineError('validation', `未知审校状态：${invalid.join(', ')}；可选 ${STATUSES.join(' / ')}`);
  }
  return raw.length > 0 ? raw.map((item) => item as AuditStatus) : ['ready'];
}

const spec: NodeSpec = {
  type: 'quality.format_gate',
  category: 'control',
  name: '六形态质量门禁',
  description: '按画质档位审校六形态内容；可只报告，也可在未达标时阻断发布',
  inputs: [
    { id: 'story', name: '故事图', type: 'object', required: true },
    { id: 'media', name: '章节媒体', type: 'array' },
    { id: 'profiles', name: '形态参数（可选覆盖）', type: 'object' },
  ],
  outputs: [
    { id: 'passed', name: '是否通过', type: 'boolean', required: true },
    { id: 'report', name: '门禁报告', type: 'object', required: true },
    { id: 'blocked', name: '未通过形态', type: 'array', required: true },
    { id: 'repairs', name: '补齐计划', type: 'array', required: true },
  ],
  params: [
    { id: 'formats', name: '检查形态（逗号分隔）', type: 'string', default: DEFAULT_FORMATS },
    {
      id: 'policySource',
      name: '门禁策略来源',
      type: 'select',
      default: 'profile',
      options: ['profile', 'params'],
    },
    { id: 'minScore', name: '最低分（params 模式）', type: 'number', default: 80, min: 0, max: 100 },
    { id: 'allowedStatuses', name: '允许状态（params 模式）', type: 'string', default: 'ready' },
    {
      id: 'mode',
      name: '未通过时',
      type: 'select',
      default: 'report',
      options: ['report', 'enforce'],
    },
  ],
  implVersion: '1',
};

const implementation: NodeImplementation = {
  spec,
  async compute(node, ctx) {
    const story = asStory(ctx.input<unknown>('story'));
    if (!story) {
      throw new EngineError('validation', `节点 ${node.id} 的 story 不是合法 StoryGraph`, node.id);
    }

    const rawMedia = ctx.inputOptional<unknown>('media');
    const media: MediaAsset[] = Array.isArray(rawMedia) ? (rawMedia as MediaAsset[]) : [];
    const rawProfiles = ctx.inputOptional<unknown>('profiles');
    const profiles = normalizeFormatProfiles(rawProfiles);
    const formats = parseFormats(ctx.paramOrDefault<unknown>('formats', DEFAULT_FORMATS));
    const policySource = String(ctx.paramOrDefault<unknown>('policySource', 'profile'));
    if (policySource !== 'profile' && policySource !== 'params') {
      throw new EngineError('validation', `未知门禁策略来源：${policySource}；可选 profile / params`, node.id);
    }
    const minScore = Number(ctx.paramOrDefault<unknown>('minScore', 80));
    if (!Number.isFinite(minScore) || minScore < 0 || minScore > 100) {
      throw new EngineError('validation', `最低分必须是 0–100，实际 ${minScore}`, node.id);
    }
    const allowedStatuses = parseStatuses(ctx.paramOrDefault<unknown>('allowedStatuses', 'ready'));
    const mode = String(ctx.paramOrDefault<unknown>('mode', 'report'));
    if (mode !== 'report' && mode !== 'enforce') {
      throw new EngineError('validation', `未知门禁模式：${mode}；可选 report / enforce`, node.id);
    }

    const audits = auditChapterFormats(story, media, profiles);
    const policies = Object.fromEntries(
      formats.map((format) => [format, profiles[format].gate]),
    ) as Partial<Record<ChapterFormat, FormatGatePolicy>>;
    const report = evaluateFormatGate(audits, {
      formats,
      ...(policySource === 'params'
        ? { minScore, allowedStatuses }
        : { policies }),
    });

    ctx.output('passed', report.passed);
    ctx.output('report', report);
    ctx.output('blocked', report.blocked);
    ctx.output('repairs', report.repairs);

    ctx.log('info', `六形态门禁 ${report.passed ? '通过' : '未通过'}`, {
      minScore,
      blocked: report.blocked,
      repairs: report.repairs.length,
    });

    if (!report.passed && mode === 'enforce') {
      const blockedText = report.items
        .filter((item) => !item.passed)
        .map((item) => `${item.name} ${item.score} 分/${item.status}`)
        .join('；');
      throw new EngineError('validation', `六形态质量门禁未通过：${blockedText}`, node.id);
    }
  },
};

export default implementation;
