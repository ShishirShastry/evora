import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { readZip } from '../src/core/files/zip';
import { freePort } from './free-port';
import { button, canvas, click, drag, draw, layer, set } from './v11-helpers';

/**
 * Features the browser tests cover in full, tried once in the desktop app
 * (`npm run desktop:build`, then `npm run e2e:desktop`), where the pages come
 * from app://evora/, a stricter content policy applies, links open in the
 * system's browser and files are saved by the system.
 */

test.skip(!process.env.EVORA_DESKTOP_E2E, 'The desktop app has its own configuration: npm run e2e:desktop');

const MAIN = join(resolve(process.cwd()), 'dist-electron', 'electron', 'main.js');

let folder: string;
let app: ElectronApplication;
let page: Page;
let errors: string[];

test.beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'evora-desktop-features-'));
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined && name !== 'EVORA_DEV_URL' && name !== 'ELECTRON_RUN_AS_NODE') env[name] = value;
  app = await electron.launch({ args: ['--use-fake-device-for-media-stream', MAIN], cwd: process.cwd(), env: { ...env, EVORA_USER_DATA: join(folder, 'data') }, timeout: 180_000 });
  // Nobody is there to answer the system's dialogs: closing never saves, and links are noted instead of opened.
  await app.evaluate(({ dialog, shell }) => {
    dialog.showMessageBox = (async () => ({ response: 1, checkboxChecked: false })) as typeof dialog.showMessageBox;
    const opened = ((globalThis as unknown as { opened: string[] }).opened = []) as string[];
    shell.openExternal = (async (url: string) => void opened.push(url)) as typeof shell.openExternal;
  });
  page = await app.firstWindow({ timeout: 180_000 });
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await expect(button(page, 'New design file')).toBeVisible({ timeout: 60_000 });
});

test.afterEach(async () => {
  await app.close();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const opened = (): Promise<string[]> => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened);

/** Chooses a native menu item, as a click on it does. */
async function nativeMenu(menuLabel: string, itemLabel: string): Promise<void> {
  await app.evaluate(({ Menu }, [top, label]) => {
    const item = Menu.getApplicationMenu()?.items.find((each) => each.label === top)?.submenu?.items.find((each) => each.label === label);
    if (!item) throw new Error(`No menu item ${top} ▸ ${label}`);
    item.click();
  }, [menuLabel, itemLabel] as const);
}

/** The next file the app saves goes to this path, without the system's dialog. */
async function saveNextTo(path: string): Promise<void> {
  await app.evaluate(({ session }, target) => {
    session.defaultSession.once('will-download', (_event, item) => item.setSavePath(target));
  }, path);
}

async function newDesign(): Promise<void> {
  await button(page, 'New design file').click();
  await expect(canvas(page)).toBeVisible();
}

test('a code layer is written, shows its picture and runs, apart from the app', async () => {
  await newDesign();
  await nativeMenu('File', 'Add code layer…');
  const dialog = page.getByRole('dialog', { name: 'Add code layer' });
  const parts = {
    HTML: '<p id="text">still</p>',
    CSS: 'body { background: rgb(0, 128, 0); }',
    JavaScript: `const tried = [];
      try { tried.push(typeof parent.evoraDesktop); } catch { tried.push('refused'); }
      tried.push(typeof window.evoraDesktop);
      fetch('app://evora/index.html').then(() => 'read', () => 'refused').then((app) => {
        document.querySelector('#text').textContent = [...tried, app].join(' ');
      });`,
  };
  for (const [name, text] of Object.entries(parts)) {
    await dialog.getByRole('tab', { name }).click();
    await dialog.getByRole('textbox', { name }).fill(text);
  }
  await button(dialog, 'Add to canvas').click();
  await expect(dialog).toHaveCount(0, { timeout: 20_000 });
  await expect(layer(page, 'Code')).toHaveAttribute('aria-selected', 'true');
  // A picture was made of it: an image fill.
  await expect(page.getByRole('region', { name: 'Fill', exact: true })).toContainText(/image/i);

  await button(page, 'Run Code').click();
  const live = page.frameLocator('iframe[title="Code"]');
  await expect(live.locator('body')).toHaveCSS('background-color', 'rgb(0, 128, 0)');
  // Neither the desktop bridge nor the app's files are within its reach.
  await expect(live.locator('#text')).toHaveText('refused undefined refused');
  expect(errors).toEqual([]);
});

test('a website is previewed, saved as a ZIP archive, and published on a team server hosted by the app', async () => {
  await newDesign();
  await draw(page, 'f', [100, 100], [500, 300]);
  await set(page, 'Fill 1 colour hex', 'FF0000');
  await nativeMenu('File', 'Publish as website…');
  const dialog = page.getByRole('dialog', { name: 'Publish as website' });
  await expect(dialog.frameLocator('iframe[title="Website preview"]').locator('body')).toBeAttached();
  const zip = join(folder, 'site.zip');
  await saveNextTo(zip);
  await button(dialog, 'Download ZIP').click();
  await expect.poll(() => existsSync(zip) && readFileSync(zip).length > 0).toBe(true);
  const names = async (): Promise<string[]> => {
    try {
      return (await readZip(new Uint8Array(readFileSync(zip)), async (bytes) => inflateRawSync(bytes))).map((entry) => entry.name).sort();
    } catch {
      return []; // not all written yet
    }
  };
  await expect.poll(names).toEqual(['index.html', 'style.css']);
  await button(dialog, 'Close').first().click();
  await expect(dialog).toHaveCount(0);
  await button(page, 'Back to home').click();

  // The team server, and an account on it.
  // In the app's own menu on a Mac.
  await nativeMenu(process.platform === 'darwin' ? 'Evora' : 'File', 'Collaboration…');
  const hosting = page.getByRole('dialog', { name: 'Collaboration' });
  const port = await freePort();
  await hosting.getByRole('textbox', { name: 'Port' }).fill(String(port));
  const reloaded = page.waitForEvent('load', { timeout: 60_000 });
  await button(hosting, 'Start the server').click();
  await reloaded;
  const server = `http://127.0.0.1:${port}`;
  const made = await fetch(`${server}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'wren@example.com', name: 'Wren', password: 'correct horse battery' }),
  });
  expect(made.ok).toBe(true);
  await page.evaluate((account) => localStorage.setItem('evora:account', account), await made.text());
  await page.reload();
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: /^Wren's workspace/ }).click();
  await button(page, 'New shared file').click();
  await expect(canvas(page)).toBeVisible();
  await draw(page, 'f', [100, 100], [500, 300]);
  await set(page, 'Fill 1 colour hex', '00FF00');

  await nativeMenu('File', 'Publish as website…');
  await dialog.getByLabel('Website address').fill('wren');
  await button(dialog, 'Publish').click();
  await expect(dialog.getByRole('status')).toHaveText('The website is published.');
  // The link is the server's address, opened in the system's browser.
  const link = dialog.getByRole('link', { name: /\/site\/wren\/$/ });
  await link.click();
  await expect.poll(opened).toHaveLength(1);
  const [address] = await opened();
  expect(address).toMatch(new RegExp(`^http://[^/]+:${port}/site/wren/$`));
  const site = await fetch(address as string);
  expect(site.status).toBe(200);
  expect(await site.text()).toContain('<title>');
  expect(errors).toEqual([]);
});

test('a whiteboard with notes and a connector is saved to a file that opens as a whiteboard again', async () => {
  await button(page, 'New file of another kind').click();
  await page.getByRole('menuitem', { name: 'Whiteboard' }).click();
  const tool = (name: string) => page.getByRole('toolbar', { name: 'Tools', exact: true }).getByRole('button', { name, exact: true });
  await expect(tool('Sticky note')).toBeVisible();
  // One below the other: GitHub's Windows machines have a small screen, and so a narrow canvas.
  for (const [key, at, text] of [['s', [200, 150], 'Collect ideas'], ['r', [200, 420], 'Decide']] as const) {
    await canvas(page).focus();
    await page.keyboard.press(key);
    await click(page, [at[0], at[1]]);
    await page.keyboard.type(text);
    await page.keyboard.press('Escape');
    await expect(layer(page, text)).toBeVisible();
  }
  await canvas(page).focus();
  await page.keyboard.press('x');
  await drag(page, [150, 110], [200, 400]);
  await expect(layer(page, 'Connector')).toBeVisible();

  const file = join(folder, 'Ideas.evora');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: target })) as typeof dialog.showSaveDialog;
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [target] })) as typeof dialog.showOpenDialog;
  }, file);
  await nativeMenu('File', 'Save as…');
  await expect.poll(() => existsSync(file)).toBe(true);
  await button(page, 'Back to home').click();
  await expect(button(page, 'New design file')).toBeVisible();
  await nativeMenu('File', 'Open…');
  await expect(layer(page, 'Collect ideas')).toBeVisible();
  await expect(layer(page, 'Connector')).toBeVisible();
  await expect(tool('Sticky note')).toBeVisible();
  await expect(tool('Frame')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the microphone is for the app itself, never the camera nor a frame in the page', async () => {
  test.skip(process.platform === 'darwin', 'macOS asks the person at the computer');
  const ask = (wanted: MediaStreamConstraints): Promise<string> =>
    page.evaluate(
      (constraints) =>
        navigator.mediaDevices.getUserMedia(constraints).then(
          (stream) => {
            for (const track of stream.getTracks()) track.stop();
            return 'given';
          },
          (error: Error) => error.name,
        ),
      wanted,
    );
  expect(await ask({ audio: true })).toBe('given');
  expect(await ask({ video: true })).toBe('NotAllowedError');
  expect(await ask({ audio: true, video: true })).toBe('NotAllowedError');
  // Code layers and plugins are shown in frames like the first; the second is of the app's own origin, and is refused all the same.
  const inFrame = (sandbox: string): Promise<string> =>
    page.evaluate(
      (flags) =>
        new Promise<string>((resolve) => {
          const frame = document.createElement('iframe');
          frame.setAttribute('sandbox', flags);
          frame.srcdoc = `<script>Promise.resolve().then(() => navigator.mediaDevices.getUserMedia({ audio: true })).then(() => 'given', (error) => error.name).then((name) => parent.postMessage({ microphone: name }, '*'))</script>`;
          window.addEventListener('message', (event) => event.source === frame.contentWindow && resolve((event.data as { microphone: string }).microphone));
          document.body.append(frame);
        }),
      sandbox,
    );
  expect(await inFrame('allow-scripts')).toMatch(/^(NotAllowed|Security)Error$/);
  expect(await inFrame('allow-scripts allow-same-origin')).toMatch(/^(NotAllowed|Security)Error$/);
});
