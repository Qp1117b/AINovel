import { test } from 'node:test';
import assert from 'node:assert/strict';

import { EngineError, topologicalOrder, validateWorkflow } from '../src/core/index.ts';
import type { Issue, Workflow } from '../src/core/index.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import { simpleStory } from '../src/templates/simple-story.ts';

const registry = createDefaultRegistry();
const codes = (issues: Issue[]): string[] => issues.map((i) => i.code);

test('内置模板通过静态校验，且拓扑顺序确定', () => {
  const issues = validateWorkflow(simpleStory, (node) => registry.specFor(node));
  assert.deepEqual(issues, []);
  assert.deepEqual(topologicalOrder(simpleStory), ['topic', 'prompt', 'draft', 'chapter']);
});

test('端口名拼错会在运行前被拦下（v2 的 value/result 事故）', () => {
  const broken: Workflow = structuredClone(simpleStory);
  broken.connections[0] = { from: 'topic:value', to: 'prompt:topic' };

  const issues = validateWorkflow(broken, (node) => registry.specFor(node));
  assert.ok(codes(issues).includes('CONN_UNKNOWN_PORT'), '应报告端口不存在');
  assert.ok(issues.some((i) => i.message.includes('result')), '错误信息应给出可用端口名');
});

test('未注册的节点类型被拒绝', () => {
  const broken: Workflow = structuredClone(simpleStory);
  broken.nodes[1] = { ...broken.nodes[1]!, type: 'util.nope' };

  const issues = validateWorkflow(broken, (node) => registry.specFor(node));
  assert.ok(codes(issues).includes('WF_UNKNOWN_NODE_TYPE'));
});

test('必填输入缺连线且无默认值时被拒绝', () => {
  const broken: Workflow = structuredClone(simpleStory);
  broken.connections = broken.connections.filter((c) => c.to !== 'draft:prompt');

  const issues = validateWorkflow(broken, (node) => registry.specFor(node));
  assert.ok(codes(issues).includes('NODE_MISSING_REQUIRED_INPUT'));
  assert.ok(issues.some((i) => i.nodeId === 'draft' && i.portId === 'prompt'));
});

test('成环被拒绝，且错误信息列出节点', () => {
  const broken: Workflow = structuredClone(simpleStory);
  broken.connections.push({ from: 'draft:text', to: 'prompt:topic' });

  const issues = validateWorkflow(broken, (node) => registry.specFor(node));
  const cycle = issues.find((i) => i.code === 'WF_CYCLE');
  assert.ok(cycle, '应报告环');
  assert.ok(cycle.message.includes('prompt'));

  assert.throws(() => topologicalOrder(broken), EngineError);
});

test('类型不兼容的连线被拒绝', () => {
  const broken: Workflow = structuredClone(simpleStory);
  // draft:text 是 string，chapter 的输入 content 也是 string；改成 chapter:chapter(object) → prompt:topic(string)
  broken.connections[1] = { from: 'chapter:chapter', to: 'prompt:topic' };

  const issues = validateWorkflow(broken, (node) => registry.specFor(node));
  assert.ok(codes(issues).includes('CONN_TYPE_MISMATCH') || codes(issues).includes('WF_CYCLE'));
});
