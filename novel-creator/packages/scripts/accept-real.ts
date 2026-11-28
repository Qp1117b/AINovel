/**
 * 真实模型冒烟：用 OpenAI 兼容端点跑一章长篇主链。
 * 默认 Pollinations 免费端点（Classic API，无 key，约 45 秒 1 次回复）。
 * 默认只跑主链 1 次调用；NC_FULL=1 才追加实体抽取与一致性审校（约 3 次调用）。
 *
 *   npm run accept:real
 *   $env:NC_BASE_URL='https://api.deepseek.com/v1'; $env:NC_MODEL='deepseek-chat'; $env:NC_API_KEY='sk-...'; npm run accept:real
 */

import { Engine, type PriceRule } from '../src/core/index.ts';
import { OpenAICompatHost } from '../src/host/openai.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import { LongFormService } from '../src/app/long-form-service.ts';
import { MemoryRepo } from '../src/storage/repo.ts';
import { longStory } from '../src/templates/long-story.ts';

const baseUrl = process.env['NC_BASE_URL'] ?? 'https://text.pollinations.ai';
const chatPath = process.env['NC_CHAT_PATH'] ?? '/openai';
const model = process.env['NC_MODEL'] ?? 'openai';
const apiKey = process.env['NC_API_KEY'] ?? '';
const provider = process.env['NC_PROVIDER'] ?? (baseUrl.includes('pollinations') ? 'pollinations' : 'openai-compatible');
const full = process.env['NC_FULL'] === '1';
const budget = Number(process.env['NC_BUDGET'] ?? '900');

const prices: PriceRule[] = [
  { provider, model: '*', inputPerMTok: 0, outputPerMTok: 0 },
];

const host = new OpenAICompatHost({
  baseUrl,
  chatPath,
  model,
  provider,
  ...(apiKey ? { apiKey } : {}),
  timeoutMs: 120_000,
  maxTokens: 700,
  temperature: 0.8,
});
const engine = new Engine({
  registry: createDefaultRegistry(),
  host,
  prices,
  budget: { limit: 5, warnRatio: 0.8 },
});
const repo = new MemoryRepo();
const service = new LongFormService(repo, engine, {
  workflow: longStory,
  projectId: 'accept-real',
  projectTitle: '真实模型验收',
  worldbook: '墓碑试炼：每夜子时墓碑会移动；敲击若被回应，试炼开始。',
  budgetTokens: budget,
  extractEntities: full,
  checkConsistency: full,
});

console.log(`▶ ${provider} / ${model} @ ${baseUrl}${chatPath}`);
const started = Date.now();
const result = await service.nextChapter({
  instruction: '苏婉婉在墓碑前追问林风左臂旧伤的来历。',
});

const usage = result.summary.records.find((rec) => rec.usage)?.usage;
const chapter = result.chapter;
console.log(`状态: ${result.summary.status} · ${Date.now() - started}ms`);
console.log(`上下文: ${result.contextReport?.used ?? '—'}/${result.contextReport?.budget ?? budget} tokens`);
console.log(`用量: ${usage?.inputTokens ?? 0} 入 / ${usage?.outputTokens ?? 0} 出 · 模型 ${usage?.model ?? '—'}`);
console.log(`成本: ${result.totalCost === null ? '未定价' : `¥${result.totalCost.toFixed(6)}`}`);
if (result.summary.error) console.log(`错误: ${result.summary.error.kind}: ${result.summary.error.message}`);
if (chapter) {
  console.log(`章节: ${chapter.title} · ${chapter.content.length} 字`);
  console.log(`正文: ${chapter.content.slice(0, 160).replace(/\s+/g, ' ')}…`);
}
if (full) {
  console.log(`实体: +${result.entitiesAdded} · 档案 ${result.archiveSize}`);
  console.log(`一致性: ${result.consistencyIssues} 条${result.blocking ? '（阻断）' : ''}`);
}

if (result.summary.status !== 'completed' || !chapter || chapter.content.trim() === '') {
  console.error('FAIL：真实模型未产出可用章节');
  process.exitCode = 1;
} else {
  console.log('PASS：真实模型跑通一章主链');
}
