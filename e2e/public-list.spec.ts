import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { addEntry, checkSubmission } from '../community/entry';
import { writeZip } from '../src/core/files/zip';
import { LIST_URL, readListIndex, SUBMISSION_FORMAT } from '../src/ui/community/listFormat';

/**
 * The Community's public list, answered here in place of GitHub: a file is
 * offered from the app; the .zip it saves goes through the check; and what
 * comes of it is found, opened, and turned off.
 */

const SHOTS = process.env.EVORA_SHOTS;

test('a file is offered to everyone, and found on the public list', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/**', (route) => route.fulfill({ status: 503, json: { error: 'No collaboration server is set.' } }));
  let index = readListIndex(null);
  const files = new Map<string, Uint8Array | string>();
  await context.route(`${LIST_URL}**`, (route) => {
    const path = route.request().url().slice(LIST_URL.length);
    const headers = { 'Access-Control-Allow-Origin': '*' };
    if (path === 'index.json') return route.fulfill({ json: index, headers });
    const body = files.get(path);
    return body === undefined ? route.fulfill({ status: 404, headers }) : route.fulfill({ body: Buffer.from(body as string), headers, contentType: path.endsWith('.png') ? 'image/png' : 'text/plain' });
  });
  const forms: string[] = [];
  await context.route('https://github.com/**', (route) => {
    forms.push(route.request().url());
    return route.fulfill({ contentType: 'text/html', body: '<title>New issue</title>' });
  });

  // A copy of a file that comes with Evora is offered under a title of its own.
  await page.goto('/');
  await page.getByRole('button', { name: 'Community', exact: true }).click();
  await page.getByRole('list', { name: 'Resources' }).getByRole('button', { name: /^Open / }).first().click();
  await page.getByRole('button', { name: 'Open a copy on this device' }).click();
  await expect(page.getByRole('application', { name: 'Design canvas' })).toBeVisible();
  await page.goto('/#/');
  await page.getByRole('button', { name: /^More actions for / }).first().click();
  await page.getByRole('menuitem', { name: 'Publish to Community…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Publish to Community' });
  await dialog.getByRole('textbox', { name: 'Title' }).fill('Trip planner');
  await dialog.getByRole('combobox', { name: 'Type' }).selectOption({ label: 'Template' });
  await dialog.getByRole('textbox', { name: 'Description' }).fill('Screens for planning a trip by train.');
  await dialog.getByRole('textbox', { name: 'Tags' }).fill('travel, mobile');
  await dialog.getByRole('textbox', { name: /Your name/ }).fill('Ada');
  const send = dialog.getByRole('button', { name: 'Save .zip and open GitHub' });
  await expect(send).toBeDisabled();
  await dialog.getByRole('checkbox').check();
  await expect(send).toBeEnabled();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/publish-public.png` });
  const saving = page.waitForEvent('download');
  await send.click();
  const zip = new Uint8Array(readFileSync(await (await saving).path()));
  await expect(page.getByText('Nothing is sent until you do')).toBeVisible();
  await expect.poll(() => forms.length).toBeGreaterThan(0);
  expect(new URL(forms[0]!).searchParams.get('template')).toBe('community-entry.yml');

  // A maintainer approves it, and a hostile one is on the list too, as only text.
  const now = new Date().toISOString();
  const checked = await checkSubmission(zip);
  expect(checked.type === 'file' && checked.cover?.type).toBe('png');
  const first = addEntry(index, checked, { issue: 7, account: { id: 11, login: 'ada-l' }, now, taken: [] });
  const script = '<img src=x onerror=alert(1)>';
  const odd = await checkSubmission(writeZip([{ name: 'manifest.json', bytes: new TextEncoder().encode(JSON.stringify({ format: SUBMISSION_FORMAT, formatVersion: 1, type: 'file', kind: 'icons', title: script, description: script, tags: [], name: script, license: 'MIT', agreed: true })) }, { name: 'file.evora', bytes: new TextEncoder().encode(checked.type === 'file' ? checked.text : '') }]));
  const second = addEntry(first.index, odd, { issue: 9, account: { id: 66, login: 'eve' }, now, taken: [] });
  index = second.index;
  for (const change of [first, second]) for (const [path, content] of change.write) files.set(path, content);

  const other = await context.newPage();
  await other.route('**/api/**', (route) => route.fulfill({ status: 503, json: { error: 'No collaboration server is set.' } }));
  await other.goto('/#/community');
  const list = other.getByRole('list', { name: 'Resources' });
  await expect(list.getByRole('button', { name: 'Open Trip planner' })).toBeVisible();
  await expect(list.getByRole('button', { name: `Open ${script}` })).toHaveText(script);
  await expect.poll(() => list.getByRole('listitem').filter({ hasText: 'Trip planner' }).locator('img').first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(640);
  if (SHOTS) await other.screenshot({ path: `${SHOTS}/public-list.png` });
  await list.getByRole('button', { name: 'Open Trip planner' }).click();
  await expect(other.getByText('@ada-l on GitHub')).toBeVisible();
  await expect(other.getByRole('link', { name: 'Report on GitHub…' })).toHaveAttribute('href', /^https:\/\/github\.com\/ShishirShastry\/evora\/issues\/new\?/);
  if (SHOTS) await other.screenshot({ path: `${SHOTS}/public-entry.png` });
  await other.getByRole('button', { name: 'Open a copy on this device' }).click();
  await expect(other.getByRole('tree', { name: 'Layers' }).getByRole('treeitem').first()).toBeVisible();

  // Offline, the list is still there; turned off, it is gone.
  await context.unroute(`${LIST_URL}**`);
  await context.route(`${LIST_URL}**`, (route) => route.abort());
  await other.goto('/#/community');
  await other.reload();
  await expect(list.getByRole('button', { name: 'Open Trip planner' })).toBeVisible();
  await other.getByRole('checkbox', { name: /Show the public list/ }).uncheck();
  await expect(list.getByRole('button', { name: 'Open Trip planner' })).toHaveCount(0);
  await expect(other.getByRole('alert')).toHaveCount(0);
  expect(errors).toEqual([]);
});
