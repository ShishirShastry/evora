import { expect, test, type Page } from '@playwright/test';

/**
 * The file browser of someone without an account or a team server: folders,
 * choosing several files, the trash, and what is said about working together.
 */

const open = (page: Page, name: string) => page.getByRole('button', { name: `Open ${name}`, exact: true });
const rail = (page: Page) => page.getByRole('navigation', { name: 'Files' });

async function make(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'New design file' }).click();
  await expect(page.getByRole('application', { name: 'Design canvas' })).toBeVisible();
  await page.goto('/#/');
  await page.getByRole('button', { name: 'More actions for Untitled', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByRole('textbox', { name: 'File name' }).fill(name);
  await page.keyboard.press('Enter');
  await expect(open(page, name)).toBeVisible();
}

test('files on this device are kept in folders, chosen together, and go to a trash they come back from', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  for (const name of ['Alpha', 'Beta', 'Gamma']) await make(page, name);

  await rail(page).getByRole('button', { name: 'New folder…' }).click();
  await page.getByRole('dialog', { name: 'New folder' }).getByLabel('Name').fill('Client');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Client' })).toBeVisible();
  await rail(page).getByRole('button', { name: 'Files on this device' }).click();

  // Dragged onto the folder in the rail.
  await open(page, 'Alpha').dragTo(rail(page).getByRole('button', { name: 'Client' }));
  await expect(page.getByRole('status')).toContainText('File moved');
  await rail(page).getByRole('button', { name: 'Client' }).click();
  await expect(open(page, 'Alpha')).toBeVisible();
  await expect(open(page, 'Beta')).toHaveCount(0);

  // Two chosen, in the list view, and moved to the trash.
  await rail(page).getByRole('button', { name: 'Files on this device' }).click();
  await page.getByRole('radio', { name: 'List view' }).click();
  await page.getByRole('row', { name: /Alpha/ }).hover();
  await page.getByRole('checkbox', { name: 'Select Alpha' }).click();
  await page.getByRole('checkbox', { name: 'Select Beta' }).click();
  const bar = page.getByRole('toolbar', { name: 'Selected files' });
  await expect(bar).toContainText('2 selected');
  await bar.getByRole('button', { name: 'Move to trash' }).click();
  await expect(open(page, 'Alpha')).toHaveCount(0);
  await expect(open(page, 'Gamma')).toBeVisible();

  // Still in the trash after a reload; Alpha comes back to its folder.
  await page.reload();
  await expect(open(page, 'Gamma')).toBeVisible();
  await expect(open(page, 'Beta')).toHaveCount(0);
  await rail(page).getByRole('button', { name: 'Trash' }).click();
  await page.getByRole('button', { name: 'Restore Alpha' }).click();
  await page.getByRole('button', { name: 'Delete Beta forever' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete forever' }).click();
  await expect(page.getByText('The trash is empty.')).toBeVisible();
  await page.goto('/#/');
  await rail(page).getByRole('button', { name: 'Client' }).click();
  await expect(open(page, 'Alpha')).toBeVisible();
  expect(errors).toEqual([]);
});

test('several files dropped at once are all imported and listed', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('No design files yet')).toBeVisible();
  const data = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>';
    transfer.items.add(new File(['nonsense'], 'broken.evora'));
    transfer.items.add(new File([`<!doctype html><title>One</title><p>${svg}</p>`], 'one.html', { type: 'text/html' }));
    transfer.items.add(new File(['<!doctype html><title>Two</title><p>Two</p>'], 'two.html', { type: 'text/html' }));
    return transfer;
  });
  await page.locator('main').dispatchEvent('drop', { dataTransfer: data });
  await expect(page.getByRole('status')).toContainText('2 of 3 files imported');
  await expect(page.getByRole('alert')).toContainText('broken.evora');
  await expect(page.getByRole('list', { name: 'Files', exact: true }).getByRole('listitem')).toHaveCount(2);
});

test('the rail fits a narrow window, and signing in without a team server says what is needed', async ({ page }) => {
  await page.route('**/api/health', (route) => route.fulfill({ status: 404, body: 'Not found' }));
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/');
  await expect(rail(page).getByRole('button', { name: 'Recents' })).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Create your first file' })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Work with your team' })).toBeVisible();
});
