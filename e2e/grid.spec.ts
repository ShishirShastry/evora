import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Grid Auto Layout edited on the canvas, in the real browser with a real
 * mouse: a grid made from a frame, tracks added with the "+" buttons over the
 * track pills, a column edge dragged, and a rectangle dragged into a chosen
 * cell (with that cell shown while it is held there), then a column moved by
 * dragging its pill (the rectangle goes with it). What the grid became is
 * read back from the properties panel. A new file opens at 100 %, and the
 * frame is drawn from (100, 100) on the canvas, so its own coordinates are
 * the canvas's less 100.
 */

const canvas = (page: Page): Locator => page.getByRole('application', { name: 'Design canvas' });
const layers = (page: Page): Locator => page.getByRole('tree', { name: 'Layers' });
const layer = (page: Page, name: string): Locator => layers(page).getByRole('treeitem', { name, exact: true });
const field = (page: Page, label: string): Locator => page.getByRole('textbox', { name: label, exact: true });
const select = (page: Page, label: string): Locator => page.getByRole('combobox', { name: label, exact: true });

async function at(page: Page, x: number, y: number): Promise<[number, number]> {
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('canvas not visible');
  return [box.x + x, box.y + y];
}

async function drag(page: Page, from: [number, number], to: [number, number], hold?: () => Promise<void>): Promise<void> {
  await page.mouse.move(...(await at(page, ...from)));
  await page.mouse.down();
  await page.mouse.move(...(await at(page, ...to)), { steps: 8 });
  if (hold) await hold();
  await page.mouse.up();
}

async function click(page: Page, x: number, y: number): Promise<void> {
  // Hovering first shows the buttons, as a person's pointer does on its way.
  await page.mouse.move(...(await at(page, x - 3, y)));
  await page.mouse.move(...(await at(page, x, y)));
  await page.mouse.click(...(await at(page, x, y)));
}

async function set(page: Page, label: string, value: string): Promise<void> {
  await field(page, label).fill(value);
  await field(page, label).press('Enter');
}

/** RGBA of one pixel of the overlay canvas (handles, guides, the grid's marks), after the next repaint. */
async function overlayPixel(page: Page, x: number, y: number): Promise<[number, number, number, number]> {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return page.evaluate(
    ([px, py]) => {
      const element = document.querySelector('canvas[role="application"]') as HTMLCanvasElement | null;
      const ctx = element?.getContext('2d');
      if (!element || !ctx) throw new Error('overlay canvas not found');
      const data = ctx.getImageData(Math.round(px as number), Math.round(py as number), 1, 1).data;
      return [data[0], data[1], data[2], data[3]] as [number, number, number, number];
    },
    [x, y],
  );
}

test('a grid: tracks added on the canvas, a column edge dragged, a child dropped into a cell', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'New design file' }).click();
  await expect(canvas(page)).toBeVisible();
  await canvas(page).focus();

  // A 400 × 300 frame at (100, 100), made a grid of one column and one row, fixed both ways, no padding or gaps.
  await page.keyboard.press('f');
  await drag(page, [100, 100], [500, 400]);
  await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Add Auto Layout' }).click();
  await select(page, 'Layout direction').selectOption('GRID');
  await expect(select(page, 'Layout direction')).toHaveValue('GRID');
  await select(page, 'Horizontal sizing').selectOption('FIXED');
  await select(page, 'Vertical sizing').selectOption('FIXED');
  await set(page, 'Width', '400');
  await set(page, 'Height', '300');
  await set(page, 'Horizontal padding', '0');
  await set(page, 'Vertical padding', '0');
  await set(page, 'Gap between columns', '0');
  await set(page, 'Gap between rows', '0');
  await set(page, 'Number of columns', '1');
  await set(page, 'Number of rows', '1');
  await set(page, 'Column 1 size', '1fr');
  await set(page, 'Row 1 size', '150');
  await canvas(page).focus();

  // A column added with the "+" at the right end of the column pills (12 above the frame), and a row with the "+"
  // below the row pills (7 + 6 left of the frame, at the bottom of the first row).
  await click(page, 500, 88);
  await expect(field(page, 'Number of columns')).toHaveValue('2');
  await expect(field(page, 'Column 2 size')).toHaveValue('1fr');
  await click(page, 87, 250);
  await expect(field(page, 'Number of rows')).toHaveValue('2');
  await set(page, 'Row 2 size', '150');
  await canvas(page).focus();

  // The edge between the two columns, at x 300 on the canvas, dragged 40 to the right: the shares become 1.2 and 0.8.
  await drag(page, [300, 250], [340, 250]);
  await expect(field(page, 'Column 1 size')).toHaveValue('1.2fr');
  await expect(field(page, 'Column 2 size')).toHaveValue('0.8fr');
  // Undo and redo take it back and forth in one step.
  await canvas(page).focus();
  await page.keyboard.press('Control+z');
  await expect(field(page, 'Column 1 size')).toHaveValue('1fr');
  await page.keyboard.press('Control+y');
  await expect(field(page, 'Column 1 size')).toHaveValue('1.2fr');

  // A rectangle drawn inside the grid goes into its first cell, 240 × 150.
  await canvas(page).focus();
  await page.keyboard.press('r');
  await drag(page, [120, 120], [160, 160]);
  await expect(layer(page, 'Rectangle 1')).toHaveAttribute('aria-selected', 'true');
  await expect(field(page, 'Grid column')).toHaveValue('1');
  await expect(field(page, 'Grid row')).toHaveValue('1');
  await expect(field(page, 'X position')).toHaveValue('0');

  // Dragged into the cell at the bottom right (its middle is at 100 + 240 + 80, 100 + 150 + 75). While it is
  // held there, that cell is shaded blue on the overlay, and the cell it left is not.
  let shaded: [number, number, number, number] = [0, 0, 0, 0];
  let left: [number, number, number, number] = [0, 0, 0, 0];
  await drag(page, [120, 120], [420, 325], async () => {
    shaded = await overlayPixel(page, 400, 380);
    left = await overlayPixel(page, 150, 200);
  });
  expect(shaded[2]).toBeGreaterThan(200);
  expect(shaded[3]).toBeGreaterThan(20);
  expect(left[3]).toBe(0);
  await expect(field(page, 'Grid column')).toHaveValue('2');
  await expect(field(page, 'Grid row')).toHaveValue('2');
  await expect(field(page, 'X position')).toHaveValue('240');
  await expect(field(page, 'Y position')).toHaveValue('150');

  // After a reload the grid is as it was left.
  await expect(page.getByRole('status')).toHaveText('Saved');
  await page.reload();
  await expect(canvas(page)).toBeVisible();
  await layer(page, 'Rectangle 1').click();
  await expect(field(page, 'Grid column')).toHaveValue('2');
  await layer(page, 'Frame 1').click();
  await expect(field(page, 'Column 1 size')).toHaveValue('1.2fr');
  await expect(field(page, 'Number of rows')).toHaveValue('2');

  // The second column's pill (above x 100 + 240 + 80) dragged onto the first column: the columns swap, and the
  // rectangle in the second column goes with its column to the first.
  await canvas(page).focus();
  await drag(page, [410, 88], [180, 88]);
  await expect(field(page, 'Column 1 size')).toHaveValue('0.8fr');
  await expect(field(page, 'Column 2 size')).toHaveValue('1.2fr');
  await layer(page, 'Rectangle 1').click();
  await expect(field(page, 'Grid column')).toHaveValue('1');
  await expect(field(page, 'Grid row')).toHaveValue('2');
  await expect(field(page, 'X position')).toHaveValue('0');
  await canvas(page).focus();
  await page.keyboard.press('Control+z');
  await layer(page, 'Rectangle 1').click();
  await expect(field(page, 'Grid column')).toHaveValue('2');
  expect(errors).toEqual([]);
});
