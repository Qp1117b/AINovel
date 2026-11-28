import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const r = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@engine/core': r('../../packages/src/core/index.ts'),
      '@engine/nodes': r('../../packages/src/nodes/index.ts'),
      '@engine/mock': r('../../packages/src/host/mock.ts'),
      '@engine/migrate': r('../../packages/src/migrate/v1-config.ts'),
      '@engine/repo': r('../../packages/src/storage/repo.ts'),
      '@engine/app': r('../../packages/src/app/chapter-service.ts'),
      '@engine/long-story': r('../../packages/src/templates/long-story.ts'),
      '@engine/long-form': r('../../packages/src/app/long-form-service.ts'),
    },
  },
  server: {
    fs: {
      allow: [r('../..')],
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
