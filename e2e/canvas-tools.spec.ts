import { expect, test, type Page } from '@playwright/test';
import { button, canvas, canvasBox, click, drag, draw, field, layer, newFile } from './v11-helpers';

/** The everyday canvas tools of 2.2: sections, quick-add, pausing snapping, the pixel grid and spacing between layers. */

const SHOTS = process.env.EVORA_SHOTS;
async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test('a section is drawn over layers, takes them in, and is renamed on the canvas', async ({ page }) => {
  const errors = await newFile(page);
  await draw(page, 'r', [200, 200], [300, 300]);
  await draw(page, 'f', [350, 200], [500, 350]);
  await click(page, [700, 600]);
  await canvas(page).press('Shift+S');
  await expect(button(page, 'Section')).toHaveAttribute('aria-pressed', 'true');
  await drag(page, [150, 150], [560, 420]);
  await expect(layer(page, 'Section 1')).toHaveAttribute('aria-selected', 'true');
  await expect(layer(page, 'Rectangle 1')).toHaveAttribute('aria-level', '2');
  await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-level', '2');
  await shot(page, 'section');
  await click(page, [170, 135], { clickCount: 2 });
  const name = field(page, 'Name on the canvas');
  await expect(name).toBeFocused();
  await name.fill('Sign in');
  await name.press('Enter');
  await expect(layer(page, 'Sign in')).toBeVisible();
  // Dragged out, the rectangle is on the page again.
  await drag(page, [250, 250], [700, 250]);
  await expect(layer(page, 'Rectangle 1')).toHaveAttribute('aria-level', '1');
  await canvas(page).press('Control+-');
  await canvas(page).press('Control+-');
  await canvas(page).press('Control+-');
  await canvas(page).press('Control+-');
  await click(page, [900, 600]);
  await shot(page, 'section-small');
  expect(errors).toEqual([]);
});

test('the "+" beside a selected frame adds copies in a row', async ({ page }) => {
  const errors = await newFile(page);
  await draw(page, 'f', [150, 250], [250, 400]);
  const box = await canvasBox(page);
  await page.mouse.move(box.x + 200, box.y + 300);
  await shot(page, 'quick-add');
  await click(page, [274, 325]);
  await expect(layer(page, 'Frame 1')).toHaveCount(2);
  const first = Number(await field(page, 'X position').inputValue());
  await expect(field(page, 'Width')).toHaveValue('100');
  // The next is as far from the second as the second is from the first.
  await click(page, [474, 325]);
  await expect(layer(page, 'Frame 1')).toHaveCount(3);
  await expect(field(page, 'X position')).toHaveValue(String(first + 200));
  await canvas(page).press('Control+z');
  await expect(layer(page, 'Frame 1')).toHaveCount(2);
  expect(errors).toEqual([]);
});
