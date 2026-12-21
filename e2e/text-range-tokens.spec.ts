import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * A text style and a colour variable applied to part of a text while it is
 * being edited, as in Figma's Text panel: only that part takes them, the
 * canvas shows it, and the file keeps them.
 */

const canvas = (page: Page): Locator => page.getByRole('application', { name: 'Design canvas' });
const field = (page: Page, label: string): Locator => page.getByRole('textbox', { name: label, exact: true });
const select = (page: Page, label: string): Locator => page.getByRole('combobox', { name: label, exact: true });

async function set(page: Page, label: string, value: string): Promise<void> {
  await field(page, label).fill(value);
  await field(page, label).press('Enter');
}

async function selected(page: Page, text: string): Promise<void> {
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe(text);
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
}

/** How many red pixels a region of the design canvas has, and where they are. */
async function red(page: Page, region: [number, number, number, number]): Promise<{ count: number; left: number; right: number }> {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return page.evaluate(([x0, y0, x1, y1]) => {
    const ctx = document.querySelector('canvas')?.getContext('2d');
    if (!ctx) throw new Error('design canvas not found');
    const width = (x1 as number) - (x0 as number);
    const height = (y1 as number) - (y0 as number);
    const data = ctx.getImageData(x0 as number, y0 as number, width, height).data;
    const found = { count: 0, left: Infinity, right: -Infinity };
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        if ((data[i] as number) > 170 && (data[i + 1] as number) < 80 && (data[i + 2] as number) < 80) {
          found.count++;
          found.left = Math.min(found.left, (x0 as number) + x);
          found.right = Math.max(found.right, (x0 as number) + x);
        }
      }
    }
    return found;
  }, region);
}

test('a text style and a colour variable on the selected part of a text', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'New design file' }).click();
  await expect(canvas(page)).toBeVisible();
  const box = (await canvas(page).boundingBox())!;

  // A colour variable "ink", red.
  await page.getByRole('button', { name: 'Edit variables', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Variables' });
  await dialog.getByRole('button', { name: 'New collection', exact: true }).click();
  await dialog.getByRole('button', { name: 'Colour', exact: true }).click();
  await set(page, 'Name of variable Colour', 'ink');
  await set(page, 'ink in Mode 1 hex', 'FF0000');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();

  // A 40px text whose type becomes the style "Text style".
  const editor = page.getByRole('textbox', { name: 'Edit text' });
  await canvas(page).focus();
  await page.keyboard.press('t');
  await page.mouse.click(box.x + 100, box.y + 80);
  await expect(editor).toBeFocused();
  await page.keyboard.type('Big');
  await set(page, 'Font size', '40');
  await page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem').first().click();
  await expect(editor).toHaveCount(0);
  await select(page, 'Text style').selectOption({ label: 'New style from this layer' });
  await expect(select(page, 'Text style')).toContainText('Text style');

  // A second text, with "brave" selected.
  await canvas(page).focus();
  await page.keyboard.press('Escape');
  await page.keyboard.press('t');
  await page.mouse.click(box.x + 100, box.y + 260);
  await expect(editor).toBeFocused();
  await page.keyboard.type('Hello brave world');
  await page.keyboard.press('Home');
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowRight');
  await selected(page, 'brave');
  await expect(page.getByText('Text (selected part)')).toBeVisible();

  // The style goes on "brave" only: the panel shows its size, and the text stays open.
  await select(page, 'Text style of the selected text').selectOption({ label: 'Text style' });
  await expect(field(page, 'Font size')).toHaveValue('40');
  await expect(editor).toHaveCount(1);
  // Its colour is bound to "ink": the canvas paints the word red.
  await select(page, 'Bind a property of the selected text to a variable').selectOption({ label: 'Colour' });
  await select(page, 'Colour variable of the selected text').selectOption({ label: 'ink' });
  const region: [number, number, number, number] = [60, 200, 700, 360];
  await expect.poll(async () => (await red(page, region)).count).toBeGreaterThan(150);
  await expect(select(page, 'Colour variable of the selected text')).toHaveValue(/.+/);

  // "Hello" has neither.
  await page.keyboard.press('Home');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowRight');
  await selected(page, 'Hello');
  await expect(select(page, 'Text style of the selected text')).toHaveValue('');

  // The file keeps them: after a reload the word is still red and large.
  await page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem').first().click();
  await expect(editor).toHaveCount(0);
  const before = await red(page, region);
  await expect(page.getByRole('status')).toHaveText('Saved');
  await page.reload();
  await expect(canvas(page)).toBeVisible();
  await expect.poll(async () => (await red(page, region)).count).toBe(before.count);
  expect(errors).toEqual([]);
});
