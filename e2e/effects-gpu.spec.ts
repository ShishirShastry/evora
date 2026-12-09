import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Schema 28: shader and pattern fills, noise, glass and progressive blur,
 * set through the properties panel and checked on the canvas's own pixels.
 */

type RGB = [number, number, number];

const PAGE: RGB = [30, 30, 30];

const canvas = (page: Page): Locator => page.getByRole('application', { name: 'Design canvas' });
const field = (page: Page, label: string): Locator => page.getByRole('textbox', { name: label, exact: true });
const select = (page: Page, label: string): Locator => page.getByRole('combobox', { name: label, exact: true });

async function drawRectangle(page: Page, from: [number, number], to: [number, number], tool = 'r'): Promise<void> {
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('canvas not visible');
  await canvas(page).focus();
  await page.keyboard.press(tool);
  await page.mouse.move(box.x + from[0], box.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 6 });
  await page.mouse.up();
}

async function set(page: Page, label: string, value: string): Promise<void> {
  await field(page, label).fill(value);
  await field(page, label).press('Enter');
}

/** RGB of pixels of the design canvas, after the next repaint. */
async function pixels(page: Page, points: readonly [number, number][]): Promise<RGB[]> {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return page.evaluate((list) => {
    const element = document.querySelector('canvas');
    const ctx = element?.getContext('2d');
    if (!element || !ctx) throw new Error('design canvas not found');
    const ratio = element.width / element.clientWidth;
    return list.map(([x, y]) => {
      const data = ctx.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data;
      return [data[0], data[1], data[2]] as [number, number, number];
    });
  }, points as [number, number][]);
}

const near = (a: RGB, b: RGB, tolerance = 10): boolean => a.every((v, i) => Math.abs(v - (b[i] as number)) <= tolerance);
const row = (y: number, x0: number, x1: number, step = 1): [number, number][] => Array.from({ length: Math.floor((x1 - x0) / step) }, (_, i) => [x0 + i * step, y]);

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New design file' }).click();
  await expect(canvas(page)).toBeVisible();
});

test('a shader fill paints colours across the layer, and a custom shader runs', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await drawRectangle(page, [100, 100], [400, 300]);
  await select(page, 'Fill 1 type').selectOption('SHADER');
  const [a, b] = await pixels(page, [
    [130, 130],
    [370, 270],
  ]);
  expect(near(a as RGB, [217, 217, 217])).toBe(false);
  expect(near(a as RGB, b as RGB, 4)).toBe(false);

  await select(page, 'Fill 1 shader').selectOption('CUSTOM');
  await page.getByRole('textbox', { name: 'Fill 1 GLSL' }).fill('void main() { gl_FragColor = vec4(1.0, 0.0, 0.0, 1.0); }');
  await page.getByRole('textbox', { name: 'Fill 1 GLSL' }).press('Control+Enter');
  const [red] = await pixels(page, [[250, 200]]);
  expect(near(red as RGB, [255, 0, 0], 2)).toBe(true);

  // A shader that does not compile says why, and the fill falls back to its colours.
  await page.getByRole('textbox', { name: 'Fill 1 GLSL' }).fill('void main() { gl_FragColor = vec4(1.0) }');
  await page.getByRole('textbox', { name: 'Fill 1 GLSL' }).press('Control+Enter');
  await expect(page.getByRole('alert')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a pattern fill repeats another layer', async ({ page }) => {
  await drawRectangle(page, [600, 100], [620, 120], 'o');
  await set(page, 'Fill 1 colour hex', 'FF0000');
  await drawRectangle(page, [100, 100], [400, 300]);
  await select(page, 'Fill 1 type').selectOption('PATTERN');
  await set(page, 'Fill 1 spacing across', '20');
  await set(page, 'Fill 1 spacing down', '20');
  const line = await pixels(page, row(110, 100, 400));
  const reds = line.filter((p) => near(p, [255, 0, 0], 40)).length;
  const gaps = line.filter((p) => near(p, PAGE, 12)).length;
  // Dots 20 wide with gaps 20 wide: about half and half.
  expect(reds).toBeGreaterThan(80);
  expect(gaps).toBeGreaterThan(80);
});

test('noise inks part of a layer, and glass shows what is behind it', async ({ page }) => {
  await drawRectangle(page, [100, 100], [400, 300]);
  await set(page, 'Fill 1 colour hex', 'FFFFFF');
  await page.getByRole('button', { name: 'Add effect' }).click();
  await select(page, 'Effect 1 type').selectOption('NOISE');
  await set(page, 'Effect 1 noise opacity', '100');
  const line = await pixels(page, row(200, 120, 380));
  const dark = line.filter((p) => p[0] < 60).length;
  const light = line.filter((p) => p[0] > 200).length;
  expect(dark).toBeGreaterThan(60);
  expect(light).toBeGreaterThan(60);
  // Outside the layer there is no grain.
  const [outside] = await pixels(page, [[450, 200]]);
  expect(near(outside as RGB, PAGE, 2)).toBe(true);

  // A pane of glass over a red square shows red through it.
  await drawRectangle(page, [500, 100], [700, 300]);
  await set(page, 'Fill 1 colour hex', 'FF0000');
  await drawRectangle(page, [550, 150], [650, 250]);
  await set(page, 'Fill 1 opacity', '0');
  await page.getByRole('button', { name: 'Add effect' }).click();
  await select(page, 'Effect 1 type').selectOption('GLASS');
  const [middle] = await pixels(page, [[600, 200]]);
  expect((middle as RGB)[0]).toBeGreaterThan(200);
  expect((middle as RGB)[1]).toBeLessThan(80);
});

test('a progressive blur is sharp at its start and soft at its end', async ({ page }) => {
  await drawRectangle(page, [200, 100], [400, 300]);
  await set(page, 'Fill 1 colour hex', 'FFFFFF');
  await page.getByRole('button', { name: 'Add effect' }).click();
  await select(page, 'Effect 1 type').selectOption('LAYER_BLUR');
  await select(page, 'Effect 1 blur kind').selectOption('PROGRESSIVE');
  await set(page, 'Effect 1 start radius', '0');
  await set(page, 'Effect 1 end radius', '20');
  await set(page, 'Effect 1 direction', '0');
  // Just outside the left edge stays the page; just outside the right edge has the blur's glow.
  const [left, right] = await pixels(page, [
    [194, 200],
    [406, 200],
  ]);
  expect(near(left as RGB, PAGE, 6)).toBe(true);
  expect((right as RGB)[0]).toBeGreaterThan(PAGE[0] + 25);
});
