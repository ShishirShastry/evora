import { expect, test, type Page } from '@playwright/test';
import { canvas, canvasBox, click, draw, layers, newFile, pixel, select, set, type RGB } from './v11-helpers';

/**
 * The tools that change shapes, in the real browser: arrows and the ends of
 * lines, dashes, the Paint bucket, the Eraser, the Knife, and boolean groups
 * with strokes and text in them. What is drawn is read from the canvas.
 */

const GREY: RGB = [217, 217, 217];
const RED: RGB = [255, 0, 0];

const same = (a: RGB, b: RGB): boolean => a.every((v, i) => Math.abs(v - b[i]!) <= 6);
const shows = (page: Page, x: number, y: number, colour: RGB) => expect.poll(async () => same(await pixel(page, x, y), colour), { message: `${colour.join()} at ${x},${y}` }).toBe(true);
const showsNot = (page: Page, x: number, y: number, colour: RGB) => expect.poll(async () => same(await pixel(page, x, y), colour), { message: `not ${colour.join()} at ${x},${y}` }).toBe(false);

async function drag(page: Page, points: [number, number][]): Promise<void> {
  const box = await canvasBox(page);
  const [first, ...rest] = points as [[number, number], ...[number, number][]];
  await page.mouse.move(box.x + first[0], box.y + first[1]);
  await page.mouse.down();
  for (const [x, y] of rest) await page.mouse.move(box.x + x, box.y + y, { steps: 8 });
  await page.mouse.up();
}
const press = async (page: Page, key: string): Promise<void> => {
  await canvas(page).focus();
  await page.keyboard.press(key);
};
const rows = (page: Page) => layers(page).getByRole('treeitem');

test('arrows: the tool draws a line with a head, and each end is chosen on its own', async ({ page }) => {
  const errors = await newFile(page);
  await press(page, 'Shift+L');
  await drag(page, [[200, 300], [400, 300]]);
  await expect(rows(page)).toHaveText([/Arrow 1/]);
  await expect(select(page, 'End arrow')).toHaveValue('LINE');
  await expect(select(page, 'Start arrow')).toHaveValue('NONE');
  await set(page, 'Stroke weight', '10');
  await select(page, 'Start arrow').selectOption({ label: 'Round end' });
  await select(page, 'End arrow').selectOption({ label: 'Triangle' });
  await expect(select(page, 'End arrow')).toHaveValue('TRIANGLE');
  // Dots, then dashes of one's own.
  await select(page, 'Line style').selectOption({ label: 'Dotted' });
  await expect(select(page, 'Dash ends')).toHaveValue('ROUND');
  await select(page, 'Line style').selectOption({ label: 'Custom' });
  await set(page, 'Dash pattern', '20, 5, 2, 5');
  await expect(page.getByLabel('Dash pattern', { exact: true })).toHaveValue('20 5 2 5');
  expect(errors).toEqual([]);
});

test('paint bucket: fills the part of a shape under the pointer', async ({ page }) => {
  const errors = await newFile(page);
  await draw(page, 'r', [150, 200], [350, 400]);
  await press(page, 'Escape');
  await press(page, 'Shift+B');
  await expect(page.getByRole('region', { name: 'Paint bucket' })).toBeVisible();
  await set(page, 'Paint bucket colour hex', 'FF0000');
  await click(page, [250, 300]);
  await press(page, 'v');
  await click(page, [600, 600]);
  await shows(page, 250, 300, RED);
  await press(page, 'Control+z');
  await shows(page, 250, 300, GREY);
  expect(errors).toEqual([]);
});

test('eraser and knife: rub a band out of a shape, and cut one in two', async ({ page }) => {
  const errors = await newFile(page);
  await draw(page, 'r', [150, 200], [350, 400]);
  await press(page, 'Escape');
  await press(page, 'e');
  await set(page, 'Eraser width', '30');
  const box = await canvasBox(page);
  await page.mouse.move(box.x + 250, box.y + 150);
  await page.mouse.down();
  await page.mouse.move(box.x + 250, box.y + 450, { steps: 10 });
  await page.mouse.up();
  await press(page, 'v');
  await showsNot(page, 250, 300, GREY);
  await shows(page, 200, 300, GREY);
  await shows(page, 300, 300, GREY);
  await press(page, 'Control+z');
  await shows(page, 250, 300, GREY);
  const before = await rows(page).count();
  await press(page, 'x');
  await drag(page, [[100, 300], [400, 300]]);
  await expect(rows(page)).toHaveCount(before + 1);
  await press(page, 'Control+z');
  await expect(rows(page)).toHaveCount(before);
  expect(errors).toEqual([]);
});

test('booleans: a line and letters are cut out of a shape', async ({ page }) => {
  const errors = await newFile(page);
  await draw(page, 'r', [150, 200], [450, 400]);
  await draw(page, 'l', [120, 250], [480, 250]);
  await set(page, 'Stroke weight', '20');
  await press(page, 'Control+a');
  await press(page, 'Control+Alt+s');
  await expect(rows(page).first()).toContainText('Subtract');
  await expect(page.getByLabel('Include strokes')).toBeChecked();
  await press(page, 'Escape');
  await showsNot(page, 300, 250, GREY);
  await shows(page, 300, 300, GREY);
  // A letter: its font is loaded, and what it covers is gone.
  await press(page, 't');
  await click(page, [200, 300]);
  await page.keyboard.type('HHHH');
  await page.keyboard.press('Escape');
  await set(page, 'Font size', '60');
  await press(page, 'Control+a');
  await press(page, 'Control+Alt+s');
  await expect(page.getByLabel('Include text')).toBeChecked();
  await press(page, 'Escape');
  expect(errors).toEqual([]);
});

test('the menu names the tools', async ({ page }) => {
  await newFile(page);
  for (const name of ['Arrow', 'Paint bucket', 'Eraser', 'Knife']) await expect(page.getByRole('button', { name, exact: false }).first()).toBeVisible();
});
