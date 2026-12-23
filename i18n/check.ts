import { spawnSync } from 'node:child_process';
import { cpSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './catalogue.ts';
import { transformSource } from './transform.ts';

/** How transform.ts imports the look-up. */
const LOOK_UP = 'import { translate as __t';

/**
 * Type-checks the source as the build makes it, with its texts looked up.
 *
 * A looked-up text is any string at all, no longer the exact words that were
 * written. So where the code relies on the English words (a value of a type
 * such as `'File' | 'Edit'`, a key), TypeScript refuses it here, and not a
 * person who finds something missing in another language.
 *
 * Comparing is the exception, since any string may be compared with another.
 * So a second pass gives looked-up texts a type of their own, which nothing
 * else has, and only its comparisons that can never be true are errors.
 */
export function checkTypes(): boolean {
  // Inside node_modules, so that packages are found from there and nothing else reads it.
  const folder = path.join(ROOT, 'node_modules/.cache/evora-i18n');
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  cpSync(path.join(ROOT, 'src'), path.join(folder, 'src'), { recursive: true, filter: (from) => !/(\.test\.tsx?|fig-jam-shape\.ts)$/.test(from) });
  for (const found of globSync('src/**/*.{ts,tsx}', { cwd: folder })) {
    const file = found.split(path.sep).join('/');
    const runtime = path.posix.relative(path.posix.dirname(file), 'src/i18n');
    const { code } = transformSource(file, readFileSync(path.join(folder, file), 'utf8'), runtime.startsWith('.') ? runtime : `./${runtime}`);
    if (code) writeFileSync(path.join(folder, file), code.toString());
  }
  writeFileSync(path.join(folder, 'tsconfig.json'), JSON.stringify({ extends: '../../../tsconfig.json', include: ['src'], exclude: [] }));
  const tsc = [path.join(ROOT, 'node_modules/typescript/bin/tsc'), '--noEmit', '--pretty', 'false', '-p', folder];
  const { status } = spawnSync(process.execPath, tsc, { cwd: folder, stdio: 'inherit' });

  const runtime = path.join(folder, 'src/i18n/translate.ts');
  writeFileSync(runtime, `${readFileSync(runtime, 'utf8')}\nexport const lookedUp = translate as unknown as (...given: Parameters<typeof translate>) => 'a translated text';\n`);
  for (const found of globSync('src/**/*.{ts,tsx}', { cwd: folder })) {
    const code = readFileSync(path.join(folder, found), 'utf8');
    if (code.includes(LOOK_UP)) writeFileSync(path.join(folder, found), code.replace(LOOK_UP, LOOK_UP.replace('translate', 'lookedUp')));
  }
  const { stdout } = spawnSync(process.execPath, tsc, { cwd: folder, encoding: 'utf8', maxBuffer: 1 << 26 });
  const comparisons = stdout.split('\n').filter((line) => /error TS(2367|2678):/.test(line) && line.includes('a translated text'));
  if (comparisons.length > 0) console.error(comparisons.join('\n'));

  const good = status === 0 && comparisons.length === 0;
  if (!good) console.error('\nThese are errors in the source once its English texts are translated (i18n/README.md, "Words the code relies on").');
  return good;
}
