import { spawnSync } from 'node:child_process';
import { cpSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './catalogue.ts';
import { transformSource } from './transform.ts';

/**
 * Type-checks the source as the build makes it, with its texts looked up.
 *
 * A looked-up text is any string at all, no longer the exact words that were
 * written. So where the code relies on the English words (a value of a type
 * such as `'File' | 'Edit'`, a key), TypeScript refuses it here, and not a
 * person who finds something missing in another language.
 */
export function checkTypes(): boolean {
  // Inside node_modules, so that packages are found from there and nothing else reads it.
  const folder = path.join(ROOT, 'node_modules/.cache/evora-i18n');
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  cpSync(path.join(ROOT, 'src'), path.join(folder, 'src'), { recursive: true, filter: (from) => !/\.test\.tsx?$/.test(from) });
  for (const found of globSync('src/**/*.{ts,tsx}', { cwd: folder })) {
    const file = found.split(path.sep).join('/');
    const runtime = path.posix.relative(path.posix.dirname(file), 'src/i18n');
    const { code } = transformSource(file, readFileSync(path.join(folder, file), 'utf8'), runtime.startsWith('.') ? runtime : `./${runtime}`);
    if (code) writeFileSync(path.join(folder, file), code.toString());
  }
  writeFileSync(path.join(folder, 'tsconfig.json'), JSON.stringify({ extends: '../../../tsconfig.json', include: ['src'], exclude: [] }));
  const { status } = spawnSync(process.execPath, [path.join(ROOT, 'node_modules/typescript/bin/tsc'), '--noEmit', '-p', folder], { cwd: folder, stdio: 'inherit' });
  if (status !== 0) console.error('\nThese are errors in the source once its English texts are translated (i18n/README.md, "Words the code relies on").');
  return status === 0;
}
