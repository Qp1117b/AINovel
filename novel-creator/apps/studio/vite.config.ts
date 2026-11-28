import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const r = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

/**
 * 多模态同源反代：浏览器只请求 /api/media，真实目标放在 x-upstream。
 * 这样 API Key 不进前端直连，供应商的 CORS 也不影响图像/音频/视频。
 */
function mediaProxyPlugin(): Plugin {
  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const target = req.headers['x-upstream'];
    if (typeof target !== 'string' || !/^https?:\/\//.test(target)) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: '缺少合法的 x-upstream' } }));
      return;
    }
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (['host', 'origin', 'referer', 'cookie', 'x-upstream', 'content-length', 'connection'].includes(key)) continue;
      if (typeof value === 'string') headers[key] = value;
    }
    const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);
    try {
      const upstream = await fetch(target, {
        method: req.method,
        headers,
        ...(body ? { body: body.toString('utf8') } : {}),
        signal: AbortSignal.timeout(300_000),
      });
      const buffer = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream',
        'cache-control': 'no-store',
      });
      res.end(buffer);
    } catch (e) {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: String(e) } }));
    }
  };
  return {
    name: 'novel-media-proxy',
    configureServer(server) {
      server.middlewares.use('/api/media', handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/media', handler);
    },
  };
}

const proxy = {
  '/api/llm': {
    target: 'https://text.pollinations.ai',
    changeOrigin: true,
    secure: true,
    rewrite: (path: string) => path.replace(/^\/api\/llm/, ''),
    configure: (proxy: unknown) => {
      const events = proxy as {
        on(event: string, cb: (req: { removeHeader(name: string): void }) => void): void;
      };
      // Pollinations 看到浏览器 Origin/Referer 会要求 Turnstile；反代时摘掉。
      events.on('proxyReq', (proxyReq) => {
        proxyReq.removeHeader('origin');
        proxyReq.removeHeader('referer');
        proxyReq.removeHeader('cookie');
      });
    },
  },
};

export default defineConfig({
  plugins: [react(), mediaProxyPlugin()],
  resolve: {
    alias: {
      '@engine/core': r('../../packages/src/core/index.ts'),
      '@engine/nodes': r('../../packages/src/nodes/index.ts'),
      '@engine/mock': r('../../packages/src/host/mock.ts'),
      '@engine/openai': r('../../packages/src/host/openai.ts'),
      '@engine/host-media': r('../../packages/src/host/media.ts'),
      '@engine/host-composite': r('../../packages/src/host/composite.ts'),
      '@engine/media': r('../../packages/src/media/catalog.ts'),
      '@engine/migrate': r('../../packages/src/migrate/v1-config.ts'),
      '@engine/repo': r('../../packages/src/storage/repo.ts'),
      '@engine/app': r('../../packages/src/app/chapter-service.ts'),
      '@engine/long-story': r('../../packages/src/templates/long-story.ts'),
      '@engine/long-form': r('../../packages/src/app/long-form-service.ts'),
    },
  },
  server: {
    proxy,
    fs: {
      allow: [r('../..')],
    },
  },
  preview: {
    proxy,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
