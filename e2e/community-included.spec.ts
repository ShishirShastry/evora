import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import type { IncludedIndex } from '../src/ui/community/included';
import { LIST_URL } from '../src/ui/community/listFormat';

/**
 * The Community on a fresh install with no server, as the desktop app
 * answers then: both tabs have what comes with Evora; it is searched,
 * filtered and sorted; a file opens as a copy; a plugin is installed there
 * and runs in the editor.
 */

const index = JSON.parse(readFileSync('public/community/index.json', 'utf8')) as IncludedIndex;

test.beforeEach(async ({ page, context }) => {
  await context.route(`${LIST_URL}**`, (route) => route.abort());
  await page.route('**/api/**', (route) => route.fulfill({ status: 503, json: { error: 'No collaboration server is set. Choose one in File ▸ Collaboration… to share files; files on this computer work without one.' } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Community', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Resources' })).toBeVisible();
});

const names = (page: Page): Promise<string[]> =>
  page
    .getByRole('list', { name: 'Resources' })
    .getByRole('button', { name: /^Open / })
    .evaluateAll((buttons) => buttons.map((button) => button.textContent ?? ''));

test('files are there without a server: search, types, tags, sorting, and a copy that opens', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const recommended = index.resources.map((resource) => resource.title);
  const first = index.resources[0]!;
  await expect(page.getByRole('status')).toHaveText(`${recommended.length} ${recommended.length === 1 ? 'resource' : 'resources'}`);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText('needs a team server')).toBeVisible();
  // The public list cannot be reached here, and nothing is said about it.
  await expect(page.getByRole('checkbox', { name: /Show the public list/ })).toBeChecked();

  await page.getByRole('combobox', { name: 'Sort by' }).selectOption({ label: 'Recommended' });
  await expect.poll(() => names(page)).toEqual(recommended.slice(0, 24));
  await page.getByRole('combobox', { name: 'Sort by' }).selectOption({ label: 'Newest' });
  await expect.poll(() => names(page)).not.toEqual(recommended.slice(0, 24));
  await page.getByRole('combobox', { name: 'Sort by' }).selectOption({ label: 'Recommended' });
  // The covers are pictures, not broken images.
  await expect.poll(() => page.getByRole('list', { name: 'Resources' }).locator('img').first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);

  const search = page.getByRole('textbox', { name: 'Search the Community' });
  await search.fill(first.title.toUpperCase());
  await expect.poll(() => names(page)).toContain(first.title);
  await search.fill('nothing is called this');
  await expect(page.getByText('Nothing matches. Try other words, or another type.')).toBeVisible();
  await search.fill('');
  await expect.poll(async () => (await names(page)).length).toBe(Math.min(24, recommended.length));

  const labels = { file: 'Design file', template: 'Template', 'ui-kit': 'UI kit', components: 'Component library', icons: 'Icon library' };
  await page.getByRole('radio', { name: labels[first.kind] }).click();
  await expect.poll(() => names(page)).toEqual(index.resources.filter((resource) => resource.kind === first.kind).map((resource) => resource.title));
  const tag = first.tags[0]!;
  await page.getByRole('button', { name: `#${tag}`, exact: true }).click();
  await expect.poll(() => names(page)).toEqual(index.resources.filter((resource) => resource.kind === first.kind && resource.tags.includes(tag)).map((resource) => resource.title));

  await page.getByRole('button', { name: `Open ${first.title}`, exact: true }).click();
  await page.getByRole('button', { name: 'Open a copy on this device' }).click();
  await expect(page.getByRole('application', { name: 'Design canvas' })).toBeVisible();
  await expect(page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('a plugin is found, installed and run without a server', async ({ page }) => {
  await page.getByRole('tab', { name: 'Plugins & widgets' }).click();
  const list = page.getByRole('list', { name: 'Plugins' });
  await expect(list.getByRole('listitem')).toHaveCount(index.plugins.length);
  await page.getByRole('combobox', { name: 'Show' }).selectOption({ label: 'Widgets' });
  await expect(list.getByRole('listitem')).toHaveCount(index.plugins.filter((plugin) => plugin.kind === 'widget').length);
  await page.getByRole('combobox', { name: 'Show' }).selectOption({ label: 'Plugins' });
  await page.getByRole('combobox', { name: 'Sort by' }).selectOption({ label: 'Alphabetical' });
  await page.getByRole('textbox', { name: 'Search plugins and widgets' }).fill('lorem');
  await list.getByRole('button', { name: 'Install Lorem ipsum' }).click();
  await page.getByRole('dialog', { name: 'Install plugin' }).getByRole('button', { name: 'Install', exact: true }).click();
  await expect(list.getByRole('button', { name: 'Installed: Lorem ipsum' })).toBeDisabled();

  await page.getByRole('button', { name: 'Back to home' }).click();
  await page.getByRole('button', { name: 'New design file' }).first().click();
  await expect(page.getByRole('application', { name: 'Design canvas' })).toBeVisible();
  await page.getByRole('button', { name: 'Main menu' }).click();
  await page.getByRole('menuitem', { name: 'Plugins', exact: true }).click();
  await page.getByRole('menu', { name: 'Plugins', exact: true }).getByRole('menuitem', { name: 'Lorem ipsum' }).click();
  await page.getByRole('menuitem', { name: 'Add a paragraph' }).click();
  await expect(page.getByText('Added a paragraph of placeholder text.')).toBeVisible();
  await expect(page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem', { name: /Lorem ipsum/ })).toBeVisible();
});
