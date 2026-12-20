import { expect, test } from '@playwright/test';
import { button, canvas, click, draw, expectNear, layer, newFile, number, pixel, section, select, set, type RGB } from './v11-helpers';

/**
 * Slots in the real browser: a frame of a component made a slot, an instance
 * given layers of its own there, a variant switch that keeps them, and Reset
 * slot that brings the default back. What is shown is read from the canvas.
 */

const BLUE: RGB = [0, 0, 255];
const GREEN: RGB = [0, 255, 0];
const RED: RGB = [255, 0, 0];
const YELLOW: RGB = [255, 255, 0];
const WHITE: RGB = [255, 255, 255];

test('slots: make a slot, add layers in an instance, switch variant, content kept, reset', async ({ page }) => {
  const errors = await newFile(page);

  // A blue card, 200 × 100, holding a white frame that will be the slot, with a red square in it by default.
  await draw(page, 'f', [100, 100], [300, 200]);
  await set(page, 'Fill 1 colour hex', '0000FF');
  const fx = await number(page, 'X position');
  const fy = await number(page, 'Y position');
  const onCanvas = (x: number, y: number): [number, number] => [100 + x - fx, 100 + y - fy];
  await draw(page, 'f', [120, 110], [280, 190]);
  await expect(layer(page, 'Frame 2')).toHaveAttribute('aria-level', '2');
  await draw(page, 'r', [130, 120], [160, 150]);
  await set(page, 'Fill 1 colour hex', 'FF0000');
  await expect(layer(page, 'Rectangle 1')).toHaveAttribute('aria-level', '3');

  // A component, then a set of variants.
  await layer(page, 'Frame 1').click();
  await canvas(page).focus();
  await page.keyboard.press('Control+Alt+K');
  await button(page, 'Combine as variants').click();
  await expect(section(page, 'Component set')).toBeVisible();

  // The inner frame becomes a slot; the property goes on the set, for every variant.
  await layer(page, 'Frame 2').click();
  await button(page, 'Convert to slot').click();
  await expect(button(page, 'Remove slot')).toBeVisible();
  await expect(layer(page, /Frame 2/)).toContainText('Slot');

  // A second variant, a copy of the first, made green.
  await layer(page, 'Component 1').click();
  await button(page, 'Add variant').click();
  await expect(layer(page, 'Property 1=Variant 2')).toHaveAttribute('aria-selected', 'true');
  await set(page, 'Fill 1 colour hex', '00FF00');

  // An instance of the first variant.
  await page.getByRole('region', { name: 'Components' }).getByRole('button', { name: 'Insert an instance of Component 1/Property 1=Default' }).click();
  await expect(section(page, 'Instance')).toBeVisible();
  const [ix, iy] = onCanvas(await number(page, 'X position'), await number(page, 'Y position'));
  const at = (x: number, y: number): [number, number] => [ix + x, iy + y];
  expectNear(await pixel(page, ...at(10, 50)), BLUE);
  expectNear(await pixel(page, ...at(45, 35)), RED);
  expectNear(await pixel(page, ...at(120, 50)), WHITE);
  const slot = page.getByRole('group', { name: 'Slot Frame 2' });
  await expect(slot).toContainText('1 layer');
  await expect(slot.getByText('Modified')).toHaveCount(0);

  // A yellow square drawn in the instance's slot is the instance's own.
  await draw(page, 'r', at(100, 30), at(140, 70));
  await set(page, 'Fill 1 colour hex', 'FFFF00');
  await expect(page.getByRole('note', { name: 'In a slot' })).toContainText('Frame 2');
  expectNear(await pixel(page, ...at(120, 50)), YELLOW);
  await expect(slot).toContainText('2 layers');
  await expect(slot.getByText('Modified')).toBeVisible();
  // The component's own slot is unchanged.
  expectNear(await pixel(page, 220, 150), WHITE);

  // The instance switched to the green variant keeps what was put in its slot.
  await click(page, at(10, 50));
  await expect(section(page, 'Instance')).toBeVisible();
  await select(page, 'Variant Property 1').selectOption('Variant 2');
  expectNear(await pixel(page, ...at(10, 50)), GREEN);
  expectNear(await pixel(page, ...at(120, 50)), YELLOW);
  expectNear(await pixel(page, ...at(45, 35)), RED);
  await expect(page.getByRole('group', { name: 'Slot Frame 2' })).toContainText('2 layers');

  // Reset slot: the instance's square goes, the default stays.
  await page.getByRole('button', { name: 'Reset slot Frame 2' }).click();
  expectNear(await pixel(page, ...at(120, 50)), WHITE);
  expectNear(await pixel(page, ...at(45, 35)), RED);
  expectNear(await pixel(page, ...at(10, 50)), GREEN);
  await expect(page.getByRole('group', { name: 'Slot Frame 2' })).toContainText('1 layer');
  // Undo brings it back.
  await canvas(page).focus();
  await page.keyboard.press('Control+z');
  expectNear(await pixel(page, ...at(120, 50)), YELLOW);

  // Delete contents empties the slot.
  await page.getByRole('button', { name: 'Delete contents of slot Frame 2' }).click();
  expectNear(await pixel(page, ...at(45, 35)), WHITE);
  expectNear(await pixel(page, ...at(120, 50)), WHITE);
  await expect(page.getByRole('group', { name: 'Slot Frame 2' })).toContainText('0 layers');
  expect(errors).toEqual([]);
});
