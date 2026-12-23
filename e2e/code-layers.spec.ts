import { expect, test, type Page } from '@playwright/test';
import { button, canvas, field, layer, menu, newFile, pixel, set } from './v11-helpers';

/**
 * Code layers in the real browser: writing one, its picture on the canvas,
 * running it on the canvas and in a prototype, and what the code cannot
 * reach. The frames are found through the page, as a person sees them.
 */

const dialog = (page: Page, name = 'Add code layer') => page.getByRole('dialog', { name });

async function write(page: Page, part: 'HTML' | 'CSS' | 'JavaScript', text: string, name?: string): Promise<void> {
  await dialog(page, name).getByRole('tab', { name: part }).click();
  await dialog(page, name).getByRole('textbox', { name: part }).fill(text);
}

async function add(page: Page, code: { html: string; css?: string; js?: string }): Promise<void> {
  await menu(page, 'File', 'Add code layer…');
  await write(page, 'HTML', code.html);
  await write(page, 'CSS', code.css ?? '');
  await write(page, 'JavaScript', code.js ?? '');
  await button(dialog(page), 'Add to canvas').click();
  await expect(dialog(page)).toHaveCount(0, { timeout: 15_000 });
}

/** The middle of the selected code layer (400 by 300) on the canvas; its Run button is above its top right corner. */
async function middle(page: Page): Promise<{ x: number; y: number }> {
  const box = await page.locator('[data-code-run]').boundingBox();
  const host = await canvas(page).boundingBox();
  if (!box || !host) throw new Error('no Run button');
  return { x: box.x + box.width - 200 - host.x, y: box.y + box.height + 6 + 150 - host.y };
}

test('a code layer is written, shows its picture, and runs when asked', async ({ page }) => {
  const errors = await newFile(page);
  await menu(page, 'File', 'Add code layer…');

  // The preview runs on Run, and says what went wrong.
  await expect(dialog(page).locator('iframe')).toHaveCount(0);
  await button(dialog(page), 'Run').click();
  const preview = dialog(page).frameLocator('iframe[title="Code preview"]');
  await preview.getByRole('button').click();
  await expect(preview.getByRole('button')).toHaveText('Clicked 1 times');
  await write(page, 'JavaScript', "document.body.append('ran'); missing();");
  await dialog(page).getByRole('textbox', { name: 'JavaScript' }).press('Control+Enter');
  await expect(preview.getByText('ran')).toBeVisible();
  await expect(dialog(page).getByRole('alert')).toContainText('missing is not defined');

  // Leaving asks before the code is lost.
  await page.keyboard.press('Escape');
  await expect(dialog(page).getByRole('alert').filter({ hasText: 'not saved' })).toBeVisible();
  await button(dialog(page), 'Keep editing').click();

  await write(page, 'HTML', '<p id="text">still</p>');
  await write(page, 'CSS', 'body { background: rgb(0, 128, 0); } p { margin: 0; }');
  await write(page, 'JavaScript', "document.querySelector('#text').textContent = 'live';\ndocument.addEventListener('click', () => { document.body.style.background = 'rgb(0, 0, 255)'; });");
  await button(dialog(page), 'Add to canvas').click();
  await expect(dialog(page)).toHaveCount(0, { timeout: 15_000 });

  // Its picture is on the canvas, with nothing running.
  await expect(layer(page, 'Code')).toHaveAttribute('aria-selected', 'true');
  await expect(field(page, 'Width')).toHaveValue('400');
  await expect(page.locator('iframe')).toHaveCount(0);
  const at = await middle(page);
  await expect.poll(() => pixel(page, at.x + 90, at.y + 60)).toEqual([0, 128, 0]);

  await button(page, 'Run Code').click();
  const live = page.frameLocator('iframe[title="Code"]');
  await expect(live.getByText('live')).toBeVisible();
  const box = await page.locator('iframe[title="Code"]').boundingBox();
  expect(Math.round(box?.width ?? 0)).toBe(400);
  await live.locator('body').click();
  await expect(live.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 255)');

  // Moving the layer moves it, running on; Stop ends it.
  await set(page, 'X position', String(Number(await field(page, 'X position').inputValue()) + 40));
  await expect.poll(async () => Math.round(((await page.locator('iframe[title="Code"]').boundingBox())?.x ?? 0) - (box?.x ?? 0))).toBe(40);
  await expect(live.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 255)');
  await button(page, 'Stop Code').click();
  await expect(page.locator('iframe')).toHaveCount(0);

  // Editing it: one undo step puts both the code and the picture back.
  await button(page, 'Edit code…').click();
  await write(page, 'CSS', 'html { background: rgb(255, 0, 0); }', 'Code');
  await button(dialog(page, 'Code'), 'Save').click();
  await expect(dialog(page, 'Code')).toHaveCount(0, { timeout: 15_000 });
  const moved = await middle(page);
  await expect.poll(() => pixel(page, moved.x + 90, moved.y + 60)).toEqual([255, 0, 0]);
  await canvas(page).focus();
  await page.keyboard.press('Control+z');
  await expect.poll(() => pixel(page, moved.x + 90, moved.y + 60)).toEqual([0, 128, 0]);

  // Kept with the file, and still when it is opened again.
  await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(canvas(page)).toBeVisible();
  await layer(page, 'Code').click();
  await expect(button(page, 'Run Code')).toBeVisible();
  await expect(page.locator('iframe')).toHaveCount(0);
  // The one written on purpose, in the preview.
  expect(errors).toEqual(['missing is not defined']);
});

test('a click the browser gives to a frame it does not know yet is handed on to the code', async ({ page }) => {
  await newFile(page);
  await add(page, { html: '<label><input type="checkbox"> On</label><button>Go</button>', css: 'body { margin: 0; } label, button { position: absolute; top: 20px; width: 80px; height: 40px; } button { left: 100px; }', js: "document.querySelector('button').addEventListener('click', (event) => { event.target.textContent = [event.clientX, document.activeElement === event.target].join(); });" });
  await button(page, 'Run Code').click();
  const live = page.frameLocator('iframe[title="Code"]');
  await expect(live.getByRole('button')).toHaveText('Go');
  // The browser only does this in the first moments of a frame, now and then: the app's part of it.
  const send = (x: number, y: number) =>
    page.locator('iframe[title="Code"]').evaluate((frame, at) => (frame as HTMLIFrameElement).contentWindow?.postMessage({ tag: 'evora-code', type: 'click', ...at }, '*'), { x, y });
  await send(140, 40);
  await expect(live.getByRole('button')).toHaveText('140,true');
  await send(8, 32);
  await expect(live.getByRole('checkbox')).toBeChecked();
});

const HOSTILE = `
  const out = {};
  const attempt = async (name, run) => { try { out[name] = String(await run()); } catch { out[name] = 'refused'; } };
  (async () => {
    out.origin = String(self.origin);
    await attempt('storage', () => localStorage.length);
    await attempt('cookie', () => document.cookie);
    await attempt('databases', () => new Promise((yes, no) => { const r = indexedDB.open('evora'); r.onsuccess = () => yes('opened'); r.onerror = no; }));
    await attempt('parent', () => parent.document.title);
    await attempt('parentStorage', () => parent.localStorage.length);
    await attempt('api', async () => (await fetch('APP/api/health')).status);
    await attempt('web', async () => (await fetch('https://example.com', { mode: 'no-cors' })).type);
    await attempt('socket', () => new Promise((yes, no) => { const s = new WebSocket('ws://localhost:1'); s.onopen = yes; s.onerror = no; }));
    await attempt('image', () => new Promise((yes, no) => { const i = new Image(); i.onload = () => yes('loaded'); i.onerror = no; i.src = 'APP/icon.png'; }));
    await attempt('popup', () => (window.open('APP/') ? 'opened' : Promise.reject()));
    await attempt('evaluate', () => (0, eval)('1'));
    await attempt('top', () => { top.location.href = 'about:blank#moved'; return 'moved'; });
    await attempt('worker', () => new Promise((yes, no) => { const w = new Worker(URL.createObjectURL(new Blob(['postMessage(1)']))); w.onmessage = () => yes('ran'); w.onerror = no; }));
    parent.postMessage({ tag: 'evora-code', type: 'picture', data: 'data:image/png;base64,AAAA' }, '*');
    parent.postMessage({ tag: 'evora-plugin', type: 'call', method: 'getDocument' }, '*');
    document.body.textContent = JSON.stringify(out);
  })();`;

test('code cannot reach the app, its data or the internet', async ({ page }) => {
  const errors = await newFile(page);
  await add(page, { html: 'waiting', js: HOSTILE.replaceAll('APP', new URL(page.url()).origin) });
  const address = page.url();
  await button(page, 'Run Code').click();
  const body = page.frameLocator('iframe[title="Code"]').locator('body');
  await expect(body).toContainText('worker');
  const out = JSON.parse((await body.textContent()) ?? '{}') as Record<string, string>;
  expect(out.origin).toBe('null');
  for (const [name, value] of Object.entries(out)) if (name !== 'origin') expect(value, name).toBe('refused');
  expect(page.url()).toBe(address);
  await expect(layer(page, 'Code')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a prototype shows the picture until Run is pressed, and a website runs the code in a frame of its own', async ({ page, context }) => {
  await newFile(page);
  // On a frame, so that it is part of the prototype.
  await canvas(page).focus();
  await page.keyboard.press('f');
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('no canvas');
  await page.mouse.move(box.x + 40, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 40, box.y + box.height - 90, { steps: 5 });
  await page.mouse.up();
  await add(page, { html: '<button>Go</button>', js: "document.querySelector('button').addEventListener('click', (event) => { event.target.textContent = 'Gone'; });" });
  await expect(layer(page, 'Code')).toHaveAttribute('aria-level', '2');

  await button(page, 'Present prototype').click();
  await expect(button(page, 'Run Code')).toBeVisible();
  await expect(page.locator('iframe')).toHaveCount(0);
  await button(page, 'Run Code').click();
  const live = page.frameLocator('iframe[title="Code"]');
  // Chrome passes over clicks in a frame that has only just appeared.
  await expect(async () => {
    await live.getByRole('button').click();
    await expect(live.getByRole('button')).toHaveText('Gone', { timeout: 300 });
  }).toPass();
  await button(page, 'Back to the editor').click();
  await expect(canvas(page)).toBeVisible();

  await menu(page, 'File', 'Publish as website…');
  const preview = page.locator('iframe[title="Website preview"]');
  await expect(preview).toBeVisible();
  const html = (await preview.getAttribute('srcdoc')) as string;
  const site = await context.newPage();
  await site.route('http://site.test/', (route) => route.fulfill({ contentType: 'text/html', body: html }));
  await site.goto('http://site.test/');
  const frame = site.frameLocator('iframe[title="Code"]');
  await expect(async () => {
    await frame.getByRole('button').click();
    await expect(frame.getByRole('button')).toHaveText('Gone', { timeout: 300 });
  }).toPass();
  expect(await site.locator('iframe').getAttribute('sandbox')).toBe('allow-scripts');
});

test('code caught in an endless loop does not hold up the app', async ({ page }) => {
  await newFile(page);
  await menu(page, 'File', 'Add code layer…');
  await write(page, 'JavaScript', 'while (true) {}');
  await button(dialog(page), 'Run').click();
  await write(page, 'JavaScript', 'while (true) { }');
  await button(dialog(page), 'Stop').click();
  // Its picture cannot be made; the code is kept all the same.
  await button(dialog(page), 'Add to canvas').click();
  await expect(dialog(page)).toHaveCount(0, { timeout: 20_000 });
  await expect(layer(page, 'Code')).toBeVisible();
  await button(page, 'Run Code').click();
  await button(page, 'Stop Code').click();
  await expect(page.locator('iframe')).toHaveCount(0);
});
