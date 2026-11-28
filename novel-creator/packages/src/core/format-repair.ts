/**
 * core/format-repair —— 把一个形态的失败项折叠成可编排的补齐路径
 *
 * 门禁只回答“哪里不达标”；这里继续回答“先修什么、哪些能并行、何时复检”。
 * 输出是计划，不是自动改写：结构类问题必须串行，内容/素材可在各自阶段并行。
 */

import type { FormatAudit } from './format-audit.ts';
import type { FormatGateItem, FormatGateReason } from './format-gate.ts';

export type RepairStageId = 'structure' | 'content' | 'media' | 'review';
export type RepairStageMode = 'serial' | 'parallel';

export interface FormatRepairTask {
  id: string;
  checkId: string;
  title: string;
  stage: RepairStageId;
  priority: 1 | 2 | 3;
  action: string;
  acceptance: string;
  /** 同一阶段内可与其他任务并行 */
  parallel: boolean;
}

export interface FormatRepairStage {
  id: RepairStageId;
  label: string;
  mode: RepairStageMode;
  tasks: FormatRepairTask[];
}

export interface FormatRepairPlan {
  format: string;
  formatName: string;
  score: number;
  minScore: number;
  allowedStatuses: string[];
  passed: boolean;
  summary: string;
  target: {
    bodyChars: number;
    mediaCoverage: number;
    shots: number;
  };
  stages: FormatRepairStage[];
  tasks: FormatRepairTask[];
  /** 必须先完成的 P1 任务与最终复检，按执行顺序 */
  criticalPath: string[];
}

const STAGES: Array<{ id: RepairStageId; label: string; mode: RepairStageMode }> = [
  { id: 'structure', label: '先修结构', mode: 'serial' },
  { id: 'content', label: '并行补内容', mode: 'parallel' },
  { id: 'media', label: '并行补素材', mode: 'parallel' },
  { id: 'review', label: '复跑门禁', mode: 'serial' },
];

const STRUCTURE_CHECKS = new Set([
  'scenes',
  'mainline',
  'structure',
  'choices',
  'choice-density',
  'variables',
  'endings',
  'conditions',
  'titles',
]);
const MEDIA_CHECKS = new Set([
  'images',
  'media',
  'captions',
  'backgrounds',
  'standings',
  'bgm',
  'voice',
  'shots',
  'visuals',
  'audio',
]);

function stageOf(checkId: string): RepairStageId {
  if (checkId === 'score' || checkId === 'status') return 'review';
  if (STRUCTURE_CHECKS.has(checkId)) return 'structure';
  if (MEDIA_CHECKS.has(checkId)) return 'media';
  return 'content';
}

function priorityOf(reason: FormatGateReason): 1 | 2 | 3 {
  if (reason.status === 'fail') return 1;
  return reason.weight >= 2 ? 2 : 3;
}

function acceptanceOf(audit: FormatAudit, checkId: string, reason: FormatGateReason): string {
  const coverage = `${Math.round(audit.target.mediaCoverage * 100)}%`;
  switch (checkId) {
    case 'body':
      return `正文 ≥ ${audit.target.bodyChars} 字`;
    case 'images':
    case 'media':
    case 'visuals':
      return `图片覆盖 ≥ ${coverage}`;
    case 'backgrounds':
    case 'standings':
      return `背景/立绘覆盖 ≥ ${coverage}`;
    case 'shots':
    case 'scenes':
      return `镜头/场景 ≥ ${audit.target.shots}`;
    case 'choices':
      return '每个选择都有 choice 边与可见后果';
    case 'choice-density':
      return '至少每 4 个场景有 1 个选择';
    case 'variables':
      return '至少 1 个状态变量被选择改变';
    case 'endings':
      return '至少 1 个可到达的终止场景';
    case 'conditions':
      return '至少 1 条条件分支';
    case 'dialogue':
      return '引号对白占比 ≥ 18%';
    case 'subtitle-rate':
      return '字幕 ≤ 10 字/秒';
    case 'density':
      return '每场景 ≥ 60 字可交互内容';
    case 'placeholder':
      return '占位文本为 0 处';
    case 'rhythm':
      return '平均句长 ≤ 50 字，长句占比 ≤ 30%';
    case 'repetition':
      return '完全重复句占比 ≤ 8%';
    default:
      return reason.detail;
  }
}

export function buildFormatRepairPlan(audit: FormatAudit, item: FormatGateItem): FormatRepairPlan {
  const tasks: FormatRepairTask[] = item.reasons
    .filter((reason) => reason.checkId !== 'score' && reason.checkId !== 'status')
    .map((reason) => {
      const stage = stageOf(reason.checkId);
      return {
        id: `${audit.format}:${reason.checkId}`,
        checkId: reason.checkId,
        title: reason.label,
        stage,
        priority: priorityOf(reason),
        action: reason.repair,
        acceptance: acceptanceOf(audit, reason.checkId, reason),
        parallel: stage === 'content' || stage === 'media',
      };
    });

  if (!item.passed || tasks.length > 0) {
    tasks.push({
      id: `${audit.format}:review`,
      checkId: 'review',
      title: '复跑门禁',
      stage: 'review',
      priority: item.passed ? 2 : 1,
      action: '补齐后重新审校该形态；只有分数与状态同时达到门槛才导出正式版。',
      acceptance: `≥ ${item.minScore} 分 · ${item.allowedStatuses.join(' / ')}`,
      parallel: false,
    });
  }

  const stages = STAGES.map((stage) => ({
    ...stage,
    tasks: tasks.filter((task) => task.stage === stage.id),
  })).filter((stage) => stage.tasks.length > 0);

  const summary = stages.length === 0
    ? '当前形态已通过门禁，无需补齐。'
    : stages
        .map((stage) => `${stage.label}${stage.mode === 'parallel' ? ' ∥' : ''}`)
        .join(' → ');

  const criticalPath = tasks
    .filter((task) => task.priority === 1)
    .map((task) => task.id);
  for (const task of tasks) {
    if (task.checkId === 'review' && !criticalPath.includes(task.id)) criticalPath.push(task.id);
  }

  return {
    format: audit.format,
    formatName: audit.name,
    score: item.score,
    minScore: item.minScore,
    allowedStatuses: item.allowedStatuses,
    passed: item.passed,
    summary,
    target: {
      bodyChars: audit.target.bodyChars,
      mediaCoverage: audit.target.mediaCoverage,
      shots: audit.target.shots,
    },
    stages,
    tasks,
    criticalPath,
  };
}
