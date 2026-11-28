import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const r = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

// Pollinations 的匿名档会拦浏览器直连（Missing Turnstile token）；
// dev/preview 统一走同源反代，既绕开 CORS，也不把供应商细节散进代码。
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
  plugins: [react()],
  resolve: {
    alias: {
      '@engine/core': r('../../packages/src/core/index.ts'),
      '@engine/nodes': r('../../packages/src/nodes/index.ts'),
      '@engine/mock': r('../../packages/src/host/mock.ts'),
      '@engine/openai': r('../../packages/src/host/openai.ts'),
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
