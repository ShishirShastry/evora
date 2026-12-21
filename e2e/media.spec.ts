import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Video fills with a real video file, in the browser: a WebM placed through
 * File → Place image or video…, its poster frame on the canvas, playing on the
 * editing canvas (the button over the selected layer, the View settings),
 * and a prototype that plays it and pauses and rewinds it with Video actions.
 *
 * The fixture, e2e/fixtures/rgb-thirds.webm (1.5 KB), is 160 × 90 and three
 * seconds long: a second of red, a second of blue, a second of green. It was
 * made with:
 *   ffmpeg -f lavfi -i color=c=red:s=160x90:r=10:d=1 -f lavfi -i color=c=blue:s=160x90:r=10:d=1
 *     -f lavfi -i color=c=lime:s=160x90:r=10:d=1 -filter_complex "[0][1][2]concat=n=3:v=1:a=0,format=yuv420p"
 *     -c:v libvpx -b:v 50k -g 10 -auto-alt-ref 0 rgb-thirds.webm
 * Video is compressed, so colours are read by which channel is strongest.
 */

const VIDEO = { name: 'rgb-thirds.webm', mimeType: 'video/webm', buffer: readFileSync(new URL('./fixtures/rgb-thirds.webm', import.meta.url)) };

type Hue = 'red' | 'green' | 'blue' | 'other';

const canvas = (page: Page): Locator => page.getByRole('application', { name: 'Design canvas' });
const stage = (page: Page): Locator => page.getByRole('application', { name: 'Prototype' });
const layers = (page: Page): Locator => page.getByRole('tree', { name: 'Layers' });
const layer = (page: Page, name: string): Locator => layers(page).getByRole('treeitem', { name, exact: true });
const field = (page: Page, label: string): Locator => page.getByRole('textbox', { name: label, exact: true });
const select = (page: Page, label: string): Locator => page.getByRole('combobox', { name: label, exact: true });
const button = (page: Page, name: string): Locator => page.getByRole('button', { name, exact: true });

async function set(page: Page, label: string, value: string): Promise<void> {
  await field(page, label).fill(value);
  await field(page, label).press('Enter');
}

async function drag(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('canvas not visible');
  await page.mouse.move(box.x + from[0], box.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 8 });
  await page.mouse.up();
}

async function menu(page: Page, group: string, item: string | RegExp, checkbox = false, submenu?: string): Promise<void> {
  await page.getByRole('button', { name: 'Main menu' }).click();
  await page.getByRole('menuitem', { name: group, exact: true }).click();
  // Some items sit one level further down, in a submenu of the group (View → Videos).
  const inner = submenu ?? group;
  if (submenu) await page.getByRole('menu', { name: group, exact: true }).getByRole('menuitem', { name: submenu, exact: true }).click();
  await page.getByRole('menu', { name: inner, exact: true }).getByRole(checkbox ? 'menuitemcheckbox' : 'menuitem', { name: item }).first().click();
}

/** The colour of a pixel of the first canvas on the page (the design canvas, or the prototype's stage). */
async function hue(page: Page, x: number, y: number): Promise<Hue> {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const [r, g, b] = await page.evaluate(
    ([px, py]) => {
      const element = document.querySelector('canvas');
      const ctx = element?.getContext('2d');
      if (!element || !ctx) throw new Error('canvas not found');
      const data = ctx.getImageData(Math.round(px as number), Math.round(py as number), 1, 1).data;
      return [data[0], data[1], data[2]] as [number, number, number];
    },
    [x, y],
  );
  const most = Math.max(r, g, b);
  if (most < 150) return 'other';
  if (r === most && g < 90 && b < 90) return 'red';
  if (g === most && r < 90 && b < 90) return 'green';
  if (b === most && r < 90 && g < 90) return 'blue';
  return 'other';
}

/** Holds still for a while: the hue stays the same all along. */
async function expectStill(page: Page, x: number, y: number, ms: number): Promise<Hue> {
  const first = await hue(page, x, y);
  const end = Date.now() + ms;
  while (Date.now() < end) {
    expect(await hue(page, x, y)).toBe(first);
    await page.waitForTimeout(100);
  }
  return first;
}

test('a real video: placed with its poster frame, played on the canvas, and played, paused and rewound in a prototype', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'New design file' }).click();
  await expect(canvas(page)).toBeVisible();
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('canvas not visible');
  const cx = Math.floor(box.width / 2);
  const cy = Math.floor(box.height / 2);

  // A 400 × 300 white frame round the middle of the view; the video lands in it.
  await canvas(page).focus();
  await page.keyboard.press('f');
  await drag(page, [cx - 200, cy - 150], [cx + 200, cy + 150]);
  await expect(layer(page, 'Frame 1')).toBeVisible();

  // Placed: a rectangle of the video's size, selected, showing its first frame (red), still.
  const chooser = page.waitForEvent('filechooser');
  await menu(page, 'File', /Place image or video/);
  await (await chooser).setFiles(VIDEO);
  await expect(layer(page, 'rgb-thirds')).toBeVisible({ timeout: 15_000 });
  await expect(field(page, 'Width')).toHaveValue('160');
  await expect(field(page, 'Height')).toHaveValue('90');
  await expect.poll(() => hue(page, cx, cy), { timeout: 15_000 }).toBe('red');
  expect(await expectStill(page, cx, cy, 1500)).toBe('red');

  // The button over the selected video plays it on the canvas: blue comes after a second, then green.
  const play = button(page, 'Play video on canvas');
  await expect(play).toBeVisible();
  await play.click();
  await expect(button(page, 'Pause video on canvas')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => hue(page, cx, cy), { timeout: 10_000 }).toBe('blue');
  // Paused, it holds its frame.
  await button(page, 'Pause video on canvas').click();
  await expect(button(page, 'Play video on canvas')).toBeVisible();
  const held = await expectStill(page, cx, cy, 1200);
  expect(held).not.toBe('other');

  // View → Play videos on canvas plays every video, from where each is; switched off, the canvas shows posters again.
  await canvas(page).focus();
  await page.keyboard.press('Escape');
  await expect(button(page, 'Play video on canvas')).toHaveCount(0);
  await menu(page, 'View', 'Play videos on canvas', true, 'Videos');
  await expect.poll(async () => (await hue(page, cx, cy)) !== held, { timeout: 10_000 }).toBe(true);
  await menu(page, 'View', 'Play videos on canvas', true, 'Videos');
  await expect.poll(() => hue(page, cx, cy), { timeout: 5_000 }).toBe('red');
  expect(await expectStill(page, cx, cy, 1200)).toBe('red');

  // View → Preview videos on hover: the video plays while the pointer is over it, and shows its poster when it leaves.
  await menu(page, 'View', 'Preview videos on hover', true, 'Videos');
  await page.mouse.move(box.x + cx + 40, box.y + cy + 20);
  await expect.poll(() => hue(page, cx, cy), { timeout: 10_000 }).toBe('blue');
  await page.mouse.move(box.x + 20, box.y + 20);
  await expect.poll(() => hue(page, cx, cy), { timeout: 5_000 }).toBe('red');
  await menu(page, 'View', 'Preview videos on hover', true, 'Videos');

  // Two black buttons in the frame: one pauses the video, one takes it back to the start.
  await canvas(page).focus();
  await page.keyboard.press('r');
  await drag(page, [cx - 190, cy - 140], [cx - 140, cy - 110]);
  await set(page, 'Fill 1 colour hex', '000000');
  await canvas(page).focus();
  await page.keyboard.press('Escape');
  await page.keyboard.press('r');
  await drag(page, [cx - 130, cy - 140], [cx - 80, cy - 110]);
  await set(page, 'Fill 1 colour hex', '000000');
  const buttons = layers(page).getByRole('treeitem', { name: /^Rectangle/ });
  await expect(buttons).toHaveCount(2);
  const names = await buttons.allInnerTexts();
  const [pauser, rewinder] = [...names].map((name) => name.trim()).sort();
  await page.getByRole('tab', { name: 'Prototype' }).click();
  for (const [name, action] of [[pauser, 'Pause'], [rewinder, 'Jump to time']] as const) {
    await layer(page, name as string).click();
    await button(page, 'Add interaction').click();
    await select(page, 'Interaction 1 action 1 type').selectOption({ label: 'Video' });
    await select(page, 'Interaction 1 action 1 video').selectOption({ label: 'rgb-thirds' });
    await select(page, 'Interaction 1 action 1 video action').selectOption({ label: action });
  }
  await expect(field(page, 'Interaction 1 action 1 video seconds')).toHaveValue('0');

  // Presented: the video plays by itself from red, through blue.
  await layer(page, 'Frame 1').click();
  await button(page, 'Present prototype').click();
  await expect(stage(page)).toBeVisible();
  const at = { x: 200, y: 150 };
  const tap = async (x: number, y: number): Promise<void> => {
    const stageBox = await stage(page).boundingBox();
    if (!stageBox) throw new Error('prototype not visible');
    await page.mouse.click(stageBox.x + x, stageBox.y + y);
  };
  await expect.poll(() => hue(page, at.x, at.y), { timeout: 10_000 }).toBe('red');
  await expect.poll(() => hue(page, at.x, at.y), { timeout: 10_000 }).toBe('blue');
  // Pause: it stays where it is.
  await tap(35, 25);
  const paused = await expectStill(page, at.x, at.y, 1500);
  expect(paused).not.toBe('other');
  // Jump to 0 s: the first frame, still paused.
  await tap(95, 25);
  await expect.poll(() => hue(page, at.x, at.y), { timeout: 5_000 }).toBe('red');
  expect(await expectStill(page, at.x, at.y, 1500)).toBe('red');
  expect(errors).toEqual([]);
});
