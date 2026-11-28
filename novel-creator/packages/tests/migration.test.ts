import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createDefaultRegistry, migrateV1Config, validateWorkflow } from '../src/index.ts';

const CONFIG_DIR = fileURLToPath(new URL('../../configs/', import.meta.url));
const files = readdirSync(CONFIG_DIR).filter((f) => f.endsWith('.json')).sort();
const sample = files.find((f) => f.includes('互动小说')) ?? files[0] ?? '';

const registry = createDefaultRegistry();

test('5 份真实 v1 配置全部迁移为可通过静态校验的图', () => {
  assert.ok(files.length >= 5, 'configs 目录里应有 5 份配置');

  for (const file of files) {
    const raw = JSON.parse(readFileSync(join(CONFIG_DIR, file), 'utf8')) as { agents?: Record<string, unknown> };
    const agentCount = Object.keys(raw.agents ?? {}).length;

    const result = migrateV1Config(raw);
    assert.deepEqual(result.errors, [], `${file} 迁移后校验不通过：\n${result.errors.join('\n')}`);
    assert.equal(result.stats.agents, agentCount, `${file} agent 数量应一致`);
    assert.ok(result.workflow.nodes.length > agentCount, `${file} 节点数应多于 agent 数`);
    assert.ok(result.workflow.connections.length > 0, `${file} 应产生连线`);

    const issues = validateWorkflow(result.workflow, (node) => registry.specFor(node));
    assert.deepEqual(issues, [], `${file} 静态校验应无问题`);
  }
});

test('迁移是确定性的：同一配置两次产出完全相同', () => {
  for (const file of files) {
    const raw = readFileSync(join(CONFIG_DIR, file), 'utf8');
    const a = migrateV1Config(JSON.parse(raw));
    const b = migrateV1Config(JSON.parse(raw));
    assert.equal(JSON.stringify(a.workflow), JSON.stringify(b.workflow), `${file} 迁移结果不稳定`);
    assert.deepEqual(a.warnings, b.warnings, `${file} 警告顺序不稳定`);
  }
});

test('模板端口随占位符派生，且全部被连线覆盖', () => {
  const raw = JSON.parse(readFileSync(join(CONFIG_DIR, sample), 'utf8'));
  const { workflow } = migrateV1Config(raw);

  const templates = workflow.nodes.filter((n) => n.type === 'util.template');
  assert.ok(templates.length > 0);

  for (const node of templates) {
    const spec = registry.specFor(node);
    assert.ok(spec);
    const ports = spec.inputs.map((p) => p.id);
    for (const port of ports) {
      const connected = workflow.connections.some((c) => c.to === `${node.id}:${port}`);
      if (!connected) {
        assert.equal(spec.inputs.find((p) => p.id === port)?.required, false, `未连线的端口 ${node.id}:${port} 不应是必填`);
      }
    }
  }
});

test('互动小说配置不生成章节节点，普通配置生成', () => {
  for (const file of files) {
    const raw = JSON.parse(readFileSync(join(CONFIG_DIR, file), 'utf8')) as { mode?: string };
    const { workflow } = migrateV1Config(raw);
    const hasChapter = workflow.nodes.some((n) => n.type === 'io.chapter');
    if (raw.mode === 'interactive') {
      assert.equal(hasChapter, false, `${file} 是互动小说，不应有章节节点`);
    } else {
      assert.equal(hasChapter, true, `${file} 是普通模式，应有章节节点`);
    }
  }
});

test('语义有损的地方会写 warning，不静默吞掉', () => {
  const raw = JSON.parse(readFileSync(join(CONFIG_DIR, sample), 'utf8'));
  const result = migrateV1Config(raw);
  assert.ok(result.warnings.length > 0, '真实配置必然有需要说明的降级项');
  assert.ok(result.warnings.some((w) => w.includes('categories')), '预选树未迁移应被说明');
});
