import { test } from 'node:test';
import assert from 'node:assert/strict';

import { assembleContext } from '../src/core/context-budget.ts';
import { Bm25Index, snippetAround, tokenize } from '../src/core/bm25.ts';
import { EntityArchive } from '../src/core/entities.ts';
import { estimateTokens, truncateToTokens } from '../src/core/tokens.ts';

test('预算装配：必保段截断、非必保段丢弃、每一段都有账可查', () => {
  const sections = [
    { id: 'instruction', priority: 0, required: true, content: 'A'.repeat(1600) },
    { id: 'pinned', priority: 10, required: true, content: 'B'.repeat(800) },
    { id: 'memory', priority: 20, content: 'C'.repeat(400) },
  ];

  const { text, report } = assembleContext(sections, 500);

  assert.equal(report.budget, 500);
  assert.equal(report.used, estimateTokens(text));
  assert.ok(report.used <= 500);
  assert.equal(report.sections.find((s) => s.id === 'instruction')?.truncated, false);
  assert.equal(report.sections.find((s) => s.id === 'pinned')?.truncated, true);
  assert.deepEqual(report.dropped, ['memory']);
  assert.deepEqual(report.truncated, ['pinned']);
});

test('预算装配：预算为 0 时什么都不塞，但不丢段落记录', () => {
  const { text, report } = assembleContext(
    [{ id: 'instruction', priority: 0, required: true, content: '必须保留' }],
    0,
  );
  assert.equal(text, '');
  assert.equal(report.used, 0);
  assert.equal(report.sections[0]?.included, false);
});

test('token 估算与截断：中文按 1.5 字/token，截断后不超预算', () => {
  assert.equal(estimateTokens(''), 0);
  const text = '墓碑试炼'.repeat(100);
  const tokens = estimateTokens(text);
  const clipped = truncateToTokens(text, 100);
  assert.ok(estimateTokens(clipped) <= 100);
  assert.ok(clipped.length < text.length);
  assert.ok(tokens > 100);
});

test('BM25：中文二元组能按人物/地点找回对应章节', () => {
  const index = new Bm25Index([
    { id: '第1章', text: '林风在子夜走进墓碑试炼，听见地下传来第二次敲击。' },
    { id: '第2章', text: '苏婉婉在雨夜追问林风左臂旧伤的来历。' },
    { id: '第3章', text: '深渊之主在岛心睁眼，潮水倒灌。' },
  ]);

  const hits = index.search('林风 墓碑', 2);
  assert.equal(hits[0]?.id, '第1章');
  assert.ok((hits[0]?.score ?? 0) > 0);

  assert.equal(index.search('苏婉婉')[0]?.id, '第2章');
  assert.equal(index.search('潮水')[0]?.id, '第3章');
  assert.ok(tokenize('林风').length > 0);
});

test('BM25：空查询与空索引返回空，不抛错', () => {
  assert.deepEqual(new Bm25Index().search('林风'), []);
  const index = new Bm25Index([{ id: 'a', text: '林风' }]);
  assert.deepEqual(index.search(''), []);
});

test('snippetAround：命中词在片段中，且不返回整章', () => {
  const text = `${'前文'.repeat(200)}墓碑${'后文'.repeat(200)}`;
  const snippet = snippetAround(text, '墓碑', 50);
  assert.ok(snippet.includes('墓碑'));
  assert.ok(snippet.length < text.length);
});

test('EntityArchive：事实增量合并、去重、可渲染、可序列化', () => {
  const archive = new EntityArchive();
  archive.upsert({ name: '林风', type: '主角', facts: ['左臂有旧伤'] });
  archive.upsert({ name: '林风', type: '主角', facts: ['左臂有旧伤', '能听见墓碑下的声音'] });
  archive.upsert({ name: '苏婉婉', type: '女主', facts: ['持有半枚铜镜'] });

  const 林风 = archive.get('林风');
  assert.equal(archive.size, 2);
  assert.deepEqual(林风?.facts, ['左臂有旧伤', '能听见墓碑下的声音']);
  assert.match(archive.render(), /林风（主角）/);

  const restored = EntityArchive.fromJSON(archive.toJSON());
  assert.equal(restored.get('苏婉婉')?.facts[0], '持有半枚铜镜');
});

test('EntityArchive：渲染超长时按实体整体丢弃，并注明数量', () => {
  const archive = new EntityArchive();
  for (let i = 0; i < 12; i += 1) {
    archive.upsert({ name: `角色${i}`, type: '配角', facts: [`事实${i}`.repeat(20)] });
  }
  const rendered = archive.render(60);
  assert.match(rendered, /另有 \d+ 个实体因预算未列入/);
  assert.ok(rendered.length < 400);
});

test('预算装配：刚好等于预算时不截断', () => {
  const content = 'A'.repeat(400); // 100 tokens
  const { report } = assembleContext([{ id: 'x', priority: 0, required: true, content }], 100);
  assert.equal(report.used, 100);
  assert.equal(report.sections[0]?.truncated, false);
});
