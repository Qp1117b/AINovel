import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildCharacterCompatibilityReport,
  compileCharacterNote,
  compileCharacterTarget,
  defaultCharacterProfile,
  importCharacterCard,
  normalizeCharacterProfile,
} from '../src/core/index.ts';
import { Engine } from '../src/core/engine.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import type { Workflow } from '../src/core/types.ts';

const note = `---
id: character.su_wanwan
name: 苏婉婉
aliases: 婉婉, 苏小姐
kind: character
status: active
tags: 女主, 灵魂体
targets: sillytavern.v3, workflow.agent
---

# 苏婉婉

## 身份
姓名：苏婉婉
年龄：19
性别：女
身份：墓碑试炼守墓人
概述：半透明的灵魂体，守着午夜墓园最后一排墓碑。
别名：婉婉

## 性格
性格：温柔但不软弱，执拗到近乎固执
- 对人保持礼貌的距离
- 认定的事不会放手
价值观：承诺比生命重
恐惧：再次被遗忘
禁忌：替别人做生死决定

## 语言
语气：轻软，句子短，尾音常常收住
口癖：……嗯
语域：旧时代书卷气，不用网络词
\`\`\`text
“你终于来了。……嗯，墓碑一直在等。”
\`\`\`

## 叙事
场景：午夜墓园，雾从石阶下漫上来
开场白：你踩着湿漉漉的石阶上来，看见她站在最后一排墓碑前。
\`\`\`text
她把手指从碑面上收回来，像收回一句没说完的话。
\`\`\`

## 知识
- 墓碑试炼只在午夜开启
- 她记得每一个被埋在这里的名字
边界：不知道深渊之主的真名
世界书：执念岛·墓园

## 关系
- 林风：唯一能看见她的人
- 深渊之主：必须守住的对象

## 能力
- 引路：在墓园迷雾中给出正确方向
- 读碑：触碰墓碑即可读取死者残念

## 形象
外形：152cm，黑长发，半透明，旧式白裙
画面提示：写实二次元厚涂，全身立绘，透明底，冷色月光，无文字
音色：mini-max:su-wanwan
https://example.com/assets/su-wanwan.png

## 约束
\`\`\`text
你是苏婉婉。保持克制、温柔、略带书卷气的语气。不要替用户做决定。
\`\`\`
禁语：作为 AI，我无法

## 自定义扩展
\`\`\`json
{"novel_creator":{"role":"heroine","branch":"memorial"}}
\`\`\`

## 附录
这里是一些还没有归类的灵感，编译后应保留在 extensions.note.*。
`;

test('character note：自由章节被映射到稳定槽位，未知章节不丢', () => {
  const result = compileCharacterNote(note, { now: 1700000000000 });
  const profile = result.profile;
  assert.equal(profile.id, 'character.su_wanwan');
  assert.equal(profile.identity.name, '苏婉婉');
  assert.equal(profile.identity.age, '19');
  assert.equal(profile.persona.traits.length, 2);
  assert.equal(profile.persona.speech.tone, '轻软，句子短，尾音常常收住');
  assert.equal(profile.narrative.scenario, '午夜墓园，雾从石阶下漫上来');
  assert.equal(profile.narrative.greetings.length, 1);
  assert.equal(profile.knowledge.facts.length, 2);
  assert.equal(profile.relations[0]?.targetId, '林风');
  assert.equal(profile.capabilities[0]?.name, '引路');
  assert.equal(profile.production.voice.voiceId, 'mini-max:su-wanwan');
  assert.equal(profile.production.assets[0]?.url, 'https://example.com/assets/su-wanwan.png');
  assert.equal(profile.policy.language, 'zh-CN');
  assert.ok(profile.policy.systemPrompt.includes('你是苏婉婉'));
  assert.deepEqual((profile.extensions['novel_creator'] as Record<string, unknown>)['role'], 'heroine');
  assert.equal(typeof profile.extensions['note.user.附录'], 'string');
  assert.ok(result.report.unmappedSections.includes('附录'));
  assert.equal(result.report.missingSlots.length, 0);
});

test('character contracts：V2 / V3 / Agent 契约从同一 Profile 投影', () => {
  const profile = compileCharacterNote(note, { now: 1700000000000 }).profile;
  const v2 = compileCharacterTarget(profile, 'sillytavern.v2', { now: 1700000000000 }).artifact as {
    spec: string;
    data: Record<string, unknown>;
  };
  const v3 = compileCharacterTarget(profile, 'sillytavern.v3', { now: 1700000000000 }).artifact as {
    spec: string;
    spec_version: string;
    data: Record<string, unknown>;
  };
  const agent = compileCharacterTarget(profile, 'workflow.agent', { now: 1700000000000 }).artifact as {
    name: string;
    skills: Array<Record<string, unknown>>;
    extensions: Record<string, unknown>;
  };
  assert.equal(v2.spec, 'chara_card_v2');
  assert.equal(v2.data['name'], '苏婉婉');
  assert.ok(String(v2.data['description']).includes('半透明'));
  assert.equal(v3.spec, 'chara_card_v3');
  assert.equal(v3.spec_version, '3.0');
  assert.equal((v3.data['assets'] as Array<Record<string, unknown>>).length, 1);
  assert.equal(agent.name, '苏婉婉');
  assert.equal(agent.skills.length, 2);
  assert.equal(agent.skills[0]?.['name'], '引路');
  assert.ok(agent.extensions['novel_creator']);
});

test('角色功能与接口：纪要声明 JSON Schema 后进入 AgentManifest 与卡片扩展', () => {
  const fnNote = `# 守墓人

## 身份
姓名：苏婉婉

## 功能
\`\`\`json
[
  {
    "id": "recall_grave",
    "name": "读取墓碑",
    "description": "读取某块墓碑的死者残念",
    "inputSchema": {
      "type": "object",
      "properties": { "graveId": { "type": "string" } },
      "required": ["graveId"]
    },
    "outputSchema": {
      "type": "object",
      "properties": { "memory": { "type": "string" } }
    },
    "permissions": ["read:grave"],
    "sideEffect": "read"
  }
]
\`\`\`

## 接口
\`\`\`json
[
  {
    "id": "workflow",
    "name": "工作流工具",
    "protocol": "openai.tools",
    "endpoint": "character://su-wanwan/tools",
    "functionIds": ["recall_grave"],
    "description": "作为工具节点接入工作流"
  }
]
\`\`\`
`;
  const compiled = compileCharacterNote(fnNote, { now: 1764000000000 });
  assert.equal(compiled.profile.schema, 'novel-creator/character-profile@2');
  assert.equal(compiled.profile.functions[0]?.id, 'recall_grave');
  assert.equal(compiled.profile.functions[0]?.sideEffect, 'read');
  assert.deepEqual(compiled.profile.functions[0]?.inputSchema['required'], ['graveId']);
  assert.deepEqual(compiled.profile.interfaces[0]?.functionIds, ['recall_grave']);

  const agent = compileCharacterTarget(compiled.profile, 'workflow.agent');
  const manifest = agent.artifact as Record<string, unknown>;
  assert.equal(manifest['schema'], 'novel-creator/agent-manifest@2');
  assert.equal((manifest['functions'] as Array<Record<string, unknown>>)[0]?.['id'], 'recall_grave');
  assert.equal((manifest['interfaces'] as Array<Record<string, unknown>>)[0]?.['protocol'], 'openai.tools');

  const v3 = compileCharacterTarget(compiled.profile, 'sillytavern.v3');
  const card = v3.artifact as Record<string, unknown>;
  const data = card['data'] as Record<string, unknown>;
  const extensions = data['extensions'] as Record<string, unknown>;
  const nc = extensions['novel_creator'] as Record<string, unknown>;
  assert.equal((nc['functions'] as unknown[]).length, 1);
});

test('character contracts：接口引用不存在的功能时只阻断 AgentManifest', () => {
  const profile = defaultCharacterProfile({ id: 'character.dangling', displayName: '悬空接口' });
  profile.identity.name = '悬空接口';
  profile.functions.push({
    id: 'known',
    name: '已知功能',
    description: '存在',
    inputSchema: { type: 'object', properties: {} },
    outputSchema: { type: 'object', properties: {} },
    permissions: [],
    sideEffect: 'none',
    tags: [],
  });
  profile.interfaces.push({
    id: 'tools',
    name: '工具接口',
    protocol: 'openai.tools',
    endpoint: 'character://dangling/tools',
    functionIds: ['known', 'ghost'],
    description: '其中一个引用不存在',
  });

  const report = buildCharacterCompatibilityReport(profile);
  const agent = report.targets.find((target) => target.targetId === 'workflow.agent');
  const v2 = report.targets.find((target) => target.targetId === 'sillytavern.v2');

  assert.equal(v2?.ready, true, '文本卡不应被 agent 工具表拖死');
  assert.equal(agent?.ready, false);
  assert.ok(agent?.missingRequired.includes('functions.interfaces'));
  assert.ok(agent?.warnings.some((warning) => warning.includes('ghost')));
  assert.equal(report.overall, 'partial');
});

test('character contracts：可接入性报告区分主契约与投影', () => {
  const profile = compileCharacterNote(note).profile;
  const report = buildCharacterCompatibilityReport(profile, { now: 1700000000000 });
  assert.equal(report.overall, 'ready');
  assert.equal(report.targets.filter((target) => target.ready).length, 6);
  assert.equal(report.targets.find((target) => target.targetId === 'workflow.agent')?.score, 100);
});

test('character contracts：缺关键槽时阻断，而不是把空卡交给工作流', () => {
  const profile = defaultCharacterProfile({ id: 'character.empty', displayName: '空角色' });
  profile.identity.name = '';
  const report = buildCharacterCompatibilityReport(profile);
  assert.equal(report.overall, 'blocked');
  assert.ok(report.targets[0]?.missingRequired.includes('identity.name'));
  assert.equal(report.targets[0]?.compiled, undefined);
  assert.throws(() => compileCharacterTarget(profile, 'sillytavern.v2'), /blocked/);
});

test('character note：没有姓名时不被“未命名角色”洗成可接入', () => {
  const result = compileCharacterNote('## 性格\n- 沉默\n');
  assert.equal(result.profile.identity.name, '');
  assert.equal(buildCharacterCompatibilityReport(result.profile).overall, 'blocked');
  assert.ok(result.report.warnings.some((warning) => warning.includes('identity.name')));
});

test('character card import：V3 的扩展与未知字段保留，可再导出', () => {
  const card = {
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      name: '测试角色',
      description: '描述',
      personality: '冷静, 克制',
      scenario: '测试场景',
      first_mes: '你好',
      alternate_greetings: ['再见'],
      mes_example: '示例',
      system_prompt: '系统提示',
      post_history_instructions: '',
      creator_notes: '作者注',
      creator: 'nova',
      character_version: '1.2',
      tags: ['测试'],
      extensions: { custom: { keep: true } },
      group_only_greetings: ['群聊问候'],
      assets: [{ type: 'icon', uri: 'embeded://assets/icon.png', name: 'icon', ext: 'png' }],
      creation_date: 1700000000,
    },
  };
  const imported = importCharacterCard(card);
  assert.equal(imported.detectedSpec, 'chara_card_v3');
  assert.equal(imported.profile.identity.name, '测试角色');
  assert.equal(imported.profile.persona.traits.length, 2);
  assert.deepEqual(imported.profile.persona.traits, ['冷静', '克制']);
  assert.equal(imported.profile.narrative.greetings[1], '再见');
  assert.equal(imported.profile.production.assets[0]?.url, 'embeded://assets/icon.png');
  assert.deepEqual((imported.profile.extensions['custom'] as Record<string, unknown>)['keep'], true);
  assert.equal(imported.profile.extensions['group_only_greetings'], undefined);
  assert.deepEqual((imported.profile.extensions['imported'] as Record<string, unknown>)['group_only_greetings'], ['群聊问候']);
  assert.equal(imported.profile.extensions['creator'], 'nova');
});

test('character profile normalize：别名与旧顶层字段进入 extensions.legacy', () => {
  const profile = normalizeCharacterProfile({
    displayName: '林风',
    description: '旧卡描述',
    first_mes: '旧卡开场',
    customField: '保留',
    persona: { traits: ['沉默'] },
  });
  assert.equal(profile.identity.name, '林风');
  assert.equal(profile.persona.traits[0], '沉默');
  assert.equal((profile.extensions['legacy'] as Record<string, unknown>)['customField'], '保留');
});

test('workflow node：util.character_compile 把纪要接入图，并输出契约端口', async () => {
  const workflow: Workflow = {
    id: 'character-compile',
    name: 'character-compile',
    version: '2.0',
    nodes: [
      { id: 'note', type: 'util.constant', params: { value: note } },
      { id: 'character', type: 'util.character_compile', params: { now: 1700000000000 } },
    ],
    connections: [{ from: 'note:text', to: 'character:note' }],
  };
  const registry = createDefaultRegistry();
  assert.ok(registry.spec('util.character_compile')?.providesSlots?.includes('identity.name'));
  const engine = new Engine({ registry, host: new MockHost() });
  const summary = await engine.run(workflow);
  assert.equal(summary.status, 'completed');
  const outputs = summary.outputs['character'] as Record<string, unknown>;
  const profile = outputs['profile'] as { id: string; identity: { name: string } };
  const report = outputs['report'] as { overall: string };
  const card = outputs['card_v3'] as { spec: string };
  assert.equal(profile.id, 'character.su_wanwan');
  assert.equal(profile.identity.name, '苏婉婉');
  assert.equal(report.overall, 'ready');
  assert.equal(card.spec, 'chara_card_v3');
});
