import { test } from 'node:test';
import assert from 'node:assert/strict';

import { OpenAICompatHost } from '../src/host/openai.ts';
import { Engine } from '../src/core/engine.ts';
import type { Workflow } from '../src/core/types.ts';
import { MockHost } from '../src/host/mock.ts';
import { createDefaultRegistry } from '../src/nodes/index.ts';

test('OpenAI 兼容宿主：鉴权、系统消息、usage 与模型名', async () => {
  let seenUrl = '';
  let seenInit: RequestInit | undefined;
  const host = new OpenAICompatHost({
    baseUrl: 'https://api.example.com/v1/',
    model: 'gpt-test',
    apiKey: 'sk-test',
    provider: 'example',
    temperature: 0.3,
    maxTokens: 80,
    fetchImpl: async (input, init) => {
      seenUrl = String(input);
      seenInit = init;
      return new Response(
        JSON.stringify({
          model: 'gpt-test-2026',
          choices: [{ message: { content: '墓碑下传来第二次敲击。' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 120, completion_tokens: 30 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  });

  const result = await host.generateText({ prompt: '写一段', system: '你是小说家', model: 'mock-1' });
  assert.equal(seenUrl, 'https://api.example.com/v1/chat/completions');
  assert.equal(seenInit?.method, 'POST');
  assert.equal((seenInit?.headers as Record<string, string>)['authorization'], 'Bearer sk-test');
  const body = JSON.parse(String(seenInit?.body));
  assert.equal(body.model, 'gpt-test');
  assert.equal(body.messages[0].role, 'system');
  assert.equal(body.temperature, 0.3);
  assert.equal(body.max_tokens, 80);
  assert.equal(result.text, '墓碑下传来第二次敲击。');
  assert.equal(result.usage.inputTokens, 120);
  assert.equal(result.usage.outputTokens, 30);
  assert.equal(result.usage.model, 'gpt-test-2026');
  assert.equal(result.usage.provider, 'example');
});

test('OpenAI 兼容宿主：请求模型覆盖默认模型，角色映射优先', async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const host = new OpenAICompatHost({
    baseUrl: 'https://api.example.com/v1',
    model: 'default-model',
    modelRoles: { draft: 'role-draft', review: 'role-review' },
    fetchImpl: async (_input, init) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  await host.generateText({ prompt: 'a', model: 'explicit-model' });
  await host.generateText({ prompt: 'b', model: 'mock-1', modelRole: 'review' });
  await host.generateText({ prompt: 'c', model: 'mock-1' });

  assert.equal(bodies[0]?.model, 'explicit-model');
  assert.equal(bodies[1]?.model, 'role-review');
  assert.equal(bodies[2]?.model, 'default-model');
});

test('节点级模型：同一张图里的两个 LLM 节点各自带模型名到宿主', async () => {
  const seen: string[] = [];
  const host = new MockHost({
    respond: (request) => {
      seen.push(request.model);
      return `模型 ${request.model} 的正文`;
    },
  });
  const engine = new Engine({ registry: createDefaultRegistry(), host });
  const workflow: Workflow = {
    id: 'model-split',
    name: '模型分流',
    version: '2.0',
    nodes: [
      { id: 'a0', type: 'util.constant', params: { value: 'A' } },
      { id: 'a1', type: 'util.constant', params: { value: 'B' } },
      { id: 'draft', type: 'llm.generate', params: { model: 'fast-model', maxTokens: 20 } },
      { id: 'review', type: 'llm.generate', params: { model: 'deep-model', maxTokens: 20 } },
    ],
    connections: [
      { from: 'a0:text', to: 'draft:prompt' },
      { from: 'a1:text', to: 'review:prompt' },
    ],
  };

  const summary = await engine.run(workflow, { runId: 'model-split' });
  assert.equal(summary.status, 'completed');
  assert.deepEqual(seen.sort(), ['deep-model', 'fast-model']);
  assert.equal(String(summary.outputs.draft?.['text']), '模型 fast-model 的正文');
  assert.equal(String(summary.outputs.review?.['text']), '模型 deep-model 的正文');
});

test('OpenAI 兼容宿主：Pollinations 的 /openai 路由、数组 content、无 usage 时估算', async () => {
  const host = new OpenAICompatHost({
    baseUrl: 'https://text.pollinations.ai',
    chatPath: '/openai',
    modelsPath: '/models',
    model: 'openai',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: [{ type: 'text', text: '林风' }, { type: 'text', text: '醒了。' }] } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
  });

  const result = await host.generateText({ prompt: '只写一句', model: 'openai' });
  assert.equal(result.text, '林风醒了。');
  assert.ok(result.usage.inputTokens > 0);
  assert.ok(result.usage.outputTokens > 0);
  assert.equal(result.usage.provider, 'openai-compatible');
});

test('OpenAI 兼容宿主：HTTP 错误带状态与响应片段，不泄露 key', async () => {
  const host = new OpenAICompatHost({
    baseUrl: 'https://api.example.com/v1',
    model: 'm',
    apiKey: 'sk-secret',
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429 }),
  });
  await assert.rejects(
    () => host.generateText({ prompt: 'x', model: 'm' }),
    (e: unknown) =>
      e instanceof Error && /HTTP 429/.test(e.message) && /rate limited/.test(e.message) && !e.message.includes('sk-secret'),
  );
});

test('OpenAI 兼容宿主：模型列表兼容 {data:[{id}]} 与 Pollinations 数组', async () => {
  const openai = new OpenAICompatHost({
    baseUrl: 'https://api.example.com/v1',
    model: 'm',
    fetchImpl: async () =>
      new Response(JSON.stringify({ data: [{ id: 'a', context_length: 8192 }, { id: 'b' }] }), { status: 200 }),
  });
  assert.deepEqual(await openai.listModels(), [
    { id: 'a', contextLength: 8192 },
    { id: 'b' },
  ]);

  const pollinations = new OpenAICompatHost({
    baseUrl: 'https://text.pollinations.ai',
    model: 'openai',
    modelsPath: '/models',
    fetchImpl: async () => new Response(JSON.stringify([{ name: 'openai-fast', description: 'free' }]), { status: 200 }),
  });
  const models = await pollinations.listModels();
  assert.equal(models[0]?.id, 'openai-fast');
});
