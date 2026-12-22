import { expect, test, type Page } from '@playwright/test';
import { arrive, checkErrors, inviteToWorkspace, signUp, status, type Person } from './v13-people';
import { button, canvas, click, drag, layer, layers, section } from './v11-helpers';

/**
 * Whiteboards, used as people use them: a new one from the menu beside New
 * design file, sticky notes and shapes written on straight away, connectors
 * drawn between them that follow when they are moved, the same after a
 * reload, and two people on one whiteboard at once.
 */

const tools = (page: Page) => page.getByRole('toolbar', { name: 'Tools', exact: true });
const tool = (page: Page, name: string) => tools(page).getByRole('button', { name, exact: true });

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

const x = (page: Page): Promise<string> => page.getByRole('textbox', { name: 'X position' }).inputValue();

test('a whiteboard with notes, shapes and connectors, kept after a reload', async ({ page }) => {
  const errors = await newWhiteboard(page);
  // Its own tools, not those of a design.
  await expect(tool(page, 'Connector')).toBeVisible();
  await expect(tool(page, 'Frame')).toHaveCount(0);

  await write(page, 's', [200, 200], 'Collect ideas');
  await expect(layer(page, 'Collect ideas')).toBeVisible();
  await write(page, 'r', [560, 200], 'Decide');
  await expect(layer(page, 'Decide')).toBeVisible();

  // A connector from one to the other.
  await canvas(page).focus();
  await page.keyboard.press('x');
  await expect(tool(page, 'Connector')).toHaveAttribute('aria-pressed', 'true');
  await drag(page, [150, 150], [560, 170]);
  await expect(layer(page, 'Connector')).toBeVisible();
  await expect(section(page, 'Whiteboard').getByRole('radio', { name: 'Elbow' })).toHaveAttribute('aria-checked', 'true');
  const width = async (): Promise<number> => {
    await layer(page, 'Connector').click();
    return Number(await page.getByRole('textbox', { name: 'Width', exact: true }).inputValue());
  };
  const before = await width();

  // Moving the shape takes the connector along.
  await click(page, [40, 500]);
  await drag(page, [560, 170], [640, 330]);
  expect((await width()) - before).toBeCloseTo(80, -1);

  // The next one with a click on a dot, joined and ready to write on.
  await layer(page, 'Collect ideas').click();
  await page.screenshot({ path: test.info().outputPath('dots.png') });
  await click(page, [200, 318]);
  await page.keyboard.type('Try them');
  await page.keyboard.press('Escape');
  await expect(layer(page, 'Try them')).toBeVisible();
  await expect(layer(page, 'Connector')).toHaveCount(2);

  // Another colour.
  await layer(page, 'Try them').click();
  await section(page, 'Whiteboard').getByRole('radio', { name: 'Blue' }).click();
  await expect(section(page, 'Whiteboard').getByRole('radio', { name: 'Blue' })).toHaveAttribute('aria-checked', 'true');
  await page.screenshot({ path: test.info().outputPath('whiteboard.png') });

  await expect(page.getByRole('status').getByText('Saved')).toBeVisible();
  await page.reload();
  await expect(layer(page, 'Try them')).toBeVisible();
  await expect(layer(page, 'Connector')).toHaveCount(2);
  await expect(tool(page, 'Sticky note')).toBeVisible();
  await button(page, 'Back to home').click();
  await expect(page.getByText(/^Whiteboard ·/).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('writing: a double-click, an empty note stays, and one undo takes a note away', async ({ page }) => {
  const errors = await newWhiteboard(page);
  await page.keyboard.press('s');
  await click(page, [300, 300]);
  await page.keyboard.press('Escape');
  await expect(layer(page, 'Sticky note')).toBeVisible();
  await click(page, [300, 300], { clickCount: 2 });
  await page.keyboard.type('Hello');
  await page.keyboard.press('Escape');
  await expect(layer(page, 'Hello')).toBeVisible();
  await canvas(page).focus();
  await page.keyboard.press('Control+z');
  await expect(layer(page, 'Sticky note')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(layers(page).getByRole('treeitem')).toHaveCount(0);

  // The options of the tool in use: a diamond, in green.
  await tool(page, 'Shape with text').click();
  const options = page.getByRole('group', { name: 'Tool options' });
  await options.getByRole('radio', { name: 'Diamond' }).click();
  await options.getByRole('radio', { name: 'Green' }).click();
  await drag(page, [200, 200], [420, 360]);
  await page.keyboard.type('Ready?');
  await page.keyboard.press('Escape');
  await layer(page, 'Ready?').click();
  await expect(section(page, 'Whiteboard').getByRole('radio', { name: 'Diamond' })).toHaveAttribute('aria-checked', 'true');
  await expect(section(page, 'Whiteboard').getByRole('radio', { name: 'Green' })).toHaveAttribute('aria-checked', 'true');
  expect(errors).toEqual([]);
});

test('a design file keeps its own tools and keys', async ({ page }) => {
  await page.goto('/');
  await button(page, 'New design file').click();
  await expect(tool(page, 'Frame')).toBeVisible();
  await expect(tool(page, 'Sticky note')).toHaveCount(0);
  await canvas(page).focus();
  await page.keyboard.press('r');
  await expect(tool(page, 'Rectangle')).toHaveAttribute('aria-pressed', 'true');
});

test('two people on one whiteboard', async ({ browser }) => {
  test.setTimeout(120_000);
  const [ada, ben] = [await arrive(browser, 'Ada'), await arrive(browser, 'Ben')] as [Person, Person];
  await signUp(ada);
  await signUp(ben);
  // Leaves Ada in her workspace, where a new file is a shared one.
  await inviteToWorkspace(ada, [ben]);
  await button(ada.page, 'New shared file of another kind').click();
  await ada.page.getByRole('menuitem', { name: 'Whiteboard' }).click();
  await expect(status(ada.page)).toHaveText('Synced');
  await expect(tool(ada.page, 'Sticky note')).toBeVisible();
  await ben.page.goto(`/${new URL(ada.page.url()).hash}`);
  await expect(tool(ben.page, 'Sticky note')).toBeVisible();
  await expect(status(ben.page)).toHaveText('Synced');

  // Both write at the same time.
  await Promise.all([write(ada.page, 's', [180, 200], 'From Ada'), write(ben.page, 's', [560, 200], 'From Ben')]);
  for (const { page } of [ada, ben]) {
    await expect(layer(page, 'From Ada')).toBeVisible();
    await expect(layer(page, 'From Ben')).toBeVisible();
  }

  // Ben joins them; Ada moves hers, and Ben sees the connector follow.
  await ben.page.keyboard.press('x');
  await drag(ben.page, [120, 130], [600, 130]);
  await expect(layer(ada.page, 'Connector')).toBeVisible();
  await layer(ben.page, 'Connector').click();
  const before = Number(await x(ben.page));
  await click(ada.page, [40, 560]);
  await drag(ada.page, [120, 130], [160, 330]);
  await expect.poll(async () => Number(await x(ben.page))).toBeCloseTo(before + 40, -1);
  await expect(status(ada.page)).toHaveText('Synced');
  await expect(status(ben.page)).toHaveText('Synced');
  await ben.page.screenshot({ path: test.info().outputPath('two-people.png') });
  checkErrors([ada, ben], new Map());
  await ada.context.close();
  await ben.context.close();
});
