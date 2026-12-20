import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Selection colours in the real browser: with several layers selected the
 * design panel lists their colours, changing one recolours every layer that
 * uses it in one undo step, and a colour selects the layers that use it.
 */

const canvas = (page: Page): Locator => page.getByRole('application', { name: 'Design canvas' });
const field = (page: Page, label: string): Locator => page.getByRole('textbox', { name: label, exact: true });
const colours = (page: Page): Locator => page.getByRole('list', { name: 'Selection colours' });

async function drag(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('canvas not visible');
  await page.mouse.move(box.x + from[0], box.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 8 });
  await page.mouse.up();
}

async function set(page: Page, label: string, value: string): Promise<void> {
  await field(page, label).fill(value);
  await field(page, label).press('Enter');
}

async function pixel(page: Page, x: number, y: number): Promise<[number, number, number]> {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return page.evaluate(
    ([px, py]) => {
      const element = document.querySelector('canvas');
      const ctx = element?.getContext('2d');
      if (!element || !ctx) throw new Error('design canvas not found');
      const data = ctx.getImageData(Math.round(px as number), Math.round(py as number), 1, 1).data;
      return [data[0], data[1], data[2]] as [number, number, number];
    },
    [x, y],
  );
}

const RED: [number, number, number] = [255, 0, 0];
const GREEN: [number, number, number] = [0, 255, 0];
const BLUE: [number, number, number] = [0, 0, 255];

test('selection colours: list, recolour everywhere in one undo step, select by colour', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'New design file' }).click();
  await expect(canvas(page)).toBeVisible();

  // Two red rectangles and a blue one.
  const shapes: [[number, number], [number, number], string][] = [
    [[100, 100], [180, 180], 'FF0000'],
    [[250, 100], [330, 180], 'FF0000'],
    [[400, 100], [480, 180], '0000FF'],
  ];
  for (const [from, to, hex] of shapes) {
    await canvas(page).focus();
    await page.keyboard.press('r');
    await drag(page, from, to);
    await set(page, 'Fill 1 colour hex', hex);
  }
  expect(await pixel(page, 140, 140)).toEqual(RED);
  expect(await pixel(page, 440, 140)).toEqual(BLUE);

  // Everything selected: red is listed once, used twice.
  await canvas(page).focus();
  await page.keyboard.press('Control+a');
  await expect(colours(page)).toBeVisible();
  const red = colours(page).getByRole('listitem', { name: '#FF0000' });
  await expect(red).toContainText('2×');
  await expect(colours(page).getByRole('listitem', { name: '#0000FF' })).toContainText('1×');

  // Red becomes green in both rectangles; the blue one is left alone.
  await set(page, 'Selection colour #FF0000 hex', '00FF00');
  expect(await pixel(page, 140, 140)).toEqual(GREEN);
  expect(await pixel(page, 290, 140)).toEqual(GREEN);
  expect(await pixel(page, 440, 140)).toEqual(BLUE);
  await expect(colours(page).getByRole('listitem', { name: '#00FF00' })).toContainText('2×');

  // One undo puts both back.
  await canvas(page).focus();
  await page.keyboard.press('Control+z');
  expect(await pixel(page, 140, 140)).toEqual(RED);
  expect(await pixel(page, 290, 140)).toEqual(RED);

  // Selecting by colour: only the blue rectangle stays selected, and the section goes (one plain layer).
  await page.getByRole('button', { name: 'Select layers using #0000FF', exact: true }).click();
  await expect(page.getByRole('treeitem', { name: 'Rectangle 3', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('treeitem', { name: 'Rectangle 1', exact: true })).toHaveAttribute('aria-selected', 'false');
  await expect(colours(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});
