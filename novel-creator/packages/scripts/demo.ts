/**
 * demo —— 不需要酒馆、不需要 API Key，直接在终端跑通一整章
 * 用法：npm run demo
 */

import { Engine, MockHost, createDefaultRegistry, simpleStory } from '../src/index.ts';

const host = new MockHost({
  latencyMs: 40,
  streaming: true,
  chunkSize: 10,
  inputAnswers: { '这一章想写什么？': '林风在执念岛的墓碑前听见了第二个自己的声音' },
});

const engine = new Engine({
  registry: createDefaultRegistry(),
  host,
  prices: [{ provider: 'mock', model: '*', inputPerMTok: 1, outputPerMTok: 2 }],
  budget: { limit: 0.5, warnRatio: 0.8 },
  onEvent: (e) => {
    switch (e.type) {
      case 'node.start':
        console.log(`  ▶ ${e.nodeId} (${e.nodeType}) 第 ${e.attempt} 次尝试`);
        break;
      case 'node.complete':
        console.log(`  ✓ ${e.nodeId} ${e.ms}ms${e.cost === null ? '' : ` ¥${e.cost}`}`);
        break;
      case 'node.reuse':
        console.log(`  ↺ ${e.nodeId} 复用检查点`);
        break;
      case 'node.error':
        console.log(`  ✗ ${e.nodeId} ${e.error.kind}: ${e.error.message}`);
        break;
      default:
        break;
    }
  },
});

const summary = await engine.run(simpleStory, { runId: 'demo-run', maxConcurrency: 2 });

console.log('\n=== 运行结果 ===');
console.log(`状态: ${summary.status}  耗时: ${summary.durationMs}ms`);
console.log(`节点: ${summary.records.map((r) => `${r.nodeId}(${r.status})`).join(' → ')}`);
console.log(`用量: ${summary.usage.inputTokens} 入 / ${summary.usage.outputTokens} 出`);
console.log(`成本: ${summary.usage.cost === null ? '含未定价模型' : `¥${summary.usage.cost}`}`);
console.log('\n=== 章节 ===');
console.log(host.chapters[0]?.content ?? '(无)');
