import { expect, test, type Page } from '@playwright/test';
import { button, canvas, canvasBox, draw, field, layer, newFile, number, select, set } from './v11-helpers';

/**
 * 1.1 canvas layout conveniences in the real browser: padding and gap
 * handles on an Auto Layout frame, the aspect-ratio lock and frame presets.
 */

/** Where a world point is on the canvas, from a layer drawn at a known canvas point. */
async function origin(page: Page, canvasX: number, canvasY: number): Promise<{ x: number; y: number }> {
  return { x: canvasX - (await number(page, 'X position')), y: canvasY - (await number(page, 'Y position')) };
}

async function pointer(page: Page, at: [number, number]): Promise<void> {
  const box = await canvasBox(page);
  await page.mouse.move(box.x + at[0], box.y + at[1], { steps: 2 });
}

test('padding and gap handles: drag a padding, drag the gap, double-click to type', async ({ page }) => {
  const errors = await newFile(page);
  await draw(page, 'r', [150, 150], [210, 210]);
  const o = await origin(page, 150, 150);
  await draw(page, 'r', [250, 150], [310, 210]);
  await canvas(page).focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Shift+A');
  await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-selected', 'true');
  await set(page, 'Horizontal padding', '20');
  await set(page, 'Vertical padding', '20');
  await set(page, 'Spacing between items', '20');
  await expect(field(page, 'Width')).toHaveValue('180');
  await expect(field(page, 'Height')).toHaveValue('100');
  const fx = (await number(page, 'X position')) + o.x;
  const fy = (await number(page, 'Y position')) + o.y;

  // Hovering over the frame shows the bars; the left one sits in the middle of the left padding.
  await pointer(page, [fx + 90, fy + 50]);
  const box = await canvasBox(page);
  await page.mouse.move(box.x + fx + 10, box.y + fy + 50, { steps: 3 });
  await page.mouse.down();
  await page.mouse.move(box.x + fx + 25, box.y + fy + 50, { steps: 5 });
  await page.mouse.up();
  // Dragged 15 inwards: the left padding is 35 and the hugging frame 15 wider; the right one is as it was.
  await expect(field(page, 'Left padding')).toHaveValue('35');
  await expect(field(page, 'Right padding')).toHaveValue('20');
  await expect(field(page, 'Width')).toHaveValue('195');
  await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-selected', 'true');

  // The gap's bar is in the middle of the gap, now 35 + 60 + 10 from the frame's left edge.
  await pointer(page, [fx + 100, fy + 30]);
  await page.mouse.move(box.x + fx + 105, box.y + fy + 50, { steps: 3 });
  await page.mouse.down();
  await page.mouse.move(box.x + fx + 115, box.y + fy + 50, { steps: 5 });
  await page.mouse.up();
  await expect(field(page, 'Spacing between items')).toHaveValue('30');
  await expect(field(page, 'Width')).toHaveValue('205');

  // Double-clicking the top bar opens a field on the canvas; Enter sets the value.
  await pointer(page, [fx + 100, fy + 60]);
  await page.mouse.dblclick(box.x + fx + 102, box.y + fy + 10);
  const editor = page.getByRole('textbox', { name: 'Padding top' });
  await expect(editor).toBeFocused();
  await editor.fill('8');
  await editor.press('Enter');
  await expect(editor).toHaveCount(0);
  await expect(field(page, 'Top padding')).toHaveValue('8');
  await expect(field(page, 'Height')).toHaveValue('88');
  await expect(canvas(page)).toBeFocused();

  // Each change was its own undo step.
  await page.keyboard.press('Control+z');
  await expect(field(page, 'Top padding')).toHaveValue('20');
  await page.keyboard.press('Control+z');
  await expect(field(page, 'Spacing between items')).toHaveValue('20');
  expect(errors).toEqual([]);
});

test('aspect lock: typed sizes and resize handles keep the proportions while it is on', async ({ page }) => {
  const errors = await newFile(page);
  await draw(page, 'r', [100, 100], [300, 200]);
  await expect(field(page, 'Width')).toHaveValue('200');
  await expect(field(page, 'Height')).toHaveValue('100');
  const lock = button(page, 'Constrain proportions');
  await expect(lock).toHaveAttribute('aria-pressed', 'false');
  await lock.click();
  await expect(lock).toHaveAttribute('aria-pressed', 'true');

  // A typed width brings the height with it, and a typed height the width.
  await set(page, 'Width', '300');
  await expect(field(page, 'Height')).toHaveValue('150');
  await set(page, 'Height', '50');
  await expect(field(page, 'Width')).toHaveValue('100');

  // Dragging the right edge's handle keeps the ratio too, as Shift would.
  await set(page, 'Width', '200');
  await expect(field(page, 'Height')).toHaveValue('100');
  const o = await origin(page, 100, 100);
  const x = (await number(page, 'X position')) + o.x;
  const y = (await number(page, 'Y position')) + o.y;
  const box = await canvasBox(page);
  await page.mouse.move(box.x + x + 200, box.y + y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + x + 300, box.y + y + 100, { steps: 6 });
  await page.mouse.up();
  await expect(field(page, 'Width')).toHaveValue('300');
  await expect(field(page, 'Height')).toHaveValue('150');

  // Unlocked, a typed width changes the width only.
  await lock.click();
  await expect(lock).toHaveAttribute('aria-pressed', 'false');
  await set(page, 'Width', '100');
  await expect(field(page, 'Height')).toHaveValue('150');
  expect(errors).toEqual([]);
});

test('frame presets: the Frame tool lists sizes, a preset makes a frame, Resize to preset and orientation', async ({ page }) => {
  const errors = await newFile(page);
  await canvas(page).focus();
  await page.keyboard.press('f');
  const presets = page.getByRole('region', { name: 'Frame presets' });
  await expect(presets).toBeVisible();
  // Phone is open; other groups open on a click.
  await presets.getByRole('list', { name: 'Phone presets' }).getByRole('button', { name: /^iPhone 16\s*393×852$/ }).click();
  await expect(layer(page, 'iPhone 16')).toHaveAttribute('aria-selected', 'true');
  await expect(field(page, 'Width')).toHaveValue('393');
  await expect(field(page, 'Height')).toHaveValue('852');
  // The tool goes back to Move, so the list is replaced by the frame's properties.
  await expect(presets).toHaveCount(0);
  const resize = select(page, 'Resize to preset');
  await expect(resize).toHaveValue('iPhone 16');

  // Landscape swaps width and height; Portrait swaps them back.
  await expect(button(page, 'Portrait')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Landscape').click();
  await expect(field(page, 'Width')).toHaveValue('852');
  await expect(field(page, 'Height')).toHaveValue('393');
  await expect(button(page, 'Landscape')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Portrait').click();
  await expect(field(page, 'Width')).toHaveValue('393');

  // Resize to another preset, then a second preset frame goes beside the first rather than on it.
  // Resizing to a preset keeps the frame's orientation: Desktop on a portrait frame is 1024 by 1440.
  await resize.selectOption('Desktop');
  await expect(field(page, 'Width')).toHaveValue('1024');
  await expect(field(page, 'Height')).toHaveValue('1440');
  await button(page, 'Landscape').click();
  await expect(field(page, 'Width')).toHaveValue('1440');
  await expect(resize).toHaveValue('Desktop');
  const firstX = await number(page, 'X position');
  await canvas(page).focus();
  await page.keyboard.press('f');
  await presets.getByRole('button', { name: 'Tablet', exact: true }).click();
  await presets.getByRole('list', { name: 'Tablet presets' }).getByRole('button', { name: /^iPad mini 8\.3/ }).click();
  await expect(layer(page, 'iPad mini 8.3')).toHaveAttribute('aria-selected', 'true');
  expect(await number(page, 'X position')).toBeGreaterThanOrEqual(firstX + 1440);
  expect(errors).toEqual([]);
});
