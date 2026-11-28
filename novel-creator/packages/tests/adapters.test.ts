import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Engine, type PriceRule } from '../src/core/index.ts';
import { ElectronHost } from '../src/host/electron.ts';
import { SillyTavernHost, type TavernTextRunOptions } from '../src/host/sillytavern.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import { simpleStory } from '../src/templates/simple-story.ts';

const PRICES: PriceRule[] = [{ provider: '*', model: '*', inputPerMTok: 1, outputPerMTok: 2 }];

test('酒馆适配器：真值链路跑通，无 usage 时按字符估算 token', async () => {
  const chapters: string[] = [];
  let lastRun: TavernTextRunOptions | null = null;

  const host = new SillyTavernHost({
    provider: 'sillytavern',
    streaming: true,
    async runText(options) {
      lastRun = options;
      options.onToken?.('酒馆');
      options.onToken?.('正文');
      return { text: `【酒馆生成】${options.prompt.slice(0, 30)}` };
    },
    async requestInput() {
      return '林风在墓碑前听见第二个自己的声音';
    },
    async saveChapter(chapter) {
      chapters.push(chapter.content);
    },
  });

  const engine = new Engine({ registry: createDefaultRegistry(), host, prices: PRICES });
  const summary = await engine.run(simpleStory, { runId: 'st' });

  assert.equal(summary.status, 'completed');
  assert.equal(chapters.length, 1);
  assert.match(chapters[0] ?? '', /酒馆生成/);
  assert.ok(summary.usage.inputTokens > 0);
  assert.equal(summary.usage.unknownModels.length, 0, '通配价格应能覆盖酒馆模型');
  assert.ok(lastRun, 'runText 应被调用');
  assert.ok((lastRun as TavernTextRunOptions).system === undefined || typeof (lastRun as TavernTextRunOptions).system === 'string');
});

test('酒馆适配器：能力探测——没有输入通道就明确降级，而不是运行时炸整章', async () => {
  const host = new SillyTavernHost({
    async runText() {
      return { text: 'x' };
    },
  });

  assert.equal(host.capabilities().userInput, false);
  assert.equal(host.capabilities().worldbook, false);

  const engine = new Engine({ registry: createDefaultRegistry(), host });
  const summary = await engine.run(simpleStory, { runId: 'st-degraded' });

  assert.equal(summary.status, 'failed');
  assert.equal(summary.error?.kind, 'host');
  assert.match(summary.error?.message ?? '', /用户输入/);
});

test('酒馆适配器：世界书读取有上限，缺失时返回 null', async () => {
  const withBook = new SillyTavernHost({
    async runText() {
      return { text: 'x' };
    },
    getLorebookEntries: () => [{ uid: 1, key: ['林风'] }],
  });
  const raw = await withBook.readWorldbook('设定书');
  assert.ok(raw && raw.includes('林风'));

  const without = new SillyTavernHost({
    async runText() {
      return { text: 'x' };
    },
  });
  assert.equal(await without.readWorldbook('设定书'), null);
});

test('桌面适配器：所有出站走 IPC，usage 由主进程回传', async () => {
  const calls: string[] = [];
  const chapters: unknown[] = [];

  const host = new ElectronHost({
    bridge: {
      async invoke(channel, payload) {
        calls.push(channel);
        if (channel === 'nc:generateText') {
          const rec = payload as { prompt: string };
          return {
            text: `【桌面】${rec.prompt.slice(0, 20)}`,
            usage: { inputTokens: 30, outputTokens: 40, provider: 'desktop', model: 'm' },
          };
        }
        if (channel === 'nc:requestInput') return '雨夜来信';
        if (channel === 'nc:saveChapter') {
          chapters.push(payload);
          return null;
        }
        return null;
      },
    },
  });

  const engine = new Engine({ registry: createDefaultRegistry(), host, prices: PRICES });
  const summary = await engine.run(simpleStory, { runId: 'desktop' });

  assert.equal(summary.status, 'completed');
  assert.deepEqual(calls.sort(), ['nc:generateText', 'nc:requestInput', 'nc:saveChapter']);
  assert.equal(chapters.length, 1);
  assert.equal(summary.usage.inputTokens, 30);
  assert.equal(summary.usage.outputTokens, 40);
});
