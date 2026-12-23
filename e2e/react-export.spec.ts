import { expect, test as base, type Page } from '@playwright/test';
import tailwindcss from '@tailwindcss/vite';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'vite';
import { button, draw, layer, newFile, section, select } from './v11-helpers';
import { difference } from './website-helpers';

/**
 * A frame as React files, in the real browser: the application makes them with
 * its own renderer, the repository's TypeScript checks them, Vite builds them
 * as it would a project of somebody's own, and the page they make is compared
 * with the frame on the canvas.
 */
const test = base.extend<object, object>({
  // As in websites.spec.ts: no coloured edges on text, which a canvas picture does not have.
  launchOptions: [async ({ launchOptions }, use) => use({ ...launchOptions, args: [...(launchOptions.args ?? []), '--disable-lcd-text'] }), { scope: 'worker' }],
});

interface Made {
  name: string;
  width: number;
  height: number;
  /** The size of the picture, in whole pixels. */
  size: { width: number; height: number };
  picture: string;
  notes: string[];
  files: { path: string; base64: string }[];
}

/** The files of one of the designs (`react-designs.ts`), made in the application, and its frame drawn by the canvas. */
const make = (page: Page, design: string, styling: 'CSS' | 'TAILWIND'): Promise<Made> =>
  page.evaluate(
    async ({ design, styling }) => {
      const load = (at: string): Promise<Record<string, any>> => import(/* @vite-ignore */ at); // eslint-disable-line @typescript-eslint/no-explicit-any
      const core = await load('/src/core/index.ts');
      const { reactDesigns } = await load('/e2e/react-designs.ts');
      const { draw: drawing } = await load('/src/engine/export/export.ts');
      const { exportReactFiles } = await load('/src/engine/export/react.ts');
      const { exportEnvironment } = await load('/src/ui/editor/exporting.ts');
      const { getBrowserMeasurer } = await load('/src/engine/text/measure.ts');
      const { bundledFonts } = await load('/src/engine/text/fonts.ts');
      await Promise.all(bundledFonts().map((request: { font: string; text: string }) => document.fonts.load(request.font, request.text)));
      core.clearTextLayoutCache();
      const canvas = document.createElement('canvas');
      canvas.width = 120;
      canvas.height = 80;
      const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
      ['#e11d48', '#2563eb', '#16a34a', '#facc15'].forEach((colour, i) => {
        ctx.fillStyle = colour;
        ctx.fillRect((i % 2) * 60, Math.floor(i / 2) * 40, 60, 40);
      });
      const blob = await (await fetch(canvas.toDataURL())).blob();
      const bytes = await blob.arrayBuffer();
      const image = await createImageBitmap(blob);
      const hash = 'a'.repeat(64);
      const { doc, ids } = reactDesigns(getBrowserMeasurer(), { hash, info: { mimeType: 'image/png', width: 120, height: 80, name: 'photo.png' } });
      const env = { ...exportEnvironment({ loadAsset: async () => ({ mimeType: 'image/png', bytes }) }, null), images: { get: () => ({ image, width: 120, height: 80 }) } };
      const { name, files, notes } = await exportReactFiles(doc, ids[design], { styling }, env);
      const node = doc.nodes[ids[design]];
      const drawn = drawing(doc, { pageId: node.parentId, bounds: { x: node.x, y: node.y, width: node.width, height: node.height }, roots: [node.id] }, 1, { r: 1, g: 1, b: 1 }, env);
      return { name, notes, width: node.width, height: node.height, size: { width: drawn.width, height: drawn.height }, picture: drawn.toDataURL(), files: files.map((file: { path: string; bytes: Uint8Array }) => ({ path: file.path, base64: core.bytesToBase64(file.bytes) })) };
    },
    { design, styling },
  );

/** Checks the files with TypeScript, builds them with Vite and returns the page's files by path. */
async function built(made: Made, tailwind: boolean, folder: string): Promise<Map<string, Buffer>> {
  rmSync(folder, { recursive: true, force: true });
  for (const file of made.files) {
    const at = path.join(folder, 'src', file.path);
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, Buffer.from(file.base64, 'base64'));
  }
  writeFileSync(path.join(folder, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/fonts.css"></head><body style="margin:0"><div id="root"></div><script type="module" src="./main.tsx"></script></body></html>');
  writeFileSync(path.join(folder, 'main.css'), tailwind ? '@import "tailwindcss" source(none);\n@source "./src";\n' : '');
  writeFileSync(path.join(folder, 'main.tsx'), `import { createRoot } from 'react-dom/client';\nimport './main.css';\nimport { ${made.name} } from './src/${made.name}';\ncreateRoot(document.getElementById('root') as HTMLElement).render(<${made.name} />);\n`);
  writeFileSync(path.join(folder, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', lib: ['ES2022', 'DOM'], module: 'ESNext', moduleResolution: 'bundler', jsx: 'react-jsx', strict: true, noUnusedLocals: true, verbatimModuleSyntax: true, noEmit: true, types: [] }, include: ['src'] }));
  execFileSync(process.execPath, [path.resolve('node_modules/typescript/bin/tsc'), '-p', folder], { stdio: 'pipe' });
  const out = await build({ root: folder, configFile: false, logLevel: 'error', plugins: tailwind ? [tailwindcss()] : [], build: { write: false } });
  const output = (Array.isArray(out) ? out : [out]).flatMap((entry) => ('output' in entry ? entry.output : []));
  return new Map(output.map((file) => [file.fileName, Buffer.from(file.type === 'chunk' ? file.code : (file.source as string | Uint8Array))]));
}

const TYPES: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png' };

for (const design of ['screen', 'poster', 'list'] as const) {
  for (const styling of ['CSS', 'TAILWIND'] as const) {
    test(`the ${design} looks in a React page as on the canvas (${styling})`, async ({ page, context, baseURL }, info) => {
      test.setTimeout(120_000);
      await page.goto('/');
      const made = await make(page, design, styling);
      const files = await built(made, styling === 'TAILWIND', path.resolve('test-results', `react-export-${info.workerIndex}-${design}-${styling}`));
      // The font the design is set in: the one the application itself has.
      const fonts = await page.evaluate(() => [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).filter((rule) => rule instanceof CSSFontFaceRule).map((rule) => rule.cssText.replace(/url\("(?!data:)([^"]+)"\)/g, (_all, url: string) => `url("${new URL(url, location.href).href}")`)).join('\n'));
      const view = await context.newPage();
      await view.setViewportSize(made.size);
      const errors: string[] = [];
      view.on('pageerror', (error) => errors.push(error.message));
      await view.route(`${baseURL}/react-page/**`, (route) => {
        const at = new URL(route.request().url()).pathname.replace('/react-page/', '') || 'index.html';
        const body = files.get(at);
        if (!body) return route.fulfill({ status: 404, body: '' });
        const text = at === 'index.html' ? body.toString('utf8').replace(/(src|href)="\/(assets\/)/g, '$1="/react-page/$2').replace('<link rel="stylesheet" href="/fonts.css">', `<style>${fonts}</style>`) : /\.(?:js|css)$/.test(at) ? body.toString('utf8').replace(/(["'(`])\/assets\//g, '$1/react-page/assets/') : body;
        return route.fulfill({ contentType: TYPES[at.slice(at.lastIndexOf('.') + 1)] ?? 'application/octet-stream', body: text });
      });
      await view.goto(`${baseURL}/react-page/`);
      await expect(view.locator('#root > *')).toBeVisible();
      await view.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].map((image) => image.decode()));
      });
      const box = await view.locator('#root > *').boundingBox();
      // A browser keeps sizes in 64ths of a pixel.
      expect(box?.width).toBeCloseTo(made.width, 1);
      expect(box?.height).toBeCloseTo(made.height, 1);
      const shot = await view.screenshot();
      writeFileSync(path.resolve('test-results', `react-export-${design}-${styling}.png`), shot);
      writeFileSync(path.resolve('test-results', `react-export-${design}-canvas.png`), Buffer.from(made.picture.split(',')[1] as string, 'base64'));
      expect(errors).toEqual([]);
      const off = await difference(page, made.picture, `data:image/png;base64,${shot.toString('base64')}`, 1);
      console.log(`${design} ${styling}: ${(off * 100).toFixed(3)}% differs`);
      expect(off).toBeLessThan(0.005);
    });
  }
}

test('a frame is saved as React from the Design tab, in the styling chosen', async ({ page }) => {
  const errors = await newFile(page);
  await draw(page, 'f', [100, 100], [300, 260]);
  await layer(page, /^Frame/).first().click();
  const saved = async (): Promise<{ name: string; text: string }> => {
    const waiting = page.waitForEvent('download');
    await button(section(page, 'Export'), 'Save as React').click();
    const download = await waiting;
    return { name: download.suggestedFilename(), text: readFileSync(await download.path(), 'latin1') };
  };
  await select(section(page, 'Export'), 'React styling').selectOption('TAILWIND');
  const one = await saved();
  expect(one.name).toMatch(/^Frame\d*\.tsx$/);
  expect(one.text).toContain('w-[200px]');
  await select(section(page, 'Export'), 'React styling').selectOption('CSS');
  const several = await saved();
  expect(several.name).toMatch(/^Frame\d*\.zip$/);
  expect(several.text).toContain('assets.d.ts');
  await expect(page.getByRole('status', { name: 'React code result' })).toHaveText(/Saved 3 files in Frame\d*\.zip\./);
  await section(page, 'Export').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/react-export-panel.png' });
  expect(errors).toEqual([]);
});
