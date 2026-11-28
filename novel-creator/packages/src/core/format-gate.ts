/**
 * core/format-gate —— 六形态发布门禁与补齐计划
 *
 * 审校负责给出分数与检查项；这里把它变成可执行的发布条件：
 *   - 每个形态必须达到最低分，并处于允许的审校状态
 *   - 未通过时按“失败 → 高权重警告 → 低权重警告”排出补齐顺序
 *
 * 门禁不修改故事图，只回答“现在能不能发、下一步先补什么”。
 */

import type {
  AuditCheckStatus,
  AuditStatus,
  FormatAudit,
  FormatAuditCheck,
} from './format-audit.ts';
import type { FormatGatePolicy, FormatGateStatus } from './format-settings.ts';
import { CHAPTER_FORMATS, type ChapterFormat } from './story.ts';

export type RepairPriority = 1 | 2 | 3;

export interface FormatGateOptions {
  /** 默认检查六形态；也可以只检查正在发布的几种 */
  formats?: ChapterFormat[];
  /** 默认最低分，逐形态 policy 优先 */
  minScore?: number;
  /** 默认允许状态，逐形态 policy 优先 */
  allowedStatuses?: FormatGateStatus[];
  /** 章级逐形态门禁；优先于 minScore / allowedStatuses */
  policies?: Partial<Record<ChapterFormat, FormatGatePolicy>>;
}

export interface FormatGateReason {
  checkId: string;
  label: string;
  status: AuditCheckStatus;
  detail: string;
  weight: number;
  repair: string;
}

export interface FormatGateItem {
  format: ChapterFormat;
  name: string;
  score: number;
  status: AuditStatus;
  passed: boolean;
  minScore: number;
  allowedStatuses: FormatGateStatus[];
  threshold: string;
  reasons: FormatGateReason[];
}

export interface FormatRepairStep extends FormatGateReason {
  format: ChapterFormat;
  formatName: string;
  priority: RepairPriority;
}

export interface FormatGateReport {
  passed: boolean;
  minScore: number;
  allowedStatuses: FormatGateStatus[];
  items: FormatGateItem[];
  blocked: ChapterFormat[];
  repairs: FormatRepairStep[];
}

function pct(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function repairAction(audit: FormatAudit, check: FormatAuditCheck): string {
  const target = audit.target;
  switch (check.id) {
    case 'body':
      return `补正文至 ≥ ${target.bodyChars} 字；先补场景动作与转折，不要用重复句凑字数。`;
    case 'placeholder':
      return '把 TODO / 待补 / 空场景提示替换成真实剧情；占位文本不能进入发布包。';
    case 'rhythm':
      return '拆分超长句，把平均句长压到 50 字以内，给段落留呼吸。';
    case 'repetition':
      return '改写完全重复的句子，只保留一次刻意的重复。';
    case 'titles':
      return '给空标题或空正文场景补齐标题与正文。';
    case 'mainline':
      return '补一条从入口到结局的主线路径，至少让两个场景可连续阅读。';
    case 'images':
      return `为缺插图的场景补图，目标覆盖 ${pct(target.mediaCoverage)} 的场景。`;
    case 'captions':
      return '给插图补标题、模型或提示词，保证图注可追溯、可复现。';
    case 'media':
      return '先生成并挂载至少一个图片资产，再谈富文本排版。';
    case 'structure':
      return '修复断边、重复场景 id、不可达场景；结构错误会让运行时直接崩。';
    case 'choices':
      return '增加 choice 边，并让每个选择产生可见后果。';
    case 'choice-density':
      return '至少每 4 个场景有 1 个选择，避免互动小说退化成纯阅读。';
    case 'variables':
      return '声明至少一个状态变量，让选择可以积累而不是即时重置。';
    case 'endings':
      return '补一个终止场景作为结局，形成可到达的闭环。';
    case 'conditions':
      return '给至少一条选择边加条件，让状态真正分流。';
    case 'backgrounds':
      return '为场景补背景图，优先 16:9 舞台构图。';
    case 'standings':
      return '给关键出场场景补角色立绘，保持同一角色造型一致。';
    case 'bgm':
      return '补 BGM 资产，并标注每个场景的情绪与音量。';
    case 'voice':
      return '补关键对白语音；没有语音的 Galgame 会明显掉档。';
    case 'dialogue':
      return '提高引号对白比例到 18% 以上；Galgame 不能只剩旁白。';
    case 'shots':
      return `拆分镜到 ≥ ${target.shots} 个；长场景优先拆成 2–3 个镜头。`;
    case 'visuals':
      return `给缺画面的镜头补图或片段，目标覆盖 ${pct(target.mediaCoverage)}。`;
    case 'subtitles':
      return '给每个镜头写字幕或旁白，保证静音也能读懂。';
    case 'duration':
      return `补旁白至 ≥ ${target.bodyChars} 字，或调整单镜时长。`;
    case 'subtitle-rate':
      return '降低单镜字数或延长单镜时长，字幕控制在 10 字/秒以内。';
    case 'audio':
      return '补 BGM 或配音，别让视频只有字幕。';
    case 'scenes':
      return `扩展到 ≥ ${target.shots} 个场景，先补可玩的 vertical slice。`;
    case 'density':
      return '每个场景至少 60 字可交互内容，避免点一下就跳过。';
    default:
      return `补齐「${check.label}」：${check.detail}`;
  }
}

function reasonOf(audit: FormatAudit, check: FormatAuditCheck): FormatGateReason {
  return {
    checkId: check.id,
    label: check.label,
    status: check.status,
    detail: check.detail,
    weight: check.weight,
    repair: repairAction(audit, check),
  };
}

function priorityOf(reason: FormatGateReason): RepairPriority {
  if (reason.status === 'fail') return 1;
  return reason.weight >= 2 ? 2 : 3;
}

export function evaluateFormatGate(
  audits: Record<ChapterFormat, FormatAudit>,
  options: FormatGateOptions = {},
): FormatGateReport {
  const formats = options.formats ?? CHAPTER_FORMATS.map((item) => item.id);
  const defaultMinScore = options.minScore ?? 80;
  const defaultStatuses: FormatGateStatus[] = options.allowedStatuses ?? ['ready'];

  const items: FormatGateItem[] = formats.map((format) => {
    const audit = audits[format];
    const policy = options.policies?.[format];
    const minScore = policy?.minScore ?? defaultMinScore;
    const allowedStatuses = policy?.allowedStatuses ?? defaultStatuses;
    const reasons: FormatGateReason[] = [];
    if (audit.score < minScore) {
      reasons.push({
        checkId: 'score',
        label: '综合分',
        status: 'fail',
        detail: `${audit.score} / ${minScore}`,
        weight: 3,
        repair: `把「${audit.name}」综合分提高到 ${minScore} 以上；先处理失败项，再补高权重警告。`,
      });
    }
    if (!allowedStatuses.includes(audit.status)) {
      reasons.push({
        checkId: 'status',
        label: '审校状态',
        status: audit.status === 'empty' ? 'fail' : 'warn',
        detail: `${audit.status}，允许：${allowedStatuses.join(' / ')}`,
        weight: 3,
        repair: `把「${audit.name}」从 ${audit.status} 提升到 ${allowedStatuses.join(' / ')}。`,
      });
    }
    for (const check of audit.checks) {
      if (check.status !== 'pass') reasons.push(reasonOf(audit, check));
    }
    return {
      format,
      name: audit.name,
      score: audit.score,
      status: audit.status,
      passed: audit.score >= minScore && allowedStatuses.includes(audit.status),
      minScore,
      allowedStatuses,
      threshold: `≥ ${minScore} 分 · ${allowedStatuses.join(' / ')}`,
      reasons,
    };
  });

  const repairs: FormatRepairStep[] = items
    .flatMap((item) =>
      item.reasons
        .filter((reason) => reason.checkId !== 'score' && reason.checkId !== 'status')
        .map((reason) => ({
          ...reason,
          format: item.format,
          formatName: item.name,
          priority: priorityOf(reason),
        })),
    )
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      if (a.weight !== b.weight) return b.weight - a.weight;
      return formats.indexOf(a.format) - formats.indexOf(b.format);
    });

  const blocked = items.filter((item) => !item.passed).map((item) => item.format);
  return {
    passed: blocked.length === 0,
    minScore: defaultMinScore,
    allowedStatuses: defaultStatuses,
    items,
    blocked,
    repairs,
  };
}

export function formatRepairPlan(
  audits: Record<ChapterFormat, FormatAudit>,
  options: FormatGateOptions = {},
): FormatRepairStep[] {
  return evaluateFormatGate(audits, options).repairs;
}
