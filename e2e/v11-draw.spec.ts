import { expect, test, type Page } from '@playwright/test';
import { canvas, canvasBox, click, draw, expectNear, frames, layer, layers, menu, newFile, pixel, select, set, type RGB } from './v11-helpers';

/**
 * 1.1 drawing tools in the real browser: the Brush tool, text put on a path,
 * the Shape builder and live repeats. What is drawn is read from the canvas.
 */

const RED: RGB = [255, 0, 0];
const BLUE: RGB = [0, 0, 255];

/** How many dark pixels a region of the design canvas has (CSS pixels, inclusive). */
async function ink(page: Page, x0: number, y0: number, x1: number, y1: number): Promise<number> {
  await frames(page);
  return page.evaluate(
    ([ax, ay, bx, by]) => {
      const element = document.querySelector('canvas') as HTMLCanvasElement;
      const ratio = element.width / element.clientWidth;
      const data = element.getContext('2d')?.getImageData(Math.round(ax * ratio), Math.round(ay * ratio), Math.round((bx - ax) * ratio), Math.round((by - ay) * ratio)).data;
      let n = 0;
      if (data) for (let i = 0; i < data.length; i += 4) if ((data[i] as number) + (data[i + 1] as number) + (data[i + 2] as number) < 384) n++;
      return n;
    },
    [x0, y0, x1, y1],
  );
}

/** A white frame behind what is drawn, so dark ink shows on it (the page itself is dark). */
async function backdrop(page: Page): Promise<void> {
  await draw(page, 'f', [60, 60], [640, 600]);
  await set(page, 'Fill 1 colour hex', 'FFFFFF');
  await canvas(page).focus();
  await page.keyboard.press('Escape');
}

/** A freehand stroke with the current tool, gently waving. */
async function stroke(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const box = await canvasBox(page);
  await page.mouse.move(box.x + from[0], box.y + from[1]);
  await page.mouse.down();
  const steps = 30;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await page.mouse.move(box.x + from[0] + (to[0] - from[0]) * t, box.y + from[1] + (to[1] - from[1]) * t + Math.sin(t * Math.PI) * 6);
  }
  await page.mouse.up();
}

test('brush: a brushed stroke stays an editable path with a brush setting', async ({ page }) => {
  const errors = await newFile(page);
  await backdrop(page);
  await canvas(page).focus();
  await page.keyboard.press('b');
  // The tool's own settings show while it is chosen.
  await expect(page.getByRole('region', { name: 'Brush tool' })).toBeVisible();
  const toolBrush = select(page, 'Brush tool brush');
  await toolBrush.selectOption({ index: 0 });
  const chosen = await toolBrush.inputValue();
  await stroke(page, [150, 300], [450, 300]);
  await expect(layers(page).getByRole('treeitem')).toHaveCount(2);
  const brushed = await ink(page, 140, 280, 460, 325);
  expect(brushed).toBeGreaterThan(200);

  // The layer is a vector with the brush as a stroke setting.
  await layers(page).getByRole('treeitem').nth(1).click();
  const brush = select(page, 'Brush');
  await expect(brush).toHaveValue(chosen);
  // Without the brush the same path is a plain thin stroke: less ink.
  await brush.selectOption({ label: 'None' });
  const plain = await ink(page, 140, 280, 460, 325);
  expect(plain).toBeGreaterThan(0);
  expect(plain).not.toBe(brushed);
  // A scatter brush puts marks along it, with gaps between them.
  await brush.selectOption({ label: 'Dots (scatter)' });
  await expect(page.getByRole('textbox', { name: 'Brush spacing', exact: true })).toBeVisible();
  const dots = await ink(page, 140, 280, 460, 325);
  expect(dots).toBeGreaterThan(0);
  expect(dots).not.toBe(plain);
  // Undo, twice, brings the first brush back.
  await canvas(page).focus();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(brush).toHaveValue(chosen);
  expect(errors).toEqual([]);
});

test('text on a path: the text follows the vector, which stays editable', async ({ page }) => {
  const errors = await newFile(page);
  await backdrop(page);
  // A path drawn with the Pencil, and a text away from it.
  await canvas(page).focus();
  await page.keyboard.press('Shift+P');
  await stroke(page, [150, 300], [500, 300]);
  await expect(layers(page).getByRole('treeitem')).toHaveCount(2);
  const path = layer(page, 'Vector 1');
  await expect(path).toBeVisible();
  const box = await canvasBox(page);
  await canvas(page).focus();
  await page.keyboard.press('t');
  await page.mouse.click(box.x + 150, box.y + 500);
  await page.keyboard.type('Along the path');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const before = await ink(page, 140, 480, 400, 520);
  expect(before).toBeGreaterThan(30);
  const nearPath = await ink(page, 140, 270, 520, 296);

  // Both selected, Object > Draw > Put text on path.
  await layer(page, 'Along the path').click();
  await path.click({ modifiers: ['Shift'] });
  await menu(page, 'Object', 'Put text on path');
  const section = page.getByRole('region', { name: 'Text on path' });
  await expect(section).toBeVisible();
  // The words are drawn along the path now, and no longer where the text was.
  expect(await ink(page, 140, 480, 400, 520)).toBeLessThan(5);
  expect(await ink(page, 140, 270, 520, 296)).toBeGreaterThan(nearPath + 30);

  // Below the path, flipped.
  await select(section, 'Path side').selectOption('BELOW');
  expect(await ink(page, 140, 304, 520, 330)).toBeGreaterThan(30);
  // The path is still its own layer, and the text comes off it in one step.
  await expect(layers(page).getByRole('treeitem')).toHaveCount(3);
  await menu(page, 'Object', 'Take text off path');
  await expect(section).toHaveCount(0);
  expect(await ink(page, 140, 480, 400, 520)).toBeGreaterThan(30);
  expect(errors).toEqual([]);
});

test('shape builder: merge the overlap, remove a region with Alt, merge across a drag', async ({ page }) => {
  const errors = await newFile(page);
  const EMPTY = await pixel(page, 125, 125);
  await draw(page, 'r', [100, 100], [200, 200]);
  await set(page, 'Fill 1 colour hex', 'FF0000');
  await draw(page, 'r', [150, 150], [250, 250]);
  await set(page, 'Fill 1 colour hex', '0000FF');
  await canvas(page).focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Shift+M');

  // A click on the overlap makes it a shape of its own, in the top shape's colour.
  await click(page, [175, 175]);
  await expect(layers(page).getByRole('treeitem')).toHaveCount(3);
  expectNear(await pixel(page, 175, 175), BLUE);
  expectNear(await pixel(page, 125, 125), RED);
  expectNear(await pixel(page, 225, 225), BLUE);

  // Alt-click removes a region: the red-only part goes.
  await canvas(page).focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Shift+M');
  await click(page, [120, 120], { modifiers: ['Alt'] });
  expectNear(await pixel(page, 125, 125), EMPTY);
  expectNear(await pixel(page, 175, 175), BLUE);
  await expect(layers(page).getByRole('treeitem')).toHaveCount(2);

  // Undo puts it back, one step per press.
  await canvas(page).focus();
  await page.keyboard.press('Control+z');
  expectNear(await pixel(page, 125, 125), RED);
  await page.keyboard.press('Control+z');
  await expect(layers(page).getByRole('treeitem')).toHaveCount(2);

  // A drag across every region merges them all into one shape.
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Shift+M');
  const b = await canvasBox(page);
  await page.mouse.move(b.x + 120, b.y + 120);
  await page.mouse.down();
  await page.mouse.move(b.x + 175, b.y + 175, { steps: 6 });
  await page.mouse.move(b.x + 230, b.y + 230, { steps: 6 });
  await page.mouse.up();
  await expect(layers(page).getByRole('treeitem')).toHaveCount(1);
  const merged = await pixel(page, 125, 125);
  expectNear(await pixel(page, 225, 225), merged);
  expectNear(await pixel(page, 175, 175), merged);
  expectNear(await pixel(page, 225, 125), EMPTY);
  expect(errors).toEqual([]);
});

test('repeat: a live row of copies, its count and step, then flattened into layers', async ({ page }) => {
  const errors = await newFile(page);
  const EMPTY = await pixel(page, 120, 120);
  await draw(page, 'r', [100, 100], [140, 140]);
  await set(page, 'Fill 1 colour hex', 'FF0000');
  await menu(page, 'Object', 'Repeat in a row');
  const section = page.getByRole('region', { name: 'Repeat (row)' });
  await expect(section).toBeVisible();
  // Three copies, each the width plus 10 along: 100, 150, 200.
  await expect(page.getByRole('textbox', { name: 'Repeat count', exact: true })).toHaveValue('3');
  expectNear(await pixel(page, 120, 120), RED);
  expectNear(await pixel(page, 170, 120), RED);
  expectNear(await pixel(page, 220, 120), RED);
  expectNear(await pixel(page, 270, 120), EMPTY);
  expectNear(await pixel(page, 145, 120), EMPTY);
  // The copies are drawn, not layers.
  await expect(layers(page).getByRole('treeitem')).toHaveCount(1);

  // Five copies 60 apart, stepping down 10 each.
  await set(page, 'Repeat count', '5');
  await set(page, 'Repeat step X', '60');
  await set(page, 'Repeat step Y', '10');
  expectNear(await pixel(page, 120 + 240, 120 + 40), RED);
  expectNear(await pixel(page, 150, 120), EMPTY);

  // Flatten repeat makes them five layers, the same on the canvas.
  await menu(page, 'Object', 'Flatten repeat');
  await expect(layers(page).getByRole('treeitem')).toHaveCount(5);
  await expect(section).toHaveCount(0);
  expectNear(await pixel(page, 120 + 240, 120 + 40), RED);

  // Around a centre: eight copies of a new square in a ring.
  await draw(page, 'r', [500, 300], [520, 320]);
  await set(page, 'Fill 1 colour hex', '0000FF');
  await menu(page, 'Object', 'Repeat around a centre');
  const radial = page.getByRole('region', { name: 'Repeat (radial)' });
  await expect(radial).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Repeat count', exact: true })).toHaveValue('8');
  expectNear(await pixel(page, 510, 310), BLUE);
  // Eight squares of 20 × 20 in a ring: far more blue round it than the one square's 400 pixels.
  const blue = async (): Promise<number> =>
    page.evaluate(() => {
      const element = document.querySelector('canvas') as HTMLCanvasElement;
      const ratio = element.width / element.clientWidth;
      const data = element.getContext('2d')?.getImageData(Math.round(400 * ratio), Math.round(200 * ratio), Math.round(220 * ratio), Math.round(220 * ratio)).data;
      let n = 0;
      if (data) for (let i = 0; i < data.length; i += 4) if ((data[i] as number) < 60 && (data[i + 2] as number) > 200) n++;
      return n / (ratio * ratio);
    });
  await expect.poll(blue).toBeGreaterThan(400 * 4);
  // Two copies: much less.
  await set(page, 'Repeat count', '2');
  await expect.poll(blue).toBeLessThan(400 * 2 + 50);
  expect(errors).toEqual([]);
});
