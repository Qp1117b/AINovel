/**
 * nodes/util/character —— 把角色设计纪要编译成契约
 *
 * 输入端只吃 Markdown 纪要；输出端给出 CharacterProfile、兼容性报告和
 * 三个主契约。下游节点不需要理解纪要的自由章节。
 */

import type { NodeImplementation } from '../../core/registry.ts';
import type { NodeSpec } from '../../core/types.ts';
import { compileCharacterNote } from '../../core/character-note.ts';
import { buildCharacterCompatibilityReport, compileCharacterTarget } from '../../core/character-contracts.ts';

const spec: NodeSpec = {
  type: 'util.character_compile',
  category: 'utility',
  name: '角色纪要编译',
  description: '把自由 Markdown 角色纪要编译为 CharacterProfile 与 SillyTavern / Agent 契约',
  inputs: [{ id: 'note', name: '设计纪要', type: 'string', required: true }],
  outputs: [
    { id: 'profile', name: '角色档案', type: 'object', required: true },
    { id: 'report', name: '可接入性报告', type: 'object', required: true },
    { id: 'card_v2', name: 'V2 角色卡', type: 'object', required: true },
    { id: 'card_v3', name: 'V3 角色卡', type: 'object', required: true },
    { id: 'agent_manifest', name: 'Agent 契约', type: 'object', required: true },
    { id: 'image_prompt', name: '生图提示词', type: 'object', required: true },
  ],
  params: [
    { id: 'id', name: '角色 ID（可选）', type: 'string', default: '' },
    { id: 'now', name: '编译时间戳（可选）', type: 'number', default: 0 },
  ],
  providesSlots: [
    'identity.name',
    'identity.summary',
    'persona.traits',
    'narrative.scenario',
    'narrative.greetings',
    'policy.systemPrompt',
    'production.visualPrompt',
    'production.voice',
  ],
};

const implementation: NodeImplementation = {
  spec,
  async compute(_node, ctx) {
    const note = ctx.input<string>('note');
    const now = ctx.paramOrDefault<number>('now', 0) || Date.now();
    const result = compileCharacterNote(note, {
      id: ctx.paramOrDefault<string>('id', '') || undefined,
      now,
    });
    const report = buildCharacterCompatibilityReport(result.profile, { now });
    ctx.output('profile', result.profile);
    ctx.output('report', report);
    for (const [targetId, port] of [
      ['sillytavern.v2', 'card_v2'],
      ['sillytavern.v3', 'card_v3'],
      ['workflow.agent', 'agent_manifest'],
      ['image.prompt', 'image_prompt'],
    ] as const) {
      const target = report.targets.find((item) => item.targetId === targetId);
      const artifact = target?.ready
        ? compileCharacterTarget(result.profile, targetId, { now }).artifact
        : null;
      ctx.output(port, artifact);
    }
    ctx.log('info', '角色纪要已编译', {
      id: result.profile.id,
      mapped: result.report.mappedSections.length,
      unmapped: result.report.unmappedSections.length,
      overall: report.overall,
    });
  },
};

export default implementation;
