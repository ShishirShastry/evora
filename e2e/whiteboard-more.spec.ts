import { expect, test, type Page } from '@playwright/test';
import { button, canvas, click, drag, layer, layers } from './v11-helpers';

/** What whiteboards got after their first version: connectors that go round layers and are written on, and more to put on a board. */

const tool = (page: Page, name: string) => page.getByRole('toolbar', { name: 'Tools', exact: true }).getByRole('button', { name, exact: true });

async function newWhiteboard(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await button(page, 'New file of another kind').click();
  await page.getByRole('menuitem', { name: 'Whiteboard' }).click();
  await expect(tool(page, 'Sticky note')).toBeVisible();
  await canvas(page).focus();
  return errors;
}

/** Puts something down with a tool's key and writes on it. */
async function write(page: Page, key: string, at: [number, number], text: string): Promise<void> {
  await canvas(page).focus();
  await page.keyboard.press(key);
  await click(page, at);
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
}

test('a connector goes round a note in between, and is written on with a double-click', async ({ page }) => {
  const errors = await newWhiteboard(page);
  await write(page, 'r', [110, 300], 'Start');
  await write(page, 'r', [720, 300], 'End');
  await canvas(page).focus();
  await page.keyboard.press('x');
  await drag(page, [60, 280], [760, 280]);
  const height = async (): Promise<number> => {
    await layer(page, 'Connector').click();
    return Number(await page.getByRole('textbox', { name: 'Height', exact: true }).inputValue());
  };
  // One straight line.
  expect(await height()).toBeLessThanOrEqual(1);
  await write(page, 's', [415, 280], 'In between');
  expect(await height()).toBeGreaterThan(80);
  await page.screenshot({ path: test.info().outputPath('round.png') });

  // The path runs under the note, 16 below it: the note is 200 high round 280.
  await click(page, [415, 396], { clickCount: 2 });
  await page.keyboard.type('if it is ready');
  await page.screenshot({ path: test.info().outputPath('writing.png') });
  await page.keyboard.press('Escape');
  await expect(layer(page, 'if it is ready')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('label.png') });

  // It moves with the path, and goes with its connector.
  const y = async (): Promise<number> => {
    await layer(page, 'if it is ready').click();
    return Number(await page.getByRole('textbox', { name: 'Y position' }).inputValue());
  };
  const before = await y();
  await click(page, [40, 560]);
  await drag(page, [340, 200], [340, 240]);
  expect(Math.abs((await y()) - before)).toBeGreaterThan(20);
  // Emptied, nothing is left of it.
  await canvas(page).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Escape');
  await expect(layer(page, 'if it is ready')).toHaveCount(0);
  await expect(layers(page).getByRole('treeitem', { name: 'Connector text' })).toHaveCount(0);
  await expect(layer(page, 'Connector')).toHaveCount(1);
  expect(errors).toEqual([]);
});
