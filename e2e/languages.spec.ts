import { expect, test, type Page } from '@playwright/test';

/** The interface in another language: chosen in the app, kept after a reload, and the open file kept with it. */

const design = (page: Page) => page.locator('canvas').first();

test('choose a language in the file browser and in an open file, and come back to English', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'Language', exact: true }).click();
  await page.getByRole('radio', { name: 'Deutsch' }).check();
  await page.getByRole('button', { name: 'Change language' }).click();

  await page.getByRole('button', { name: 'Neue Designdatei' }).click();
  await expect(design(page)).toBeVisible();
  await page.getByRole('application').focus();
  await page.keyboard.press('r');
  const box = (await design(page).boundingBox())!;
  await page.mouse.move(box.x + 100, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + 260, box.y + 220, { steps: 6 });
  await page.mouse.up();
  // What goes into the file is the same in every language; what is said about it is not.
  await expect(page.getByRole('treeitem', { name: 'Rectangle 1' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Füllung' })).toBeVisible();

  // The shortcuts are listed under their groups, whose names are translated.
  await page.getByRole('application').focus();
  await page.keyboard.press('Control+/');
  await expect(page.getByRole('dialog').getByRole('region', { name: 'Werkzeuge' }).getByText('Rechteck', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  // Changing the language of an open file saves it, and opens it again.
  const address = page.url();
  await page.getByRole('application').focus();
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog').getByRole('combobox').fill('Sprache');
  await page.keyboard.press('Enter');
  await page.getByRole('radio', { name: '日本語' }).check();
  await page.getByRole('button', { name: 'Sprache ändern' }).click();
  await expect(page.getByRole('button', { name: 'メインメニュー' })).toBeVisible();
  expect(page.url()).toBe(address);
  await expect(page.getByRole('treeitem', { name: 'Rectangle 1' })).toBeVisible();

  await page.goto('/');
  await page.getByRole('button', { name: '言語', exact: true }).click();
  await page.getByRole('radio', { name: 'English' }).check();
  await page.getByRole('button', { name: '言語を変更' }).click();
  await expect(page.getByRole('button', { name: 'New design file' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a new whiteboard and new slides open in another language', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('evora:language', 'de'));
  await page.goto('/');
  await page.getByRole('button', { name: 'Neue Datei einer anderen Art' }).click();
  await page.getByRole('menuitem', { name: 'Whiteboard', exact: true }).click();
  await expect(page.getByRole('toolbar', { name: 'Werkzeuge', exact: true }).getByRole('button', { name: 'Form mit Text', exact: true })).toBeVisible();

  await page.goto('/');
  await page.getByRole('button', { name: 'Neue Datei einer anderen Art' }).click();
  await page.getByRole('menuitem', { name: 'Folien', exact: true }).click();
  await expect(page.getByRole('listbox', { name: 'Folien' }).getByRole('option')).toHaveCount(1);
  expect(errors).toEqual([]);
});
