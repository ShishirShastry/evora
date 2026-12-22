/**
 * `npm run bench`: builds the benchmarks as the app is built, so that they
 * time the code people run, and runs them in Node. `-- --json` prints JSON.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const outDir = await mkdtemp(join(tmpdir(), 'evora-bench-'));
try {
  await build({
    root,
    configFile: false,
    logLevel: 'warn',
    ssr: { noExternal: true },
    build: { ssr: 'bench/scene.ts', outDir, emptyOutDir: true, copyPublicDir: false, rollupOptions: { output: { entryFileNames: 'scene.mjs' } } },
  });
  await import(pathToFileURL(join(outDir, 'scene.mjs')).href);
} finally {
  await rm(outDir, { recursive: true, force: true });
}
