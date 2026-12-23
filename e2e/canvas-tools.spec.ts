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

test('evenly spaced layers: the bar between them changes every gap', async ({ page }) => {
  const errors = await newFile(page);
  for (const x of [150, 260, 370]) await draw(page, 'r', [x, 250], [x + 80, 330]);
  await canvas(page).press('Control+a');
  const box = await canvasBox(page);
  await page.mouse.move(box.x + 245, box.y + 290);
  await shot(page, 'even');
  await layer(page, 'Rectangle 3').click();
  const before = Number(await field(page, 'X position').inputValue());
  await canvas(page).press('Control+a');
  await drag(page, [245, 290], [255, 290]);
  // Half of the first gap is before its bar: 10 further along is 20 more for each of the two gaps.
  await layer(page, 'Rectangle 3').click();
  await expect(field(page, 'X position')).toHaveValue(String(before + 40));
  await canvas(page).press('Control+z');
  await layer(page, 'Rectangle 3').click();
  await expect(field(page, 'X position')).toHaveValue(String(before));
  expect(errors).toEqual([]);
});

test('the pixel grid shows from 400% and is switched with its shortcut', async ({ page }) => {
  const errors = await newFile(page);
  await draw(page, 'r', [300, 300], [400, 380]);
  const zoom = field(page, 'Zoom percentage');
  await zoom.fill('800');
  await zoom.press('Enter');
  await canvas(page).focus();
  /** How many pixels of a strip across the overlay are painted. */
  const painted = (): Promise<number> =>
    page.evaluate(() => {
      const overlay = document.querySelector('canvas[aria-label="Design canvas"]') as HTMLCanvasElement;
      const data = overlay.getContext('2d')!.getImageData(5, 5, 400, 40).data;
      let count = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) count++;
      return count;
    });
  await expect.poll(painted).toBeGreaterThan(400 * 4);
  await shot(page, 'pixel-grid');
  await canvas(page).press("Shift+'");
  await expect.poll(painted).toBe(0);
  await page.reload();
  await expect(canvas(page)).toBeVisible();
  await expect(field(page, 'Zoom percentage')).toHaveValue('800');
  await expect.poll(painted).toBe(0);
  expect(errors).toEqual([]);
});
