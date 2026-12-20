import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Multi-edit in the real browser: Enter with two shapes selected edits the
 * points of both, a marquee selects points of both, the arrow keys move them
 * together, and one undo puts both back.
 */

type RGB = [number, number, number];
const PAGE: RGB = [30, 30, 30];
const GREY: RGB = [217, 217, 217];
const ACCENT: RGB = [13, 153, 255];

const canvas = (page: Page): Locator => page.getByRole('application', { name: 'Design canvas' });

async function at(page: Page, point: [number, number]): Promise<[number, number]> {
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('canvas not visible');
  return [box.x + point[0], box.y + point[1]];
}

async function drag(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const [fx, fy] = await at(page, from);
  const [tx, ty] = await at(page, to);
  await page.mouse.move(fx, fy);
  await page.mouse.down();
  await page.mouse.move(tx, ty, { steps: 6 });
  await page.mouse.up();
}

async function readPixel(page: Page, index: number, x: number, y: number): Promise<RGB> {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return page.evaluate(
    ([canvasIndex, px, py]) => {
      const element = document.querySelectorAll('canvas')[canvasIndex as number];
      const ctx = element?.getContext('2d');
      if (!element || !ctx) throw new Error('canvas not found');
      const ratio = element.width / element.clientWidth;
      const data = ctx.getImageData(Math.round((px as number) * ratio), Math.round((py as number) * ratio), 1, 1).data;
      return [data[0], data[1], data[2]] as [number, number, number];
    },
    [index, x, y],
  );
}
const pixel = (page: Page, x: number, y: number): Promise<RGB> => readPixel(page, 0, x, y);
const overlayPixel = (page: Page, x: number, y: number): Promise<RGB> => readPixel(page, 1, x, y);

function expectNear(actual: RGB, expected: RGB, tolerance = 8): void {
  const ok = actual.every((channel, i) => Math.abs(channel - (expected[i] as number)) <= tolerance);
  expect(ok, `expected about rgb(${expected.join(', ')}), got rgb(${actual.join(', ')})`).toBe(true);
}

test('multi-edit: the points of two shapes are edited at once', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'New design file' }).click();
  await expect(canvas(page)).toBeVisible();

  await canvas(page).focus();
  await page.keyboard.press('r');
  await drag(page, [200, 200], [300, 300]);
  await page.keyboard.press('r');
  await drag(page, [400, 200], [500, 300]);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Done editing points' })).toBeVisible();

  // A marquee round both shapes selects the points of both.
  await drag(page, [150, 150], [550, 350]);
  expectNear(await overlayPixel(page, 200, 200), ACCENT);
  expectNear(await overlayPixel(page, 500, 300), ACCENT);
  await expect(page.getByText('8 of 8 points selected in 2 layers')).toBeVisible();

  // Shift+Down moves every selected point 10 down, in both layers, as one step.
  expectNear(await pixel(page, 250, 205), GREY);
  await page.keyboard.press('Shift+ArrowDown');
  expectNear(await pixel(page, 250, 205), PAGE);
  expectNear(await pixel(page, 450, 205), PAGE);
  expectNear(await pixel(page, 250, 305), GREY);
  expectNear(await pixel(page, 450, 305), GREY);
  await page.keyboard.press('Control+z');
  expectNear(await pixel(page, 250, 205), GREY);
  expectNear(await pixel(page, 450, 205), GREY);

  expect(errors).toEqual([]);
});
