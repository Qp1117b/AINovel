import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createWorkflowTemplate,
  instantiateWorkflowTemplate,
  parseWorkflowTemplate,
  serializeWorkflowTemplate,
  WORKFLOW_TEMPLATE_SCHEMA,
} from '../src/core/workflow-template.ts';
import type { Workflow } from '../src/core/types.ts';

function sampleWorkflow(): Workflow {
  return {
    id: 'wf_sample',
    name: '样片链路',
    version: '2.0',
    nodes: [
      { id: 'input', type: 'io.user_input', params: { prompt: '写一段' } },
      { id: 'prompt', type: 'util.template', params: { template: '{{brief}}' } },
      { id: 'gate', type: 'quality.format_gate', params: { formats: 'text' } },
    ],
    connections: [
      { from: 'input:result', to: 'prompt:brief' },
      { from: 'prompt:text', to: 'gate:story' },
    ],
  };
}

test('工作流模板：保存当前画布并推断入口', () => {
  const template = createWorkflowTemplate(sampleWorkflow(), { id: 'tpl_sample', now: 1000 });
  assert.equal(template.schema, WORKFLOW_TEMPLATE_SCHEMA);
  assert.equal(template.name, '样片链路');
  assert.deepEqual(template.entries, ['input']);
  assert.equal(template.nodes.length, 3);
  assert.equal(template.connections.length, 2);
});

test('工作流模板：序列化后可完整解析，并可重复实例化', () => {
  const template = createWorkflowTemplate(sampleWorkflow(), { id: 'tpl_sample', now: 1000 });
  const parsed = parseWorkflowTemplate(serializeWorkflowTemplate(template));
  assert.deepEqual(parsed, template);

  const injected = instantiateWorkflowTemplate(parsed, ['copy_input', 'copy_prompt'], { prefix: 'copy_' });
  assert.equal(injected.nodes.length, 3);
  assert.equal(injected.idMap.input, 'copy_input_1');
  assert.equal(injected.idMap.prompt, 'copy_prompt_2');
  assert.equal(injected.idMap.gate, 'copy_gate');
  assert.deepEqual(injected.connections[0], { from: 'copy_input_1:result', to: 'copy_prompt_2:brief' });
  assert.deepEqual(injected.entries, ['copy_input_1']);
});

test('工作流模板：拒绝重复节点、悬空连线与错误 schema', () => {
  const base = createWorkflowTemplate(sampleWorkflow(), { id: 'tpl_sample', now: 1000 });
  assert.throws(() => parseWorkflowTemplate({ ...base, schema: 'x' }), /schema/);

  const duplicate = {
    ...base,
    nodes: [...base.nodes, { id: 'input', type: 'io.user_input', params: {} }],
  };
  assert.throws(() => parseWorkflowTemplate(duplicate), /重复节点/);

  const dangling = {
    ...base,
    connections: [...base.connections, { from: 'ghost:result', to: 'gate:story' }],
  };
  assert.throws(() => parseWorkflowTemplate(dangling), /不存在的节点/);
});

test('工作流模板：空画布与无入口模板不能保存', () => {
  assert.throws(
    () => createWorkflowTemplate({ ...sampleWorkflow(), nodes: [], connections: [] }, { id: 'tpl_empty' }),
    /画布为空/,
  );
  const base = createWorkflowTemplate(sampleWorkflow(), { id: 'tpl_sample', now: 1000 });
  const cyclic = {
    ...base,
    entries: ['missing'],
    connections: [
      { from: 'input:result', to: 'prompt:brief' },
      { from: 'prompt:text', to: 'gate:story' },
      { from: 'gate:report', to: 'input:brief' },
    ],
  };
  assert.throws(() => parseWorkflowTemplate(cyclic), /缺少入口/);
});
