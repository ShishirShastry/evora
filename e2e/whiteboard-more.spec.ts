import { expect, test, type Page } from '@playwright/test';
import { base, canvasOf, joined } from '../src/fig-jam-shape';
import { arrive, checkErrors, inviteToWorkspace, signUp, status, type Person } from './v13-people';
import { button, canvas, click, drag, layer, layers, section } from './v11-helpers';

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

test('shapes and stamps: chosen above the toolbar, drawn, and kept after a reload', async ({ page }) => {
  const errors = await newWhiteboard(page);
  const options = page.getByRole('group', { name: 'Tool options' });
  await tool(page, 'Shape with text').click();
  await expect(options.getByRole('radiogroup', { name: 'Shape', exact: true }).getByRole('radio')).toHaveCount(23);
  await options.getByRole('radio', { name: 'Database' }).click();
  await options.getByRole('radio', { name: 'Teal' }).click();
  await page.screenshot({ path: test.info().outputPath('shape-options.png') });
  await drag(page, [120, 120], [300, 260]);
  await page.keyboard.type('Orders');
  await page.keyboard.press('Escape');
  await layer(page, 'Orders').click();
  await expect(section(page, 'Whiteboard').getByRole('radio', { name: 'Database' })).toHaveAttribute('aria-checked', 'true');
  await section(page, 'Whiteboard').getByRole('radio', { name: 'Speech bubble' }).click();
  await expect(section(page, 'Whiteboard').getByRole('radio', { name: 'Speech bubble' })).toHaveAttribute('aria-checked', 'true');

  // Stamps: one after the other, until Escape.
  await canvas(page).focus();
  await page.keyboard.press('e');
  await expect(tool(page, 'Stamp')).toHaveAttribute('aria-pressed', 'true');
  await options.getByRole('radio', { name: 'Heart' }).click();
  await click(page, [310, 120]);
  await click(page, [380, 120]);
  await options.getByRole('radio', { name: 'Laugh' }).click();
  await click(page, [450, 120]);
  await page.screenshot({ path: test.info().outputPath('stamps.png') });
  await expect(layer(page, 'Heart')).toHaveCount(2);
  await expect(layer(page, 'Laugh')).toHaveCount(1);
  await canvas(page).focus();
  await page.keyboard.press('Escape');
  await expect(tool(page, 'Move')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Control+z');
  await expect(layer(page, 'Laugh')).toHaveCount(0);

  await expect(status(page)).toHaveText('Saved');
  await page.reload();
  await expect(layer(page, 'Heart')).toHaveCount(2);
  await layer(page, 'Orders').click();
  await expect(section(page, 'Whiteboard').getByRole('radio', { name: 'Speech bubble' })).toHaveAttribute('aria-checked', 'true');
  expect(errors).toEqual([]);
});

test('two people: notes are signed, names can be hidden, and a connector is written on while its layer moves', async ({ browser }) => {
  test.setTimeout(120_000);
  const [ada, ben] = [await arrive(browser, 'Ada'), await arrive(browser, 'Ben')] as [Person, Person];
  await signUp(ada);
  await signUp(ben);
  await inviteToWorkspace(ada, [ben]);
  await button(ada.page, 'Shared file of another kind').click();
  await ada.page.getByRole('menuitem', { name: 'Whiteboard' }).click();
  await expect(status(ada.page)).toHaveText('Synced');
  await expect(tool(ada.page, 'Sticky note')).toBeVisible();
  await ben.page.goto(`/${new URL(ada.page.url()).hash}`);
  await expect(tool(ben.page, 'Sticky note')).toBeVisible();
  await expect(status(ben.page)).toHaveText('Synced');

  await Promise.all([write(ada.page, 's', [140, 160], 'From Ada'), write(ben.page, 's', [600, 160], 'From Ben')]);
  for (const { page } of [ada, ben]) {
    await expect(layer(page, 'From Ada')).toBeVisible();
    await expect(layer(page, 'From Ben')).toBeVisible();
  }
  // Each note says who wrote it, on both screens; Ben hides the name on Ada's.
  const names = (page: Page) => section(page, 'Whiteboard').getByRole('checkbox', { name: 'Author name' });
  await layer(ben.page, 'From Ada').click();
  await expect(names(ben.page)).toBeChecked();
  await ben.page.screenshot({ path: test.info().outputPath('signed.png') });
  await names(ben.page).uncheck();
  await layer(ada.page, 'From Ada').click();
  await expect(names(ada.page)).not.toBeChecked();
  await layer(ada.page, 'From Ben').click();
  await expect(names(ada.page)).toBeChecked();

  // Ada joins them, and moves her note while Ben writes on the connector.
  await canvas(ada.page).focus();
  await ada.page.keyboard.press('x');
  await drag(ada.page, [80, 100], [660, 100]);
  await expect(layer(ben.page, 'Connector')).toBeVisible();
  await layer(ben.page, 'Connector').click();
  await canvas(ben.page).focus();
  await ben.page.keyboard.press('Enter');
  await click(ada.page, [60, 560]);
  await Promise.all([ben.page.keyboard.type('leads to', { delay: 60 }), drag(ada.page, [80, 100], [80, 360], 12)]);
  await ben.page.keyboard.press('Escape');
  for (const { page } of [ada, ben]) await expect(layer(page, 'leads to')).toHaveCount(1);
  // The same path and the same place for the writing on both.
  const place = async (page: Page, name: string): Promise<string[]> => {
    await layer(page, name).click();
    return Promise.all(['X position', 'Y position', 'Width', 'Height'].map((label) => page.getByRole('textbox', { name: label, exact: true }).inputValue()));
  };
  await expect(status(ada.page)).toHaveText('Synced');
  await expect(status(ben.page)).toHaveText('Synced');
  for (const name of ['Connector', 'leads to']) await expect.poll(async () => (await place(ada.page, name)).join() === (await place(ben.page, name)).join()).toBe(true);
  await ada.page.screenshot({ path: test.info().outputPath('ada.png') });
  await ben.page.screenshot({ path: test.info().outputPath('ben.png') });
  checkErrors([ada, ben], new Map());
  await ada.context.close();
  await ben.context.close();
});

test('templates: offered on an empty board, and more from the toolbar', async ({ page }) => {
  const errors = await newWhiteboard(page);
  const offer = page.getByRole('group', { name: 'Start from a template' });
  await expect(offer).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('offer.png') });
  await offer.getByRole('button', { name: 'Flowchart' }).click();
  await expect(offer).toHaveCount(0);
  await expect(layer(page, 'Request comes in')).toBeVisible();
  await expect(layer(page, 'Yes')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('flowchart.png') });

  await tool(page, 'Templates').click();
  const dialog = page.getByRole('dialog', { name: 'Whiteboard templates' });
  await page.screenshot({ path: test.info().outputPath('dialog.png') });
  await dialog.getByRole('button', { name: 'Retrospective' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(layer(page, 'Went well').first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('retro.png') });
  await canvas(page).focus();
  await page.keyboard.press('Control+z');
  await expect(layer(page, 'Went well')).toHaveCount(0);
  // The flowchart was left as it was. (Before the undo its rows are out of view, and not made.)
  await expect(layer(page, 'Request comes in')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(layers(page).getByRole('treeitem')).toHaveCount(0);

  // Put away, it does not come back on this page.
  await offer.getByRole('button', { name: 'Start empty' }).click();
  await expect(offer).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a FigJam board opens as a whiteboard, whose connectors follow its notes', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(page, 'Import file…').click()]);
  await chooser.setFiles({ name: 'Plan.jam', mimeType: 'application/octet-stream', buffer: Buffer.from(canvasOf([...base(), ...joined()])) });
  await expect(button(page, /^File name: Plan/)).toBeVisible();
  await expect(tool(page, 'Sticky note')).toBeVisible();
  const x = page.getByRole('textbox', { name: 'X position', exact: true });
  await layer(page, 'goes to').click();
  const before = Number(await x.inputValue());
  await layer(page, 'Store').click();
  await x.fill('900');
  await x.press('Enter');
  await layer(page, 'goes to').click();
  await expect.poll(async () => Number(await x.inputValue())).toBeGreaterThan(before + 100);
  await page.screenshot({ path: test.info().outputPath('jam.png') });
  expect(errors).toEqual([]);
});
