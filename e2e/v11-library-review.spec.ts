import { expect, test, type Locator, type Page } from '@playwright/test';
import { canvas, draw, expectNear, field, layer, menu, newFile, number, pixel, section, set, type RGB } from './v11-helpers';

/**
 * 1.1 library workflows in the real browser: the updates of a library
 * reviewed and taken item by item, and every use of one library swapped to
 * another by name. What instances show is read from the canvas.
 */

const RED: RGB = [255, 0, 0];
const BLUE: RGB = [0, 0, 255];
const GREEN: RGB = [0, 255, 0];
const ORANGE: RGB = [255, 128, 0];

async function rename(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: /^File name:/ }).click();
  await field(page, 'File name').fill(name);
  await field(page, 'File name').press('Enter');
  await expect(page.getByRole('button', { name: new RegExp(`^File name: ${name}`) })).toBeVisible();
}

/** Renames the selected layer in place (Ctrl+R). */
async function renameLayer(page: Page, name: string): Promise<void> {
  await canvas(page).focus();
  await page.keyboard.press('Control+r');
  await page.keyboard.press('Control+a');
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
  await expect(layer(page, name)).toBeVisible();
}

/** A component of one colour, drawn as a frame between two canvas points. */
async function component(page: Page, from: [number, number], to: [number, number], hex: string, name: string): Promise<void> {
  await draw(page, 'f', from, to);
  await set(page, 'Fill 1 colour hex', hex);
  await canvas(page).focus();
  await page.keyboard.press('Control+Alt+K');
  await expect(section(page, 'Component')).toBeVisible();
  await renameLayer(page, name);
}

const libraries = (page: Page): Locator => page.getByRole('dialog', { name: 'Libraries' });

async function publish(page: Page, first: boolean): Promise<void> {
  await menu(page, 'File', 'Libraries…');
  await libraries(page).getByRole('button', { name: first ? 'Publish' : 'Publish changes', exact: true }).click();
  await expect(libraries(page).getByRole('status', { name: 'Publishing status' })).toContainText('Published as version');
  await libraries(page).getByRole('button', { name: 'Close', exact: true }).click();
}

test('library updates reviewed item by item, then the library swapped for another', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = await newFile(page);

  // Kit: a red Button and a blue Card, published.
  await rename(page, 'Kit');
  await component(page, [100, 100], [200, 150], 'FF0000', 'Button');
  await component(page, [100, 250], [200, 300], '0000FF', 'Card');
  await publish(page, true);
  await menu(page, 'File', 'Back to files');

  // Kit B: a green Button and nothing called Card.
  await page.getByRole('button', { name: 'New design file' }).click();
  await expect(canvas(page)).toBeVisible();
  await rename(page, 'Kit B');
  await component(page, [100, 100], [200, 150], '00FF00', 'Button');
  await component(page, [100, 250], [200, 300], 'FFFF00', 'Badge');
  await publish(page, true);
  await menu(page, 'File', 'Back to files');

  // Design uses Kit: an instance of each component.
  await page.getByRole('button', { name: 'New design file' }).click();
  await expect(canvas(page)).toBeVisible();
  await rename(page, 'Design');
  await menu(page, 'File', 'Libraries…');
  await libraries(page).getByRole('button', { name: 'Add Kit', exact: true }).click();
  await expect(section(page, 'Libraries used in this file')).toContainText('Version 1. Up to date.');
  await libraries(page).getByRole('button', { name: 'Close', exact: true }).click();
  await draw(page, 'r', [600, 600], [610, 610]);
  const ox = 600 - (await number(page, 'X position'));
  const oy = 600 - (await number(page, 'Y position'));
  const list = page.getByRole('region', { name: 'Components' });
  const place = async (name: string, dy: number): Promise<[number, number]> => {
    await list.getByRole('button', { name: `Insert an instance of Kit/${name}` }).click();
    await expect(section(page, 'Instance')).toBeVisible();
    // Each goes where it can be seen on its own.
    await set(page, 'X position', String(500 - ox));
    await set(page, 'Y position', String(dy - oy));
    return [ox + (await number(page, 'X position')) + 50, oy + (await number(page, 'Y position')) + 25];
  };
  const button = await place('Button', 100);
  const card = await place('Card', 250);
  expectNear(await pixel(page, ...button), RED);
  expectNear(await pixel(page, ...card), BLUE);
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await menu(page, 'File', 'Back to files');

  // Kit changes both and publishes version 2.
  await page.getByRole('button', { name: 'Open Kit', exact: true }).click();
  await expect(canvas(page)).toBeVisible();
  await layer(page, 'Button').click();
  await set(page, 'Fill 1 colour hex', 'FF8000');
  await layer(page, 'Card').click();
  await set(page, 'Fill 1 colour hex', '8000FF');
  await publish(page, false);
  await menu(page, 'File', 'Back to files');

  // Design is told; Review lists each change with its before and after.
  await page.getByRole('button', { name: 'Open Design', exact: true }).click();
  await expect(canvas(page)).toBeVisible();
  await expect(section(page, 'Library updates available')).toContainText('Kit');
  await menu(page, 'File', 'Libraries…');
  await libraries(page).getByRole('button', { name: 'Review updates of Kit', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Updates: Kit' });
  await expect(review).toBeVisible();
  const changes = review.getByRole('list', { name: 'Changes' }).getByRole('listitem');
  await expect(changes).toHaveCount(2);
  await expect(review.getByLabel('Button before and after')).toBeVisible();
  // Review shows the component before and after, side by side or overlaid.
  await review.getByRole('button', { name: 'Review Button', exact: true }).click();
  const pane = review.getByRole('region', { name: 'Review Button' });
  await expect(pane).toBeVisible();
  await expect(pane.getByRole('radiogroup', { name: 'Review view' })).toBeVisible();

  // Only the Button is taken: it turns orange, the Card stays blue, and the Card is still offered.
  await review.getByRole('button', { name: 'Update Button', exact: true }).click();
  await expect(changes).toHaveCount(1);
  await expect(changes.first()).toContainText('Card');
  await review.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(review).toHaveCount(0);
  expectNear(await pixel(page, ...button), ORANGE, 8);
  expectNear(await pixel(page, ...card), BLUE);

  // Swap library: Kit → Kit B. Button matches by name; Card does not and is kept as it is.
  if ((await libraries(page).count()) === 0) await menu(page, 'File', 'Libraries…');
  await libraries(page).getByRole('button', { name: 'Swap Kit', exact: true }).click();
  const swap = page.getByRole('dialog', { name: 'Swap library: Kit' });
  await expect(swap).toBeVisible();
  await swap.getByRole('combobox', { name: 'Library to swap to' }).selectOption({ label: 'Kit B' });
  await expect(swap.getByRole('region', { name: 'Matched', exact: true })).toContainText('Button → Button');
  await expect(swap.getByRole('region', { name: 'Not matched' })).toContainText('Card');
  await swap.getByRole('button', { name: 'Swap library', exact: true }).click();
  await expect(swap.getByRole('status')).toContainText('Swapped');
  await swap.getByRole('button', { name: 'Close', exact: true }).click();
  if ((await libraries(page).count()) > 0) await libraries(page).getByRole('button', { name: 'Close', exact: true }).click();
  expectNear(await pixel(page, ...button), GREEN);
  expectNear(await pixel(page, ...card), BLUE);
  await expect(list.getByRole('button', { name: 'Insert an instance of Kit B/Badge' })).toBeVisible();

  // One undo puts the whole swap back.
  await canvas(page).focus();
  await page.keyboard.press('Control+z');
  expectNear(await pixel(page, ...button), ORANGE, 8);
  expect(errors).toEqual([]);
});
