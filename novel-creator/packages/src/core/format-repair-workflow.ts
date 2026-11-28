/**
 * core/format-repair-workflow —— 把补齐计划落成可插入画布的子工作流
 *
 * 结构：用户补充 → 提示词 → 文本生成 → 文本转故事图 → 六形态门禁。
 * 有素材缺口时，图像/音频生成与文本生成并行，最后都汇入文本转故事图。
 * 这是“补齐样片”链路：先验证补齐方向，再把结果人工并回原章。
 */

import type { FormatProfiles } from './format-settings.ts';
import type { FormatRepairPlan } from './format-repair.ts';
import type { Connection, NodeInstance } from './types.ts';

export interface RepairWorkflowOptions {
  chapterTitle?: string;
  /** 节点 id 前缀，避免同一画布多次插入冲突 */
  idPrefix?: string;
  /** 章级形态参数；传入时会写入 JSON 常量并接到门禁 */
  profiles?: FormatProfiles;
}

export interface RepairWorkflowFragment {
  id: string;
  name: string;
  format: string;
  entry: string;
  exit: string;
  nodes: NodeInstance[];
  connections: Connection[];
}

const IMAGE_CHECKS = new Set(['images', 'media', 'visuals', 'backgrounds', 'standings', 'shots', 'captions']);
const AUDIO_CHECKS = new Set(['bgm', 'voice', 'audio']);

function taskLines(plan: FormatRepairPlan): string {
  if (plan.tasks.length === 0) return '- 当前已通过门禁，可只做复检。';
  return plan.tasks
    .map((task) => `- [P${task.priority}] ${task.title}：${task.action}（验收：${task.acceptance}）`)
    .join('\n');
}

function promptTemplate(plan: FormatRepairPlan): string {
  return [
    `你是${plan.formatName}的补齐编辑。当前 ${plan.score} 分，门槛 ≥${plan.minScore}。`,
    `补齐路径：${plan.summary}`,
    '',
    '必须处理：',
    taskLines(plan),
    '',
    '用户补充：{{brief}}',
    '',
    '请直接输出补齐稿，不要解释过程。每个场景用“## 场景标题”开头；',
    `至少 ${Math.max(1, plan.target.shots)} 个场景，正文总量尽量达到 ${plan.target.bodyChars} 字。`,
    '不要写 TODO、待补、空场景提示；不要把同一句话重复凑字数。',
  ].join('\n');
}

function imagePromptTemplate(plan: FormatRepairPlan): string {
  return [
    `为「${plan.formatName}」补齐稿生成一张关键场景插画，16:9，电影感构图。`,
    `补齐目标：${plan.summary}`,
    `用户补充：{{brief}}`,
    '画面要能看出人物关系、时间与地点；不要文字、不要 UI、不要水印。',
  ].join('\n');
}

function audioPromptTemplate(plan: FormatRepairPlan): string {
  return [
    `为「${plan.formatName}」补齐稿生成一段氛围音频或旁白。`,
    `补齐目标：${plan.summary}`,
    `用户补充：{{brief}}`,
    '优先短句、留白和空间感，不要念制作说明。',
  ].join('\n');
}

export function buildRepairWorkflowFragment(
  plan: FormatRepairPlan,
  options: RepairWorkflowOptions = {},
): RepairWorkflowFragment {
  const prefix = options.idPrefix ?? `repair_${plan.format}`;
  const id = (suffix: string): string => `${prefix}_${suffix}`;
  const image = plan.tasks.some((task) => IMAGE_CHECKS.has(task.checkId));
  const audio = plan.tasks.some((task) => AUDIO_CHECKS.has(task.checkId));
  const withProfiles = options.profiles !== undefined;

  const nodes: NodeInstance[] = [
    {
      id: id('input'),
      type: 'io.user_input',
      params: {
        prompt: `请补充「${plan.formatName}」这次补齐的重点、人物动作或场景方向；留空则按计划执行。`,
        mode: 'text',
      },
    },
    {
      id: id('prompt'),
      type: 'util.template',
      params: { template: promptTemplate(plan) },
    },
    {
      id: id('text'),
      type: 'llm.generate',
      params: { modelRole: 'draft', temperature: 0.6, maxTokens: 6000 },
    },
    {
      id: id('story'),
      type: 'story.from_text',
      params: { title: `${options.chapterTitle ?? plan.formatName} · 补齐稿` },
    },
  ];

  const connections: Connection[] = [
    { from: `${id('input')}:result`, to: `${id('prompt')}:brief` },
    { from: `${id('prompt')}:text`, to: `${id('text')}:prompt` },
    { from: `${id('text')}:text`, to: `${id('story')}:text` },
  ];

  if (image) {
    nodes.push(
      {
        id: id('image_prompt'),
        type: 'util.template',
        params: { template: imagePromptTemplate(plan) },
      },
      {
        id: id('image'),
        type: 'media.image_generate',
        params: { size: '1024x1024', negativePrompt: '文字, 水印, UI, 低清晰度' },
      },
    );
    connections.push(
      { from: `${id('input')}:result`, to: `${id('image_prompt')}:brief` },
      { from: `${id('image_prompt')}:text`, to: `${id('image')}:prompt` },
      { from: `${id('image')}:image`, to: `${id('story')}:image` },
    );
  }

  if (audio) {
    nodes.push(
      {
        id: id('audio_prompt'),
        type: 'util.template',
        params: { template: audioPromptTemplate(plan) },
      },
      {
        id: id('audio'),
        type: 'media.audio_generate',
        params: { format: 'mp3', speed: 1 },
      },
    );
    connections.push(
      { from: `${id('input')}:result`, to: `${id('audio_prompt')}:brief` },
      { from: `${id('audio_prompt')}:text`, to: `${id('audio')}:text` },
      { from: `${id('audio')}:audio`, to: `${id('story')}:audio` },
    );
  }

  if (withProfiles) {
    nodes.push({
      id: id('profiles'),
      type: 'util.constant_json',
      params: { value: options.profiles },
    });
  }

  nodes.push({
    id: id('gate'),
    type: 'quality.format_gate',
    params: {
      formats: plan.format,
      policySource: withProfiles ? 'profile' : 'params',
      ...(withProfiles
        ? {}
        : {
            minScore: plan.minScore,
            allowedStatuses: plan.allowedStatuses.join(','),
          }),
      mode: 'report',
    },
  });
  connections.push({ from: `${id('story')}:story`, to: `${id('gate')}:story` });
  if (withProfiles) connections.push({ from: `${id('profiles')}:value`, to: `${id('gate')}:profiles` });

  return {
    id: prefix,
    name: `${plan.formatName}补齐工作流`,
    format: plan.format,
    entry: id('input'),
    exit: id('gate'),
    nodes,
    connections,
  };
}
