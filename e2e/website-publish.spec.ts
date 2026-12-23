import { readFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { readZip, writeZip } from '../src/core/files/zip';
import { button, canvas, draw, menu, newFile, set } from './v11-helpers';

/**
 * The Publish as website dialog in the real browser: choosing pages, the
 * preview, the ZIP archive, publishing a shared file on the collaboration
 * server, and what a published page can reach (nothing of the app).
 */

const RUN = Date.now().toString(36);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNg+M/wHwAEAQH/7yMK/gAAAABJRU5ErkJggg==', 'base64');

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Publish as website' });
const preview = (page: Page) => dialog(page).frameLocator('iframe[title="Website preview"]');

async function openDialog(page: Page): Promise<void> {
  await menu(page, 'File', 'Publish as website…');
  await expect(dialog(page)).toBeVisible();
}

/** Two frames, the first red, the second green. */
async function twoFrames(page: Page): Promise<void> {
  await draw(page, 'f', [100, 100], [500, 300]);
  await set(page, 'Fill 1 colour hex', 'FF0000');
  await draw(page, 'f', [550, 100], [700, 300]);
  await set(page, 'Fill 1 colour hex', '00FF00');
}

/** An account made through the API and signed in to in this browser, with a shared file of its own. */
async function sharedFile(page: Page, name: string): Promise<{ docId: string; token: string }> {
  await page.goto('/');
  const made = await page.request.post('/api/auth/signup', { data: { email: `${name.toLowerCase()}-site-${RUN}@example.com`, name, password: 'correct horse battery' } });
  const account = (await made.json()) as { token: string; user: unknown };
  await page.evaluate((value) => localStorage.setItem('evora:account', value), JSON.stringify(account));
  await page.reload();
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: new RegExp(`^${name}'s workspace`) }).click();
  await page.getByRole('button', { name: 'New shared file' }).click();
  await expect(canvas(page)).toBeVisible();
  await expect.poll(() => page.url()).toContain('#/doc/');
  return { docId: /#\/doc\/([0-9A-Za-z_-]+)/.exec(page.url())?.[1] ?? '', token: account.token };
}

test('chooses pages, previews them and saves a ZIP archive that works on its own', async ({ page }) => {
  const errors = await newFile(page);
  await twoFrames(page);
  await openDialog(page);
  const site = dialog(page);
  await expect(site.getByRole('group')).toHaveCount(2);
  await expect(preview(page).locator('main, body').first()).toBeAttached();

  // The two frames become one page that suits both widths, in one undo step.
  await site.getByLabel('Page for Frame 2').selectOption({ label: 'Frame 1' });
  await expect(site.getByRole('group')).toHaveCount(1);
  await expect(site.getByLabel('Width to preview').getByRole('option')).toHaveText(['150 px', '400 px']);
  await site.getByLabel('Page for Frame 2').selectOption({ label: 'New page' });
  await expect(site.getByRole('group')).toHaveCount(2);

  await site.getByLabel('Website title').fill('My <b>site</b>');
  await site.getByLabel('Page address').fill('Über uns!');
  await site.getByLabel('Page address').press('Enter');
  await expect(site.getByLabel('Page address')).toHaveValue('uber-uns');
  await site.getByLabel('Page address').fill('index');
  await site.getByLabel('Page address').press('Enter');
  await expect(site.getByLabel('Page address')).toHaveValue('index-2');
  await site.getByLabel('Page address').fill('contact');
  await site.getByRole('button', { name: 'Make home page' }).click();
  await expect(site.getByRole('group').first().getByLabel('Page title')).toHaveValue('Frame 2');
  await site.getByLabel('Page for Frame 1').selectOption({ label: 'Not on the website' });
  await expect(site.getByRole('group')).toHaveCount(1);
  await site.getByLabel('Page for Frame 1').selectOption({ label: 'New page' });

  const saving = page.waitForEvent('download');
  await site.getByRole('button', { name: 'Download ZIP' }).click();
  const file = await (await saving).path();
  const entries = await readZip(new Uint8Array(await readFile(file)), async (bytes) => inflateRawSync(bytes));
  expect(entries.map((entry) => entry.name).sort()).toEqual(['frame-1.html', 'index.html', 'style.css']);
  const home = new TextDecoder().decode(entries.find((entry) => entry.name === 'index.html')?.bytes);
  expect(home).toContain('<title>');
  expect(home).not.toContain('<b>');
  await expect(site.getByRole('status')).toContainText('Saved untitled.zip');

  // A file on this device is shared before its website can be published.
  await site.getByRole('button', { name: 'Share…' }).click();
  await expect(site).toHaveCount(0);
  await expect(page.getByRole('dialog')).toContainText('publish its website');
  await page.keyboard.press('Escape');

  // The settings are part of the file: undone, and kept when it is opened again.
  await openDialog(page);
  await expect(dialog(page).getByLabel('Website title')).toHaveValue('My <b>site</b>');
  expect(errors).toEqual([]);
});

test('publishes a shared file, updates it and takes it down', async ({ page, browser }) => {
  await sharedFile(page, 'Wren');
  await twoFrames(page);
  await openDialog(page);
  const site = dialog(page);
  await expect(site.getByLabel('Website address')).toHaveAttribute('placeholder', 'untitled');
  await site.getByLabel('Website address').fill(`Wren ${RUN}`);
  await site.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(site.getByRole('status')).toHaveText('The website is published.');
  const link = site.getByRole('link', { name: `/site/wren-${RUN}/` });
  const address = (await link.getAttribute('href')) as string;

  // Someone with no account sees it, with its pages, in a window of their own.
  const visitor = await browser.newPage();
  const errors: string[] = [];
  visitor.on('pageerror', (error) => errors.push(error.message));
  visitor.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await visitor.goto(address);
  await expect(visitor).toHaveTitle('Untitled');
  const colour = (x: number, y: number) => visitor.evaluate(([px, py]) => getComputedStyle(document.elementFromPoint(px as number, py as number) as Element).backgroundColor, [x, y]);
  expect(await colour(20, 20)).toBe('rgb(255, 0, 0)');
  await visitor.goto(`${address}frame-2.html`);
  expect(await colour(20, 20)).toBe('rgb(0, 255, 0)');
  expect(errors).toEqual([]);

  await site.getByRole('button', { name: 'Close' }).last().click();
  await set(page, 'Fill 1 colour hex', '0000FF');
  await openDialog(page);
  await expect(dialog(page).getByLabel('Website address')).toHaveValue(`wren-${RUN}`);
  await dialog(page).getByRole('button', { name: 'Publish changes' }).click();
  await expect(dialog(page).getByRole('status')).toHaveText('The website is published.');
  await visitor.reload();
  expect(await colour(20, 20)).toBe('rgb(0, 0, 255)');

  await dialog(page).getByRole('button', { name: 'Unpublish' }).click();
  await expect(dialog(page).getByRole('status')).toHaveText('The website is no longer published.');
  expect((await visitor.goto(address))?.status()).toBe(404);
  await visitor.close();
});

test('a code layer runs on a published website, apart from it', async ({ page, browser }) => {
  await sharedFile(page, 'Coda');
  await draw(page, 'f', [40, 60], [600, 500]);
  await menu(page, 'File', 'Add code layer…');
  const code = page.getByRole('dialog', { name: 'Add code layer' });
  await code.getByRole('tab', { name: 'JavaScript' }).click();
  await code.getByRole('textbox', { name: 'JavaScript' }).fill("document.querySelector('button').textContent = 'live ' + self.origin;");
  await code.getByRole('button', { name: 'Add to canvas' }).click();
  await expect(code).toHaveCount(0, { timeout: 15_000 });
  await openDialog(page);
  await dialog(page).getByLabel('Website address').fill(`coda-${RUN}`);
  await dialog(page).getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(dialog(page).getByRole('status')).toHaveText('The website is published.');
  const visitor = await browser.newPage();
  await visitor.goto((await dialog(page).getByRole('link').first().getAttribute('href')) as string);
  await expect(visitor.frameLocator('iframe[title="Code"]').getByRole('button')).toHaveText('live null');
  await visitor.close();
});

test('a published page cannot reach the app, whatever its files hold', async ({ page, context }) => {
  const { docId, token } = await sharedFile(page, 'Mallory');
  const hostile = `<!doctype html><title>Hostile</title><img id="img" src="a.png"><script>
    (async () => {
      const out = {};
      const attempt = async (name, run) => { try { out[name] = String(await run()); } catch (error) { out[name] = 'refused'; } };
      out.origin = String(self.origin);
      await attempt('storage', () => localStorage.getItem('evora:account'));
      await attempt('cookie', () => document.cookie);
      await attempt('databases', async () => (await new Promise((yes, no) => { const r = indexedDB.open('evora'); r.onsuccess = yes; r.onerror = no; })) && 'opened');
      await attempt('api', async () => (await fetch('/api/me')).status);
      await attempt('worker', () => navigator.serviceWorker.register('/site/x.js').then(() => 'registered'));
      await attempt('frame', () => new Promise((yes) => { const f = document.createElement('iframe'); f.src = '/'; f.onload = () => { try { yes(f.contentWindow.localStorage.length); } catch { yes('refused'); } }; document.body.append(f); }));
      await attempt('opener', () => window.opener ? window.opener.localStorage.length : 'none');
      await new Promise((yes) => { const i = document.getElementById('img'); if (i.complete) yes(); else i.onload = i.onerror = yes; });
      out.picture = document.getElementById('img').naturalWidth;
      document.title = 'Done';
      window.out = out;
    })();
  </script>`;
  const archive = writeZip([
    { name: 'index.html', bytes: new TextEncoder().encode(hostile) },
    { name: 'a.png', bytes: new Uint8Array(PNG) },
  ]);
  const made = await page.request.put(`/api/documents/${docId}/site?name=mallory-${RUN}`, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/zip' }, data: Buffer.from(archive) });
  expect(made.status()).toBe(200);

  // Opened from the app, in the same browser where the account is signed in.
  const opening = context.waitForEvent('page');
  await page.evaluate((path) => void window.open(path), `/site/mallory-${RUN}/`);
  const hostilePage = await opening;
  await expect(hostilePage).toHaveTitle('Done');
  const out = await hostilePage.evaluate(() => (window as unknown as { out: Record<string, unknown> }).out);
  expect(out).toMatchObject({ origin: 'null', storage: 'refused', cookie: 'refused', databases: 'refused', api: 'refused', worker: 'refused', frame: 'refused', picture: 1 });
  // The served app cuts the window off altogether; the development server leaves one that cannot be used.
  expect(['none', 'refused']).toContain(out.opener);
  await expect(button(page, 'Share')).toBeVisible();
});

test('a published website is given a domain once it is proved', async ({ page }) => {
  const { docId } = await sharedFile(page, 'Dora');
  await twoFrames(page);
  // The test server has no address of its own set, so domains are answered here as it would with one (server/sites.test.ts).
  let domain: { domain: string; verified: boolean; record: { name: string; value: string } } | null = null;
  await page.route(`**/api/documents/${docId}/site`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const answer = await route.fetch();
    return route.fulfill({ response: answer, json: { ...(await answer.json()), domains: true, domain } });
  });
  let known = false;
  await page.route(`**/api/documents/${docId}/site/domain**`, async (route) => {
    const method = route.request().method();
    if (method === 'DELETE') domain = null;
    else if (method === 'PUT') domain = { domain: (route.request().postDataJSON() as { domain: string }).domain, verified: false, record: { name: '_evora.www.dora.com', value: 'evora-site=abc123' } };
    else if (!known) return route.fulfill({ status: 409, json: { error: 'There is no TXT record yet' } });
    else if (domain) domain = { ...domain, verified: true };
    return route.fulfill({ json: domain ?? {} });
  });
  await openDialog(page);
  const site = dialog(page);
  await site.getByLabel('Website address').fill(`dora-${RUN}`);
  await expect(site.getByLabel('Website domain')).toHaveCount(0);
  await site.getByRole('button', { name: 'Publish', exact: true }).click();
  await site.getByLabel('Website domain').fill('www.dora.com');
  await site.getByRole('button', { name: 'Use domain' }).click();
  await expect(site.getByText('_evora.www.dora.com')).toBeVisible();
  await expect(site.getByText('evora-site=abc123')).toBeVisible();
  if (process.env.EVORA_KEEP_PICTURES) await page.screenshot({ path: 'test-results/websites/domain.png' });
  await site.getByRole('button', { name: 'Check domain' }).click();
  await expect(site.getByRole('status')).toContainText('no TXT record');
  known = true;
  await site.getByRole('button', { name: 'Check domain' }).click();
  await expect(site.getByRole('status')).toContainText('now has the domain www.dora.com');
  await expect(site.getByRole('link', { name: 'www.dora.com' })).toHaveAttribute('href', 'https://www.dora.com/');
  await site.getByRole('button', { name: 'Remove domain' }).click();
  await expect(site.getByRole('link', { name: 'www.dora.com' })).toHaveCount(0);
});
