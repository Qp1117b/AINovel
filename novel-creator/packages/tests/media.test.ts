import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MediaHost, type MediaProviderConfig } from '../src/host/media.ts';
import { CompositeHost } from '../src/host/composite.ts';
import { MockHost } from '../src/host/mock.ts';
import { Engine } from '../src/core/engine.ts';
import { UsageLedger } from '../src/core/ledger.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';
import type { Workflow } from '../src/core/types.ts';

function config(kind: 'image' | 'audio' | 'video', protocol: MediaProviderConfig['protocol'], extra: Partial<MediaProviderConfig> = {}): MediaProviderConfig {
  return {
    id: `test-${kind}`,
    kind,
    protocol,
    baseUrl: 'https://api.example.com/v1',
    path: '/test',
    model: 'test-model',
    apiKey: 'sk-secret',
    ...extra,
  };
}

test('MediaHost / Seedream：鉴权、尺寸、URL 资产', async () => {
  let seenUrl = '';
  let seenInit: RequestInit | undefined;
  const host = new MediaHost({
    providers: {
      image: config('image', 'ark-image', { baseUrl: 'https://ark.example.com/api/v3', path: '/images/generations' }),
    },
    fetchImpl: async (input, init) => {
      seenUrl = String(input);
      seenInit = init;
      return new Response(
        JSON.stringify({ data: [{ url: 'https://cdn.example.com/a.png', width: 2048, height: 2048 }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  });

  const result = await host.generate({ kind: 'image', prompt: '墓碑与雨夜', size: '2K' });
  assert.equal(seenUrl, 'https://ark.example.com/api/v3/images/generations');
  assert.equal((seenInit?.headers as Record<string, string>)['authorization'], 'Bearer sk-secret');
  const body = JSON.parse(String(seenInit?.body));
  assert.equal(body.model, 'test-model');
  assert.equal(body.size, '2K');
  assert.equal(body.response_format, 'url');
  assert.equal(result.asset.kind, 'image');
  assert.equal(result.asset.url, 'https://cdn.example.com/a.png');
  assert.equal(result.asset.width, 2048);
  assert.equal(result.usage.units, 1);
});

test('MediaHost / MiniMax Speech：hex 转 data URL，业务错误可读', async () => {
  const host = new MediaHost({
    providers: {
      audio: config('audio', 'minimax-speech', { baseUrl: 'https://api.minimax.cn', path: '/v1/t2a_v2' }),
    },
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          data: { audio: '49443304' },
          extra_info: { audio_length: 1200 },
          base_resp: { status_code: 0, status_msg: 'success' },
        }),
        { status: 200 },
      ),
  });
  const result = await host.generate({ kind: 'audio', prompt: '雨声里，她轻声开口。', voiceId: 'female-shaonv' });
  assert.match(result.asset.url, /^data:audio\/mpeg;base64,/);
  assert.equal(result.asset.kind, 'audio');

  const failing = new MediaHost({
    providers: {
      audio: config('audio', 'minimax-speech', { baseUrl: 'https://api.minimax.cn', path: '/v1/t2a_v2' }),
    },
    fetchImpl: async () =>
      new Response(JSON.stringify({ base_resp: { status_code: 1002, status_msg: 'rate limit' } }), { status: 200 }),
  });
  await assert.rejects(
    () => failing.generate({ kind: 'audio', prompt: 'x' }),
    (e: unknown) => e instanceof Error && /rate limit/.test(e.message),
  );
});

test('MediaHost / Seedance：提交任务并轮询到视频 URL', async () => {
  let calls = 0;
  const host = new MediaHost({
    providers: {
      video: config('video', 'ark-video', {
        baseUrl: 'https://ark.example.com/api/v3',
        path: '/contents/generations/tasks',
        queryPath: '/contents/generations/tasks/{id}',
        pollIntervalMs: 0,
        maxPollMs: 10_000,
      }),
    },
    fetchImpl: async (input) => {
      calls += 1;
      if (calls === 1) {
        assert.equal(String(input), 'https://ark.example.com/api/v3/contents/generations/tasks');
        return new Response(JSON.stringify({ id: 'task-1' }), { status: 200 });
      }
      assert.equal(String(input), 'https://ark.example.com/api/v3/contents/generations/tasks/task-1');
      return new Response(
        JSON.stringify({ status: 'succeeded', content: { video_url: 'https://cdn.example.com/movie.mp4' } }),
        { status: 200 },
      );
    },
  });
  const result = await host.generate({ kind: 'video', prompt: '林风推开墓碑下的暗门', duration: 5, ratio: '16:9' });
  assert.equal(result.asset.url, 'https://cdn.example.com/movie.mp4');
  assert.equal(result.asset.taskId, 'task-1');
  assert.equal(result.asset.kind, 'video');
});

test('MediaHost / Pollinations 图像：无需请求，直接拼出可播放 URL', async () => {
  const host = new MediaHost({
    providers: {
      image: config('image', 'pollinations-image', {
        baseUrl: 'https://image.pollinations.ai',
        path: '/prompt',
        model: 'flux',
        apiKey: '',
      }),
    },
  });
  const result = await host.generate({ kind: 'image', prompt: '雨夜 墓碑', width: 768, height: 1024, seed: 42 });
  assert.match(result.asset.url, /^https:\/\/image\.pollinations\.ai\/prompt\//);
  assert.match(result.asset.url, /width=768/);
  assert.match(result.asset.url, /seed=42/);
  assert.equal(result.usage.provider, 'test-image');
});

test('CompositeHost：文本能力 + 多模态能力合并', () => {
  const text = new MockHost();
  const media = new MediaHost({ providers: { image: config('image', 'pollinations-image', { apiKey: '' }) } });
  const host = new CompositeHost(text, media);
  const caps = host.capabilities();
  assert.equal(caps.text, true);
  assert.equal(caps.image, true);
  assert.equal(caps.audio, false);
  assert.equal(caps.video, false);
});

test('节点链路：媒体资产可以从生成节点挂到章节', async () => {
  const text = new MockHost();
  const media = new MediaHost({
    providers: {
      image: config('image', 'pollinations-image', { baseUrl: 'https://image.pollinations.ai', path: '/prompt', apiKey: '' }),
    },
  });
  const host = new CompositeHost(text, media);
  const workflow: Workflow = {
    id: 'media-chapter',
    name: 'media-chapter',
    version: '2.0',
    nodes: [
      { id: 'prompt', type: 'util.constant', params: { value: '雨夜墓碑插画' } },
      { id: 'image', type: 'media.image_generate', params: {} },
      { id: 'content', type: 'util.constant', params: { value: '林风站在墓碑前。' } },
      { id: 'chapter', type: 'io.chapter', params: { index: 1, title: '第一章' } },
    ],
    connections: [
      { from: 'prompt:text', to: 'image:prompt' },
      { from: 'image:image', to: 'chapter:image' },
      { from: 'content:text', to: 'chapter:content' },
    ],
  };
  const engine = new Engine({ registry: createDefaultRegistry(), host });
  const summary = await engine.run(workflow);
  assert.equal(summary.status, 'completed');
  assert.equal(capsImage(summary.outputs['image']?.['image']), 'image');
  assert.equal(text.chapters.length, 1);
  assert.equal(text.chapters[0]?.media?.length, 1);
  assert.equal(text.chapters[0]?.media?.[0]?.role, 'illustration');
});

function capsImage(value: unknown): string {
  return value && typeof value === 'object' && 'kind' in value ? String((value as { kind: unknown }).kind) : '';
}

test('Ledger：媒体按次计价并入总成本', () => {
  const ledger = new UsageLedger([
    { provider: 'test-image', model: 'test-model', inputPerMTok: 0, outputPerMTok: 0, perCall: 0.2 },
  ]);
  const record = ledger.record({ inputTokens: 0, outputTokens: 0, provider: 'test-image', model: 'test-model', units: 1 }, 12);
  assert.equal(record.cost, 0.2);
  assert.equal(ledger.snapshot().cost, 0.2);
});
