import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { freePort } from './free-port';

/**
 * The desktop app (Phase 10), launched with Electron on the built app
 * (`npm run desktop:build`, then `npm run e2e:desktop`). Each test has its
 * own data folder. Native dialogs cannot be clicked by a test, so the Save
 * dialog and the close question are answered by replacing Electron's `dialog`
 * functions in the main process (the app calls them as usual); everything in
 * the window is real input.
 */

test.skip(!process.env.EVORA_DESKTOP_E2E, 'The desktop app has its own configuration: npm run e2e:desktop');

const ROOT = resolve(process.cwd());
const MAIN = join(ROOT, 'dist-electron', 'electron', 'main.js');

const folders: string[] = [];
function tempFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), 'evora-desktop-'));
  folders.push(folder);
  return folder;
}

/** Apps a test launched and has not closed (it failed before its end). */
const open = new Set<ElectronApplication>();

/**
 * Closes an app a test left open, before its folders are deleted: a window still open on a
 * deleted folder would otherwise be asked to save there as it closes. Questions on closing are
 * answered "Don't save" (no dialog on the screen); an app that does not close is ended.
 */
async function closeLeftOpen(app: ElectronApplication): Promise<void> {
  const pid = app.process()?.pid;
  try {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({ response: 1, checkboxChecked: false })) as typeof dialog.showMessageBox;
    });
  } catch {
    // It has already gone.
  }
  const closed = await Promise.race([app.close().then(() => true, () => true), new Promise<boolean>((done) => setTimeout(() => done(false), 20_000))]);
  if (!closed && pid !== undefined) {
    // The app and what it started (a team server).
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(pid, 'SIGKILL');
    } catch {
      // It has gone by now.
    }
  }
}

test.afterEach(async () => {
  for (const app of [...open]) await closeLeftOpen(app);
  open.clear();
});

test.afterAll(() => {
  for (const folder of folders) {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {
      // A file still held by a closing app; the system cleans its temporary folder.
    }
  }
});

interface Launched {
  app: ElectronApplication;
  page: Page;
  errors: string[];
}

async function launch(userData: string, files: string[] = []): Promise<Launched> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined && name !== 'EVORA_DEV_URL' && name !== 'ELECTRON_RUN_AS_NODE') env[name] = value;
  // Starting Electron can take long on a busy machine.
  const app = await electron.launch({ args: [MAIN, ...files], cwd: ROOT, env: { ...env, EVORA_USER_DATA: userData }, timeout: 180_000 });
  open.add(app);
  app.on('close', () => open.delete(app));
  const page = await app.firstWindow({ timeout: 180_000 });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    // A failed request to /api (no collaboration server) is logged by the browser itself; it is not the app's error.
    if (message.type() === 'error' && !/status of 50[23]/.test(message.text())) errors.push(message.text());
  });
  return { app, page, errors };
}

/** Where macOS has the settings and About: in the app's own menu, the first one. */
const MAC = process.platform === 'darwin';
const settingsMenu = MAC ? 'Evora' : 'File';

/** Chooses a native menu item, as a click on it does. */
async function menuClick(app: ElectronApplication, menu: string, label: string): Promise<void> {
  await app.evaluate(({ Menu }, [menuLabel, itemLabel]) => {
    const top = Menu.getApplicationMenu()?.items.find((item) => item.label === menuLabel);
    const item = top?.submenu?.items.find((entry) => entry.label === itemLabel);
    if (!item) throw new Error(`No menu item ${menuLabel} ▸ ${itemLabel}`);
    item.click();
  }, [menu, label] as const);
}

/** The Save dialog answers with this path from now on. */
async function answerSaveWith(app: ElectronApplication, path: string): Promise<void> {
  await app.evaluate(({ dialog }, target) => {
    const record = globalThis as unknown as { saveDialogs?: number; saveTitles?: string[] };
    record.saveDialogs = 0;
    record.saveTitles = [];
    dialog.showSaveDialog = (async (...args: unknown[]) => {
      record.saveDialogs = (record.saveDialogs ?? 0) + 1;
      record.saveTitles?.push(String((args[args.length - 1] as { title?: string }).title ?? ''));
      return { canceled: false, filePath: target };
    }) as typeof dialog.showSaveDialog;
  }, path);
}

const saveDialogsShown = (app: ElectronApplication): Promise<number> => app.evaluate(() => (globalThis as unknown as { saveDialogs?: number }).saveDialogs ?? 0);
const saveDialogTitles = (app: ElectronApplication): Promise<string[]> => app.evaluate(() => (globalThis as unknown as { saveTitles?: string[] }).saveTitles ?? []);
const windowTitle = (app: ElectronApplication): Promise<string> => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getTitle() ?? '');

const canvas = (page: Page): Locator => page.getByRole('application', { name: 'Design canvas' });
const layer = (page: Page, name: string): Locator => page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem', { name, exact: true });
const field = (page: Page, label: string): Locator => page.getByRole('textbox', { name: label, exact: true });

async function drawRectangle(page: Page): Promise<void> {
  await canvas(page).focus();
  await page.keyboard.press('r');
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('canvas not visible');
  await page.mouse.move(box.x + 200, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 260, box.y + 250, { steps: 4 });
  await page.mouse.move(box.x + 320, box.y + 300, { steps: 4 });
  await page.mouse.up();
  await expect(layer(page, 'Rectangle 1')).toBeVisible();
}

async function newFile(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'New design file' }).click();
  await expect(canvas(page)).toBeVisible();
}

/** The document of a saved .evora file, without what differs between two saves of the same thing (its ID and times). */
/** Where "Rectangle 1" is across, in a saved .evora file. */
function rectangleX(path: string): number | undefined {
  const file = JSON.parse(readFileSync(path, 'utf8')) as { document: { nodes: Record<string, { name?: string; x?: number }> } };
  return Object.values(file.document.nodes).find((node) => node.name === 'Rectangle 1')?.x;
}

function documentOf(path: string): unknown {
  const file = JSON.parse(readFileSync(path, 'utf8')) as { document: Record<string, unknown>; assetData?: unknown };
  const { id: _id, ...rest } = file.document;
  return { document: rest, assetData: file.assetData ?? null };
}

test('opens offline with the file browser; app://evora serves the app and keeps navigation inside it', async () => {
  const { app, page, errors } = await launch(tempFolder());
  await expect(page.getByRole('button', { name: 'New design file' })).toBeVisible();
  expect(page.url()).toMatch(/^app:\/\/evora\//);
  // The window is shown (also when 'ready-to-show' does not come), here without taking the focus.
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? false)).toBe(true);

  // Everything the page loads comes from the app itself: nothing from the network. The first load
  // was over before the test could listen (and Resource Timing does not list app:// loads), so the
  // requests of a reload are the ones looked at.
  const loaded: string[] = [];
  page.on('request', (request) => loaded.push(request.url()));
  await page.reload();
  await expect(page.getByRole('button', { name: 'New design file' })).toBeVisible();
  expect(loaded.some((url) => /^app:\/\/evora\/assets\/.+\.js$/.test(url))).toBe(true);
  for (const url of loaded) expect(url).toMatch(/^(app:\/\/evora\/|data:|blob:)/);

  // The page is isolated: no Node, the bridge only.
  expect(await page.evaluate(() => [typeof (globalThis as { require?: unknown }).require, typeof (globalThis as { process?: unknown }).process, typeof (window as { evoraDesktop?: unknown }).evoraDesktop])).toEqual(['undefined', 'undefined', 'object']);

  // The protocol: a strict policy on the page, nothing outside the app's folder, /api answered without a server.
  expect(errors).toEqual([]);
  const served = await page.evaluate(async () => {
    const index = await fetch('/');
    const outside = await fetch('/%2e%2e/package.json');
    const api = await fetch('/api/health');
    return { csp: index.headers.get('content-security-policy'), outside: outside.status, api: api.status, apiBody: await api.json() };
  });
  expect(served.csp).toContain("default-src 'self'");
  expect(served.csp).toContain("object-src 'none'");
  expect(served.outside).toBe(404);
  expect(served.api).toBe(503);
  expect(String(served.apiBody.error)).toContain('No collaboration server');

  // Leaving the app: web links go to the system's browser, the window stays.
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as unknown as { opened: string[] }).opened = opened;
    shell.openExternal = (async (url: string) => {
      opened.push(url);
    }) as typeof shell.openExternal;
  });
  expect(await page.evaluate(() => window.open('https://example.org/popup') === null)).toBe(true);
  await page.evaluate(() => {
    window.location.href = 'https://example.org/away';
  });
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)).toEqual(['https://example.org/popup', 'https://example.org/away']);
  expect(page.url()).toMatch(/^app:\/\/evora\//);
  // The page is still there, whole. (Read with evaluate: Playwright keeps waiting for the navigation the app cancelled to
  // finish, so its locators would wait for good.)
  expect(
    await page.evaluate(() => ({
      url: location.href,
      ready: document.readyState,
      home: [...document.querySelectorAll('button')].some((button) => button.textContent?.includes('New design file')),
    })),
  ).toEqual({ url: expect.stringMatching(/^app:\/\/evora\//), ready: 'complete', home: true });
  // The one error is the browser's log of the 404 asked for above (the file outside the app's folder).
  expect(errors).toEqual(['Failed to load resource: the server responded with a status of 404 (Not Found)']);
  await app.close();
});

test('signing in without a team server offers to set one up', async () => {
  const { app, page, errors } = await launch(tempFolder());
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('dialog', { name: 'Work with your team' }).getByRole('button', { name: 'Set up a team server' }).click();
  await expect(page.getByRole('dialog', { name: 'Collaboration' }).getByRole('button', { name: 'Start the server' })).toBeVisible();
  expect(errors).toEqual([]);
  await app.close();
});

test('Save writes a .evora file that opens again identically, from the command line; unsaved changes are asked about', async () => {
  const folder = tempFolder();
  const first = join(folder, 'First.evora');
  const second = join(folder, 'Second.evora');

  const one = await launch(tempFolder());
  await newFile(one.page);
  await drawRectangle(one.page);
  await expect(field(one.page, 'X position')).toHaveValue(/.+/);
  const x = Number(await field(one.page, 'X position').inputValue());

  // File ▸ Save as… writes the file, and the window is named after it.
  await answerSaveWith(one.app, first);
  await menuClick(one.app, 'File', 'Save as…');
  await expect.poll(() => existsSync(first)).toBe(true);
  await expect.poll(() => windowTitle(one.app)).toBe('Untitled — Evora');

  // A change: the title says so; the editor's own shortcuts still work under the native menus (Ctrl+Z).
  await canvas(one.page).focus();
  await one.page.keyboard.press('ArrowRight');
  await expect(field(one.page, 'X position')).toHaveValue(String(x + 1));
  await expect.poll(() => windowTitle(one.app)).toBe('• Untitled — Evora');
  await one.page.keyboard.press('Control+z');
  await expect(field(one.page, 'X position')).toHaveValue(String(x));
  await expect.poll(() => windowTitle(one.app)).toBe('Untitled — Evora');
  await one.page.keyboard.press('ArrowRight');
  await one.page.keyboard.press('ArrowRight');
  await expect(field(one.page, 'X position')).toHaveValue(String(x + 2));

  // While it has unsaved changes a recovery copy is kept; Ctrl+S saves in place (no dialog) and lets it go.
  const userData = (await one.app.evaluate(({ app }) => app.getPath('userData'))) as string;
  const recovery = join(userData, 'recovery');
  await expect.poll(() => (existsSync(recovery) ? readdirSync(recovery).length : 0), { timeout: 15_000 }).toBe(1);
  const dialogsBefore = await saveDialogsShown(one.app);
  await one.page.keyboard.press('Control+s');
  await expect.poll(() => windowTitle(one.app)).toBe('Untitled — Evora');
  expect(await saveDialogsShown(one.app)).toBe(dialogsBefore);
  await expect.poll(() => readdirSync(recovery).length).toBe(0);
  const saved = JSON.parse(readFileSync(first, 'utf8')) as { format: string; document: { name: string } };
  expect(saved.format).toBe('evora');

  // Closing with unsaved changes asks: "Cancel" keeps the window, "Don't save" closes it.
  await one.page.keyboard.press('ArrowDown');
  await expect.poll(() => windowTitle(one.app)).toBe('• Untitled — Evora');
  const answerCloseWith = (response: number): Promise<void> =>
    one.app.evaluate(({ dialog }, answer) => {
      const record = globalThis as unknown as { asked?: string[] };
      record.asked ??= [];
      dialog.showMessageBox = (async (...args: unknown[]) => {
        const options = args[args.length - 1] as { message: string };
        record.asked?.push(options.message);
        return { response: answer, checkboxChecked: false };
      }) as typeof dialog.showMessageBox;
    }, response);
  const asked = (): Promise<string[]> => one.app.evaluate(() => (globalThis as unknown as { asked?: string[] }).asked ?? []);
  const closeWindow = (): Promise<void> => one.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
  await answerCloseWith(2);
  await closeWindow();
  await expect.poll(asked).toEqual(['Save the changes to “First.evora” before closing?']);
  // Cancelled: the window and its changes stay; it can be closed again.
  await expect.poll(() => windowTitle(one.app)).toBe('• Untitled — Evora');
  await expect(canvas(one.page)).toBeVisible();
  await answerCloseWith(1);
  const closed = MAC ? null : one.app.waitForEvent('close');
  await closeWindow();
  if (closed) await closed;
  else {
    // On a Mac the app stays when its last window closes.
    await expect.poll(() => one.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0);
    await one.app.close();
  }
  expect(one.errors).toEqual([]);

  // The saved file, given on the command line of a new launch (a fresh data folder: nothing of it in the library), opens.
  const two = await launch(tempFolder(), [first]);
  await expect(layer(two.page, 'Rectangle 1')).toBeVisible();
  await layer(two.page, 'Rectangle 1').click();
  await expect(field(two.page, 'X position')).toHaveValue(String(x + 2));
  await expect.poll(() => windowTitle(two.app)).toBe('Untitled — Evora');
  await answerSaveWith(two.app, second);
  await menuClick(two.app, 'File', 'Save as…');
  await expect.poll(() => existsSync(second)).toBe(true);
  expect(documentOf(second)).toEqual(documentOf(first));
  expect(two.errors).toEqual([]);
  await two.app.close();
});

test('Save asks where to save when the folder of the open file was deleted, and writes it there', async () => {
  const gone = tempFolder();
  const original = join(gone, 'Gone.evora');
  const elsewhere = join(tempFolder(), 'Moved.evora');

  // A .evora file in a folder of its own.
  const one = await launch(tempFolder());
  await newFile(one.page);
  await drawRectangle(one.page);
  await answerSaveWith(one.app, original);
  await menuClick(one.app, 'File', 'Save as…');
  await expect.poll(() => existsSync(original)).toBe(true);
  await expect.poll(() => windowTitle(one.app)).toBe('Untitled — Evora');
  await one.app.close();

  // Opened from disk (the command line), then its folder is deleted while it is open.
  const two = await launch(tempFolder(), [original]);
  await expect(layer(two.page, 'Rectangle 1')).toBeVisible();
  await layer(two.page, 'Rectangle 1').click();
  await expect.poll(() => windowTitle(two.app)).toBe('Untitled — Evora');
  const x = Number(await field(two.page, 'X position').inputValue());
  rmSync(gone, { recursive: true, force: true });
  expect(existsSync(gone)).toBe(false);
  await canvas(two.page).focus();
  await two.page.keyboard.press('ArrowRight');
  await expect.poll(() => windowTitle(two.app)).toBe('• Untitled — Evora');

  // Save (Ctrl+S) cannot write it in place: it asks where, saying why, and writes it there.
  await answerSaveWith(two.app, elsewhere);
  await two.page.keyboard.press('Control+s');
  await expect.poll(() => existsSync(elsewhere)).toBe(true);
  await expect.poll(() => windowTitle(two.app)).toBe('Untitled — Evora');
  expect(await saveDialogsShown(two.app)).toBe(1);
  const [title] = await saveDialogTitles(two.app);
  expect(title).toContain('The folder of “Gone.evora”');
  expect(title).toContain('no longer exists');
  await expect(two.page.getByRole('dialog', { name: 'The file could not be saved.' })).toHaveCount(0);
  expect((JSON.parse(readFileSync(elsewhere, 'utf8')) as { format: string }).format).toBe('evora');
  expect(rectangleX(elsewhere)).toBe(x + 1);
  expect(existsSync(gone)).toBe(false);

  // The file is now linked to its new place: the next Save writes there without asking.
  await two.page.keyboard.press('ArrowRight');
  await expect.poll(() => windowTitle(two.app)).toBe('• Untitled — Evora');
  await two.page.keyboard.press('Control+s');
  await expect.poll(() => windowTitle(two.app)).toBe('Untitled — Evora');
  expect(await saveDialogsShown(two.app)).toBe(1);
  expect(rectangleX(elsewhere)).toBe(x + 2);
  expect(two.errors).toEqual([]);
  await two.app.close();
});

test('a renderer that crashes is reloaded with the open file', async () => {
  const { app, page } = await launch(tempFolder());
  await newFile(page);
  await drawRectangle(page);
  await expect(page.getByRole('navigation', { name: 'Pages and layers' }).getByRole('status')).toHaveText('Saved');
  const fileHash = await page.evaluate(() => location.hash);
  expect(fileHash).toMatch(/^#\/file\//);
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = (async () => ({ response: 0, checkboxChecked: false })) as typeof dialog.showMessageBox;
  });
  const crashed = page.waitForEvent('crash');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.forcefullyCrashRenderer());
  await crashed;
  // "Reload" was chosen: the same file opens again from what was saved automatically. Playwright keeps
  // its page as crashed for good ("Target crashed") although the window's new renderer runs, so the
  // reloaded page is read through the window itself.
  const reloaded = (): Promise<{ hash: string; layers: string[] } | null> =>
    app.evaluate(async ({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0]?.webContents;
      if (!contents || contents.isCrashed() || contents.isLoading()) return null;
      return (await contents.executeJavaScript(
        `({ hash: location.hash, layers: [...document.querySelectorAll('[role="tree"][aria-label="Layers"] [role="treeitem"]')].map((item) => (item.getAttribute('aria-label') || item.textContent || '').trim()) })`,
      )) as { hash: string; layers: string[] };
    });
  await expect.poll(async () => (await reloaded())?.layers ?? [], { timeout: 30_000 }).toContain('Rectangle 1');
  expect((await reloaded())?.hash).toBe(fileHash);
  await app.close();
});

test('a plugin from plugins/examples runs in its sandboxed frame', async () => {
  const { app, page, errors } = await launch(tempFolder());
  await newFile(page);
  await drawRectangle(page);
  await field(page, 'X position').fill('-197');
  await field(page, 'X position').press('Enter');

  await page.getByRole('button', { name: 'Main menu' }).click();
  await page.getByRole('menuitem', { name: 'Plugins', exact: true }).click();
  await page.getByRole('menu', { name: 'Plugins', exact: true }).getByRole('menuitem', { name: 'Manage plugins…' }).click();
  const manager = page.getByRole('dialog', { name: 'Plugins and widgets' });
  const chooser = page.waitForEvent('filechooser');
  await manager.getByRole('button', { name: 'Install from file…' }).click();
  await (await chooser).setFiles(join(ROOT, 'plugins', 'examples', 'tidy-up.evora-plugin'));
  const prompt = page.getByRole('dialog', { name: 'Install plugin' });
  await prompt.getByRole('button', { name: 'Install', exact: true }).click();
  await manager.getByRole('button', { name: 'Close' }).click();

  await layer(page, 'Rectangle 1').click();
  await page.getByRole('button', { name: 'Main menu' }).click();
  await page.getByRole('menuitem', { name: 'Plugins', exact: true }).click();
  await page.getByRole('menu', { name: 'Plugins', exact: true }).getByRole('menuitem', { name: 'Tidy up' }).click();
  await page.getByRole('menu', { name: 'Tidy up' }).getByRole('menuitem', { name: 'Snap to the 8 px grid' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Snapped 1 layer to the 8 px grid.' })).toBeVisible();
  await expect(field(page, 'X position')).toHaveValue('-200');
  expect(errors).toEqual([]);
  await app.close();
});

test('"Host a team server" starts the collaboration server, which answers /api/health, also through the app', async () => {
  const port = await freePort();
  const { app, page } = await launch(tempFolder());
  await expect(page.getByRole('button', { name: 'New design file' })).toBeVisible();
  try {
    await menuClick(app, settingsMenu, 'Collaboration…');
    const dialog = page.getByRole('dialog', { name: 'Collaboration' });
    await dialog.getByRole('textbox', { name: 'Port' }).fill(String(port));
    // "Use it in this app" is on: once the server runs, the window saves and reloads (its security policy names the server).
    const reloaded = page.waitForEvent('load', { timeout: 60_000 });
    await dialog.getByRole('button', { name: 'Start the server' }).click();
    await reloaded;

    // Others reach it on the network; here, at this computer's own address.
    const health = (await (await fetch(`http://127.0.0.1:${port}/api/health`)).json()) as { ok: boolean };
    expect(health.ok).toBe(true);
    // It serves the app too, for people with only a browser.
    expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toContain('<div id="root">');

    // The reloaded window's /api reaches that server.
    await expect(page.getByRole('button', { name: 'New design file' })).toBeVisible();
    await expect
      .poll(async () => {
        try {
          return await page.evaluate(async () => (await fetch('/api/health')).status);
        } catch {
          return 0;
        }
      }, { timeout: 20_000 })
      .toBe(200);

    await menuClick(app, settingsMenu, 'Collaboration…');
    // The dialog that started it went with the reload, sometimes before it could say so.
    await expect(page.getByRole('status', { name: 'Team server' })).toContainText(`Running on port ${port}`);
    await page.getByRole('dialog', { name: 'Collaboration' }).getByRole('button', { name: 'Stop the server' }).click();
    await expect(page.getByRole('status', { name: 'Team server' })).toContainText('Not running');
    await expect.poll(async () => fetch(`http://127.0.0.1:${port}/api/health`).then(() => 'up', () => 'down')).toBe('down');
  } finally {
    await app.close();
  }
  // Quitting stops it in any case.
  await expect.poll(async () => fetch(`http://127.0.0.1:${port}/api/health`).then(() => 'up', () => 'down')).toBe('down');
});

test('the presenter view of a slide show opens in a window of its own, without the bridge, and closes with the show’s window', async () => {
  const { app, page, errors } = await launch(tempFolder());
  await page.getByRole('button', { name: 'New file of another kind' }).click();
  await page.getByRole('menuitem', { name: 'Slides', exact: true }).click();
  await page.getByRole('textbox', { name: 'Speaker notes' }).fill('Thank the hosts');
  await page.getByRole('button', { name: 'New slide', exact: true }).click();
  await expect(page.getByRole('listbox', { name: 'Slides' }).getByRole('option')).toHaveCount(2);
  await page.getByRole('listbox', { name: 'Slides' }).getByRole('option').first().click();
  await page.getByRole('button', { name: 'Present prototype', exact: true }).click();
  await expect(page.getByRole('application', { name: 'Slide show' })).toBeVisible();
  const opening = app.waitForEvent('window');
  await page.getByRole('button', { name: 'Presenter view' }).click();
  const presenter = await opening;
  await expect(presenter.getByRole('region', { name: 'Speaker notes' })).toContainText('Thank the hosts');
  await presenter.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Current slide' })).toHaveText('Slide 2 of 2: Slide 2');
  expect(await presenter.evaluate(() => 'evoraDesktop' in window)).toBe(false);
  expect(await page.evaluate(() => 'evoraDesktop' in window)).toBe(true);
  // Any other window is still refused.
  expect(await page.evaluate(() => window.open(`${location.origin}/#/`) === null)).toBe(true);
  const gone = presenter.waitForEvent('close');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => !window.webContents.getURL().includes('presenter='))?.close());
  await gone;
  expect(errors).toEqual([]);
});

test('another language: the native menus and dialogs follow the one chosen in the window, also at the next start', async () => {
  const data = tempFolder();
  const menuLabels = (app: ElectronApplication): Promise<string[]> => app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.map((item) => item.label) ?? []);
  const first = await launch(data);
  await expect(first.page.getByRole('button', { name: 'New design file' })).toBeVisible();
  expect(await menuLabels(first.app)).toContain('File');
  await menuClick(first.app, 'View', 'Language…');
  await first.page.getByRole('radio', { name: 'Deutsch' }).check();
  await first.page.getByRole('button', { name: 'Change language' }).click();
  await expect(first.page.getByRole('button', { name: 'Neue Designdatei' })).toBeVisible();
  await expect.poll(() => menuLabels(first.app)).toEqual(expect.arrayContaining(['Datei', 'Bearbeiten', 'Ansicht', 'Hilfe']));
  // A menu item still runs its command, and a system dialog has the words too.
  await first.app.evaluate(({ dialog }) => {
    dialog.showMessageBox = (async (...args: unknown[]) => {
      (globalThis as unknown as { asked: unknown }).asked = args[args.length - 1];
      return { response: 0, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
  });
  if (MAC) {
    // About is the system's own window there; its menu item is translated all the same.
    const items = await first.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items[0]?.submenu?.items.map((item) => item.label) ?? []);
    expect(items).toContain('Über Evora');
  } else {
    await menuClick(first.app, 'Hilfe', 'Über Evora');
    expect(await first.app.evaluate(() => (globalThis as unknown as { asked: { detail: string } }).asked.detail)).toContain('MIT-Lizenz');
  }
  expect(first.errors).toEqual([]);
  await first.app.close();

  const second = await launch(data);
  await expect(second.page.getByRole('button', { name: 'Neue Designdatei' })).toBeVisible();
  expect(await menuLabels(second.app)).toContain('Datei');
  await second.app.close();
});
