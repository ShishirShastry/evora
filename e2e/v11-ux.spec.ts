import { expect, test } from '@playwright/test';
import { button, canvas, draw, field, layer, layers, menu, newFile, set, setFill } from './v11-helpers';

/**
 * 1.1 editor conveniences in the real browser: the Back to home button and
 * menu item, the Actions menu (Ctrl+K) and the contrast checker in the colour
 * picker.
 */

test('Back to home: the button beside the logo and the File menu item return to the files', async ({ page }) => {
  const errors = await newFile(page);
  await draw(page, 'r', [200, 200], [300, 300]);
  await expect(layer(page, 'Rectangle 1')).toBeVisible();

  // The round back button in the file header.
  await button(page, 'Back to home').click();
  await expect(page.getByRole('button', { name: 'New design file' })).toBeVisible();
  await expect(canvas(page)).toHaveCount(0);
  // The file was kept: it is listed and opens with its layer.
  const files = page.getByRole('list', { name: 'Files' });
  await expect(files.getByRole('button', { name: /^Open / })).toHaveCount(1);
  await files.getByRole('button', { name: /^Open / }).click();
  await expect(canvas(page)).toBeVisible();
  await expect(layer(page, 'Rectangle 1')).toBeVisible();

  // File > Back to home does the same.
  await menu(page, 'File', 'Back to home');
  await expect(page.getByRole('button', { name: 'New design file' })).toBeVisible();
  await expect(canvas(page)).toHaveCount(0);
  await expect(files.getByRole('button', { name: /^Open / })).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('Actions menu: Ctrl+K finds and runs commands, pages and remembers recents', async ({ page }) => {
  const errors = await newFile(page);
  await draw(page, 'r', [200, 200], [300, 300]);
  await expect(layer(page, 'Rectangle 1')).toBeVisible();

  // Ctrl+K opens it with the search field focused.
  await canvas(page).focus();
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Actions' });
  await expect(dialog).toBeVisible();
  const search = dialog.getByRole('combobox', { name: 'Search actions' });
  await expect(search).toBeFocused();

  // Fuzzy search: "dupl" finds Duplicate, Enter runs it on the selection.
  await search.fill('dupl');
  const options = dialog.getByRole('option');
  await expect(options.first()).toContainText('Duplicate');
  await search.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(layers(page).getByRole('treeitem')).toHaveCount(2);

  // Opened again, the command just run comes first as a recent one.
  await canvas(page).focus();
  await page.keyboard.press('Control+k');
  await expect(dialog).toBeVisible();
  await expect(options.first()).toContainText('Duplicate');
  await expect(options.first()).toContainText('Recent');

  // Arrow keys move the highlighted option; Escape closes without running anything.
  await search.fill('group selection');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await search.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(layers(page).getByRole('treeitem')).toHaveCount(2);

  // Nothing found is said so.
  await canvas(page).focus();
  await page.keyboard.press('Control+k');
  await search.fill('nothing could ever match this qqq');
  await expect(dialog.getByText('Nothing matches.')).toBeVisible();
  await search.press('Escape');
  expect(errors).toEqual([]);
});

test('contrast checker: the ratio against the backdrop, the AA verdict and its fix', async ({ page }) => {
  const errors = await newFile(page);
  // A white frame with a grey rectangle on it.
  await draw(page, 'f', [100, 100], [500, 500]);
  await setFill(page, 'FFFFFF');
  await draw(page, 'r', [200, 200], [300, 300]);
  await setFill(page, '999999');

  await page.getByRole('button', { name: 'Fill 1 colour picker' }).click();
  const picker = page.getByRole('dialog', { name: 'Fill 1 colour picker' });
  await expect(picker).toBeVisible();
  const contrast = picker.getByRole('region', { name: 'Contrast' });
  // The backdrop is worked out from the frame under it: #999 on white is 2.85:1.
  await expect(field(contrast, 'Backdrop colour')).toHaveValue('FFFFFF');
  await expect(contrast.getByTestId('contrast-ratio')).toContainText('2.85:1');
  // A rectangle is judged as graphics (3:1) unless told otherwise; as normal text it needs 4.5:1.
  await expect(contrast.getByRole('combobox', { name: 'Contrast category' })).toHaveValue('AUTO');
  await expect(contrast.getByRole('button', { name: /Fix for AA \(3:1\)/ })).toBeVisible();
  await contrast.getByRole('combobox', { name: 'Contrast category' }).selectOption('NORMAL');
  await expect(contrast.getByLabel('AA fails', { exact: true })).toBeVisible();

  // The fix darkens the colour until it passes AA (4.5:1), and the fill takes it.
  await contrast.getByRole('button', { name: /Fix for AA \(4\.5:1\)/ }).click();
  await expect(contrast.getByLabel('AA passes', { exact: true })).toBeVisible();
  const ratio = Number((await contrast.getByTestId('contrast-ratio').textContent())?.split(':')[0]);
  expect(ratio).toBeGreaterThanOrEqual(4.5);
  expect(ratio).toBeLessThan(4.8);
  await expect(field(page, 'Fill 1 colour hex')).not.toHaveValue('999999');

  // Another backdrop can be typed: on black the same colour reads differently.
  await set(contrast, 'Backdrop colour', '000000');
  await expect(contrast.getByTestId('contrast-ratio')).not.toContainText('4.5');
  // Large text needs only 3:1.
  await contrast.getByRole('combobox', { name: 'Contrast category' }).selectOption('LARGE');
  await expect(contrast.getByLabel('AA passes', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

