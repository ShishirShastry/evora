import { expect, test, type Page } from '@playwright/test';
import { button, canvas, draw, field, layer, layers, menu, newFile, set } from './v11-helpers';

/**
 * Canvas layout shortcuts in the real browser: Frame selection, Resize to
 * fit, Tidy up and the nudge amount. Positions and sizes are read from the
 * Design panel, and each change to the document is one undo step.
 */

type Box = [x: number, y: number, width: number, height: number];
const FIELDS = ['X position', 'Y position', 'Width', 'Height'] as const;

async function expectSelected(page: Page, box: Box): Promise<void> {
  for (const [i, label] of FIELDS.entries()) await expect(field(page, label), label).toHaveValue(String(box[i]));
}

/** Selects each layer in the Layers panel and checks its position and size. */
async function expectBoxes(page: Page, boxes: Record<string, Box>): Promise<void> {
  for (const [name, box] of Object.entries(boxes)) {
    await test.step(`${name} is at ${box.join(', ')}`, async () => {
      await layer(page, name).click();
      await expect(layer(page, name)).toHaveAttribute('aria-selected', 'true');
      await expectSelected(page, box);
    });
  }
}

/** Draws a rectangle and gives it an exact position and size. */
async function rectangle(page: Page, name: string, box: Box): Promise<void> {
  await draw(page, 'r', [600, 500], [640, 540]);
  await expect(layer(page, name)).toHaveAttribute('aria-selected', 'true');
  await place(page, box);
}

async function place(page: Page, box: Box): Promise<void> {
  for (const [i, label] of FIELDS.entries()) await set(page, label, String(box[i]));
  await expectSelected(page, box);
}

/** Presses keys with the canvas focused. */
async function press(page: Page, keys: string): Promise<void> {
  await canvas(page).focus();
  await page.keyboard.press(keys);
}

test('Frame selection wraps layers in their bounds and Resize to fit closes a frame round them', async ({ page }) => {
  const errors = await newFile(page);
  const loose: Record<string, Box> = { 'Rectangle 1': [100, 100, 60, 40], 'Rectangle 2': [200, 180, 100, 50] };
  for (const [name, box] of Object.entries(loose)) await rectangle(page, name, box);

  await press(page, 'Control+a');
  await press(page, 'Control+Alt+g');
  await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-selected', 'true');
  await expectSelected(page, [100, 100, 200, 130]);
  await expect(layer(page, 'Rectangle 1')).toHaveAttribute('aria-level', '2');
  // The layers have not moved on the page: these are their places in the frame.
  await expectBoxes(page, { 'Rectangle 1': [0, 0, 60, 40], 'Rectangle 2': [100, 80, 100, 50] });

  await press(page, 'Control+z');
  await expect(layers(page).getByRole('treeitem')).toHaveCount(2);
  await expectBoxes(page, loose);
  await press(page, 'Control+Shift+z');
  await expect(layer(page, 'Frame 1')).toBeVisible();

  // A frame with room to spare on every side shrinks to its layers, which stay put on the page.
  await layer(page, 'Rectangle 1').click();
  await place(page, [30, 20, 60, 40]);
  await layer(page, 'Frame 1').click();
  await place(page, [100, 100, 400, 300]);
  const roomy: Record<string, Box> = { 'Rectangle 1': [30, 20, 60, 40], 'Rectangle 2': [100, 80, 100, 50], 'Frame 1': [100, 100, 400, 300] };
  await expectBoxes(page, roomy);
  await press(page, 'Control+Alt+Shift+r');
  await expectSelected(page, [130, 120, 170, 110]);
  await expectBoxes(page, { 'Rectangle 1': [0, 0, 60, 40], 'Rectangle 2': [70, 60, 100, 50] });

  await press(page, 'Control+z');
  await expectBoxes(page, roomy);
  expect(errors).toEqual([]);
});

test('Tidy up evens out a rough row by its shortcut and a rough grid from the menu', async ({ page }) => {
  const errors = await newFile(page);
  // Gaps of 20 and 51: their average is 36 in whole pixels.
  const row: Record<string, Box> = { 'Rectangle 1': [0, 0, 40, 40], 'Rectangle 2': [60, 6, 60, 40], 'Rectangle 3': [171, -4, 40, 40] };
  for (const [name, box] of Object.entries(row)) await rectangle(page, name, box);
  await press(page, 'Control+a');
  await press(page, 'Control+Alt+Shift+t');
  await expectBoxes(page, { 'Rectangle 1': [0, -4, 40, 40], 'Rectangle 2': [76, -4, 60, 40], 'Rectangle 3': [172, -4, 40, 40] });
  await press(page, 'Control+z');
  await expectBoxes(page, row);

  // Two by two, with 18 between the columns and between the rows.
  const grid: Record<string, Box> = { 'Rectangle 1': [0, 0, 40, 40], 'Rectangle 2': [62, 6, 60, 40], 'Rectangle 3': [4, 70, 40, 40], 'Rectangle 4': [71, 64, 60, 40] };
  await layer(page, 'Rectangle 2').click();
  await place(page, grid['Rectangle 2'] as Box);
  await layer(page, 'Rectangle 3').click();
  await place(page, grid['Rectangle 3'] as Box);
  await rectangle(page, 'Rectangle 4', grid['Rectangle 4'] as Box);
  await press(page, 'Control+a');
  await menu(page, 'Arrange', /^Tidy up/);
  await expectBoxes(page, { 'Rectangle 1': [0, 0, 40, 40], 'Rectangle 2': [58, 0, 60, 40], 'Rectangle 3': [0, 58, 40, 40], 'Rectangle 4': [58, 58, 60, 40] });
  await press(page, 'Control+z');
  await expectBoxes(page, grid);
  expect(errors).toEqual([]);
});

test('Nudge amount: the arrow keys use the new distances, also after a reload', async ({ page }) => {
  const errors = await newFile(page);
  await rectangle(page, 'Rectangle 1', [100, 100, 60, 40]);
  await press(page, 'ArrowRight');
  await expectSelected(page, [101, 100, 60, 40]);
  await press(page, 'Shift+ArrowDown');
  await expectSelected(page, [101, 110, 60, 40]);

  await menu(page, 'Edit', /^Nudge amount/);
  const dialog = page.getByRole('dialog', { name: 'Nudge amount' });
  await expect(field(dialog, 'Small nudge')).toHaveValue('1');
  await expect(field(dialog, 'Big nudge')).toHaveValue('10');
  await set(dialog, 'Small nudge', '3');
  await set(dialog, 'Big nudge', '25');
  await button(dialog, 'Done').click();
  await expect(dialog).toHaveCount(0);

  // Changing the amounts is not an undo step: the first undo takes back the last nudge.
  await press(page, 'Control+z');
  await expectSelected(page, [101, 100, 60, 40]);
  await press(page, 'ArrowRight');
  await expectSelected(page, [104, 100, 60, 40]);
  await press(page, 'Shift+ArrowDown');
  await expectSelected(page, [104, 125, 60, 40]);
  await press(page, 'Control+z');
  await expectSelected(page, [104, 100, 60, 40]);
  await press(page, 'Control+z');
  await expectSelected(page, [101, 100, 60, 40]);

  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(canvas(page)).toBeVisible();
  await expectBoxes(page, { 'Rectangle 1': [101, 100, 60, 40] });
  await press(page, 'ArrowLeft');
  await expectSelected(page, [98, 100, 60, 40]);
  await press(page, 'Shift+ArrowUp');
  await expectSelected(page, [98, 75, 60, 40]);
  await menu(page, 'Edit', /^Nudge amount/);
  await expect(field(dialog, 'Small nudge')).toHaveValue('3');
  await expect(field(dialog, 'Big nudge')).toHaveValue('25');
  expect(errors).toEqual([]);
});
