import assert from 'node:assert/strict';
import test from 'node:test';

import {
  WORKFLOW_TEMPLATE_PACK_SCHEMA,
  createWorkflowTemplatePack,
  mergeWorkflowTemplatePack,
  parseWorkflowTemplatePack,
  serializeWorkflowTemplatePack,
} from '../src/core/workflow-pack.ts';
import { createWorkflowTemplate } from '../src/core/workflow-template.ts';
import type { Workflow } from '../src/core/types.ts';

function workflow(id: string, name: string): Workflow {
  return {
    id,
    name,
    version: '2.0',
    nodes: [{ id: 'n1', type: 'story.merge', params: {} }],
    connections: [],
  };
}

const template = (name: string) => createWorkflowTemplate(workflow(`wf-${name}`, name), { name });

test('模板包：创建、序列化与反序列化保持模板数量', () => {
  const pack = createWorkflowTemplatePack([template('主线段'), template('补齐段')], {
    name: '六形态片段',
    description: '跨项目复用',
    now: 100,
  });
  assert.equal(pack.schema, WORKFLOW_TEMPLATE_PACK_SCHEMA);
  assert.equal(pack.templates.length, 2);
  assert.equal(pack.exportedAt, 100);
  const parsed = parseWorkflowTemplatePack(serializeWorkflowTemplatePack(pack));
  assert.deepEqual(
    parsed.templates.map((item) => item.name),
    ['主线段', '补齐段'],
  );
});

test('模板包：拒绝错 schema、空包、超限与重复 id', () => {
  assert.throws(() => parseWorkflowTemplatePack({ schema: 'wrong', templates: [] }), /schema/);
  assert.throws(
    () => parseWorkflowTemplatePack({ schema: WORKFLOW_TEMPLATE_PACK_SCHEMA, exportedAt: 1, templates: [] }),
    /至少/,
  );
  const duplicate = [
    createWorkflowTemplate(workflow('wf-a', '重复'), { name: '重复', id: 'dup' }),
    createWorkflowTemplate(workflow('wf-b', '重复'), { name: '重复', id: 'dup' }),
  ];
  assert.throws(() => createWorkflowTemplatePack(duplicate), /重复/);
  assert.throws(
    () =>
      createWorkflowTemplatePack(
        Array.from({ length: 17 }, (_, index) => template(`T${index}`)),
      ),
    /最多/,
  );
});

test('模板包导入：同 id 自动改名，不覆盖现有模板', () => {
  const existing = template('现有');
  const incoming = createWorkflowTemplate(workflow('wf-import', '现有'), {
    name: '现有',
    id: existing.id,
  });
  const result = mergeWorkflowTemplatePack([existing], [incoming]);
  assert.equal(result.imported, 1);
  assert.equal(result.renamed, 1);
  assert.equal(result.templates.length, 2);
  assert.equal(result.templates[0]!.id, existing.id);
  assert.notEqual(result.templates[1]!.id, incoming.id);
  assert.match(result.templates[1]!.id, /_2$/);
});

test('模板包导入：达到上限后跳过多余模板并保持现有顺序', () => {
  const existing = Array.from({ length: 15 }, (_, index) => template(`E${index}`));
  const incoming = [template('I1'), template('I2')];
  const result = mergeWorkflowTemplatePack(existing, incoming, { limit: 16 });
  assert.equal(result.templates.length, 16);
  assert.equal(result.imported, 1);
  assert.equal(result.skipped, 1);
  assert.deepEqual(
    result.templates.slice(0, 15).map((item) => item.name),
    existing.map((item) => item.name),
  );
});
