import { expect, test, type Page } from '@playwright/test';
import { button, canvas, canvasBox, draw, field, layer, layers, newFile } from './v11-helpers';

/**
 * 1.1 layer tools in the real browser: searching the Layers panel (by name,
 * by type, text content, all pages) and renaming several layers at once.
 */

async function text(page: Page, at: [number, number], content: string): Promise<void> {
  const box = await canvasBox(page);
  await canvas(page).focus();
  await page.keyboard.press('t');
  await page.mouse.click(box.x + at[0], box.y + at[1]);
  await page.keyboard.type(content);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
}

test('layer search: by name, by type, in text content and on every page', async ({ page }) => {
  const errors = await newFile(page);
  await draw(page, 'r', [100, 100], [160, 160]);
  const xOf1 = Number(await field(page, 'X position').inputValue());
  await draw(page, 'r', [200, 100], [260, 160]);
  await draw(page, 'o', [300, 100], [360, 160]);
  await text(page, [100, 300], 'Hello search');
  await expect(layers(page).getByRole('treeitem')).toHaveCount(4);
  // Named apart from its words (Ctrl+R renames one layer in place).
  await layer(page, 'Hello search').click();
  await canvas(page).focus();
  await page.keyboard.press('Control+r');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Greeting');
  await page.keyboard.press('Enter');
  await expect(layer(page, 'Greeting')).toBeVisible();

  // The magnifier opens the search over the tree.
  await button(page, 'Search layers').click();
  const search = page.getByRole('search', { name: 'Search layers' });
  const find = field(search, 'Find layers');
  await expect(find).toBeFocused();
  const results = search.getByRole('listbox', { name: 'Layer search results' }).getByRole('option');

  await find.fill('rect');
  await expect(results).toHaveCount(2);
  await expect(search.getByText('2 layers')).toBeVisible();
  // In panel order (the top layer first); arrow down and Enter selects the second result.
  await expect(results.nth(0)).toContainText('Rectangle 2');
  await expect(results.nth(1)).toContainText('Rectangle 1');
  await find.press('ArrowDown');
  await expect(results.nth(1)).toHaveAttribute('aria-selected', 'true');
  await find.press('Enter');
  await expect(field(page, 'X position')).toHaveValue(String(xOf1));

  // Select all (Ctrl+Enter) selects every match: X shows "Mixed".
  await find.press('Control+Enter');
  await expect(field(page, 'X position')).not.toHaveValue(String(xOf1));

  // Text content: the words inside a text layer are found only when asked.
  await find.fill('search');
  await expect(search.getByText('No layers found')).toBeVisible();
  await search.getByRole('button', { name: 'Text content' }).click();
  await expect(results).toHaveCount(1);
  await expect(results.first()).toContainText('(text)');
  await search.getByRole('button', { name: 'Text content' }).click();

  // A type filter alone: every ellipse is a shape, as are the rectangles.
  await find.fill('');
  await search.getByRole('group', { name: 'Layer types' }).getByRole('button', { name: 'Text', exact: true }).click();
  await expect(results).toHaveCount(1);
  await search.getByRole('group', { name: 'Layer types' }).getByRole('button', { name: 'Text', exact: true }).click();

  // Escape closes the search and the tree is back.
  await find.press('Escape');
  await expect(search).toHaveCount(0);
  await expect(layers(page)).toBeVisible();

  // A layer on another page is found with "All pages", and choosing it goes to that page.
  await page.getByRole('button', { name: 'Add page' }).click();
  await expect(page.getByRole('listbox', { name: 'Pages' }).getByRole('option', { name: 'Page 2' })).toHaveAttribute('aria-selected', 'true');
  await draw(page, 'r', [100, 100], [160, 160]);
  await canvas(page).focus();
  await page.keyboard.press('Control+Alt+f');
  await expect(find).toBeFocused();
  await find.fill('Greet');
  await expect(search.getByText('No layers found')).toBeVisible();
  await search.getByRole('combobox', { name: 'Search in' }).selectOption('FILE');
  await expect(results).toHaveCount(1);
  await expect(results.first()).toContainText('Page 1');
  await results.first().click();
  await expect(page.getByRole('listbox', { name: 'Pages' }).getByRole('option', { name: 'Page 1' })).toHaveAttribute('aria-selected', 'true');
  await expect(layer(page, 'Greeting')).toHaveAttribute('aria-selected', 'true');
  expect(errors).toEqual([]);
});

test('batch rename: several layers renamed with numbers, match and replace, in one undo step', async ({ page }) => {
  const errors = await newFile(page);
  await draw(page, 'r', [100, 100], [160, 160]);
  await draw(page, 'r', [200, 100], [260, 160]);
  await draw(page, 'r', [300, 100], [360, 160]);
  await canvas(page).focus();
  await page.keyboard.press('Control+a');

  // Ctrl+R with several layers opens the dialog, its first field focused.
  await page.keyboard.press('Control+r');
  const dialog = page.getByRole('dialog', { name: 'Rename 3 layers' });
  await expect(dialog).toBeVisible();
  const renameTo = field(dialog, 'Rename to');
  await expect(renameTo).toBeFocused();
  await renameTo.fill('Card $nn');
  const preview = dialog.getByRole('list', { name: 'Preview' }).getByRole('listitem');
  await expect(preview).toHaveCount(3);
  // Numbered in panel order, top layer first.
  await expect(preview.nth(0)).toContainText('Rectangle 3');
  await expect(preview.nth(0)).toContainText('Card 01');
  await expect(preview.nth(2)).toContainText('Card 03');
  // Descending numbers the bottom layer first; the start number moves them along.
  await dialog.getByRole('combobox', { name: 'Order' }).selectOption('descending');
  await dialog.getByRole('spinbutton', { name: 'Start number' }).fill('5');
  await expect(preview.nth(0)).toContainText('Card 07');
  await expect(preview.nth(2)).toContainText('Card 05');
  await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(layer(page, 'Card 05')).toBeVisible();
  await expect(layer(page, 'Card 06')).toBeVisible();
  await expect(layer(page, 'Card 07')).toBeVisible();

  // Match and replace on the current names, with a regular expression.
  await canvas(page).focus();
  await page.keyboard.press('Control+r');
  await expect(dialog).toBeVisible();
  await field(dialog, 'Rename to').fill('$&');
  await field(dialog, 'Match').fill('Card 0(\\d)');
  await field(dialog, 'Replace with').fill('Tile $1');
  await dialog.getByRole('checkbox', { name: 'Regular expression' }).check();
  await expect(preview.nth(0)).toContainText('Tile 7');
  await field(dialog, 'Replace with').press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(layer(page, 'Tile 5')).toBeVisible();
  await expect(layer(page, 'Tile 7')).toBeVisible();

  // One undo puts all three names back at once.
  await canvas(page).focus();
  await page.keyboard.press('Control+z');
  await expect(layer(page, 'Card 05')).toBeVisible();
  await expect(layer(page, 'Card 07')).toBeVisible();
  await expect(layer(page, 'Tile 6')).toHaveCount(0);

  // Ctrl+R on one layer renames it in place.
  await layer(page, 'Card 06').click();
  await canvas(page).focus();
  await page.keyboard.press('Control+r');
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Hero');
  await page.keyboard.press('Enter');
  await expect(layer(page, 'Hero')).toBeVisible();
  expect(errors).toEqual([]);
});
