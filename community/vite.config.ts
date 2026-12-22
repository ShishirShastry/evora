// Bundles community/submission.ts, with the parts of Evora it uses, into one file that runs on Node.js:
//   npx vite build -c community/vite.config.ts
import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: false,
  logLevel: 'warn',
  build: {
    ssr: 'community/run-submission.ts',
    outDir: 'dist-community',
    emptyOutDir: true,
    target: 'node24',
    minify: false,
    rollupOptions: { output: { entryFileNames: 'submission.mjs', format: 'es' } },
  },
  ssr: { noExternal: true },
});
