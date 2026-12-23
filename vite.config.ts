import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { translateTexts } from './i18n/plugin.ts';
import { embedBase64 } from './mcp/embed';
import { reactSandbox } from './scripts/reactSandbox.ts';

/**
 * The collaboration server (Phase 8, `server/`): the app asks it on the same
 * origin, under /api and /ws, and the development server passes those on.
 * EVORA_SERVER points them at another one (the browser tests start their own).
 */
const COLLAB = process.env.EVORA_SERVER ?? 'http://localhost:8787';

export default defineConfig({
  plugins: [translateTexts(), react(), tailwindcss(), embedBase64(), reactSandbox()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: COLLAB,
        changeOrigin: true,
        // No server running is said as such (the app then works without one), not as an error of the server.
        configure: (proxy) => {
          proxy.on('error', (_error, _request, response) => {
            if (!('writeHead' in response) || response.headersSent) return;
            response.writeHead(502, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ error: 'The collaboration server could not be reached. Check that it is running and that you are online.' }));
          });
        },
      },
      // Published websites, which the server serves under /site/ (server/sites.ts).
      '^/site/': { target: COLLAB, changeOrigin: true },
      '/ws': { target: COLLAB.replace(/^http/, 'ws'), ws: true, changeOrigin: true },
    },
  },
  test: {
    // Core tests run in Node. Tests that need a DOM opt in per file with
    // a "@vitest-environment jsdom" comment on their first line.
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'server/**/*.test.ts', 'mcp/**/*.test.ts', 'i18n/**/*.test.ts', 'scripts/**/*.test.ts', 'vscode/src/**/*.test.ts'],
    setupFiles: ['scripts/test-setup.ts'],
    restoreMocks: true,
    // The default, 5 s, is too short for the slowest tests when GitHub's Windows machines are busy. A test that hangs still fails.
    testTimeout: 30_000,
    // At most 4 test workers at once (or EVORA_TEST_WORKERS): one per CPU core, the default, ran a
    // 16 GB computer out of memory on 2026-11-18, since each worker with a DOM takes a few hundred MB.
    maxWorkers: Number(process.env.EVORA_TEST_WORKERS) || 4,
  },
});
