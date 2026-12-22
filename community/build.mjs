/**
 * Builds the design files Evora's Community page ships with.
 *
 *   node community/build.mjs                  every file, its cover and its description
 *   node community/build.mjs evora-pricing    only those named
 *   node community/build.mjs --look /tmp/out  also draws every page, to look at
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const root = new URL('..', import.meta.url).pathname;
const args = process.argv.slice(2);
const at = args.indexOf('--look');
const look = at >= 0 ? args.splice(at, 2)[1] : null;
if (look) mkdirSync(look, { recursive: true });
for (const dir of ['public/community/files', 'public/community/covers', 'community/resources']) mkdirSync(root + dir, { recursive: true });

const server = await createServer({ root, server: { port: 5312, strictPort: false, watch: null, hmr: false }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let failed = false;
try {
  const page = await browser.newPage();
  page.on('console', (m) => m.type() === 'warning' && !/GPU|WebGL/.test(m.text()) && console.log('  !', m.text()));
  page.on('console', (m) => m.text().startsWith('full') && console.log(m.text()));
  page.on('pageerror', (e) => console.log('  !', e.message));
  await page.route('**/api/**', (r) => r.abort());
  await page.goto(server.resolvedUrls.local[0]);
  await page.getByRole('button', { name: 'New design file' }).waitFor({ timeout: 120_000 });
  const run = (fn, ...rest) => page.evaluate(async ([name, params]) => (await import('/community/lib/page.js'))[name](...params), [fn, rest]);
  const all = await run('list');
  for (const slug of args.length ? args : all) {
    try {
      const { text, problems, nodes, resource } = await run('build', slug);
      writeFileSync(`${root}public/community/files/${slug}.evora`, text);
      writeFileSync(`${root}community/resources/${slug}.json`, JSON.stringify(resource, null, 2) + '\n');
      const cover = Buffer.from(await run('cover', slug, text), 'base64');
      writeFileSync(`${root}public/community/covers/${slug}.png`, cover);
      console.log(`${slug}: ${nodes} layers, ${Math.round(text.length / 1024)} KB, cover ${Math.round(cover.length / 1024)} KB`);
      for (const problem of problems.slice(0, 12)) console.log('  -', problem);
      if (look) for (const name of await run('pagesOf', text)) writeFileSync(`${look}/${slug}--${name.replace(/\W+/g, '-')}.png`, Buffer.from(await run('picture', text, name, 1900), 'base64'));
    } catch (error) {
      failed = true;
      console.log(`${slug}: FAILED ${error.message.split('\n').slice(0, 3).join('\n')}`);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
