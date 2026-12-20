import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Files in tabs: the tab bar above the editor (home first), Ctrl+T, Ctrl+W,
 * Ctrl+Tab, Ctrl+Shift+Tab and Ctrl+1…9, each tab keeping its own editor
 * (undo history, selection, view), closing with the button and the middle
 * button, dragging to reorder, the unsaved dot, "Open in new tab" in the file
 * browser, and the tabs coming back after a reload.
 */

const canvas = (page: Page): Locator => page.getByRole('application', { name: 'Design canvas' });
const layers = (page: Page): Locator => page.getByRole('tree', { name: 'Layers' });
const layer = (page: Page, name: string): Locator => layers(page).getByRole('treeitem', { name, exact: true });
const tabList = (page: Page): Locator => page.getByRole('tablist', { name: 'Open files' });
const fileTabs = (page: Page): Locator => tabList(page).locator('[data-tab-key]');
const zoom = (page: Page): Locator => page.getByRole('textbox', { name: 'Zoom percentage' });

async function drag(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('canvas not visible');
  await page.mouse.move(box.x + from[0], box.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 6 });
  await page.mouse.up();
}

async function rename(page: Page, name: string): Promise<void> {
  await page.getByTitle('Rename file').dblclick();
  const box = page.getByRole('textbox', { name: 'File name' });
  await box.fill(name);
  await box.press('Enter');
  await expect(page.getByRole('status')).toHaveText('Saved');
}

// Each test opens and switches several files.
test.describe.configure({ timeout: 180_000 });

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  (page as Page & { __errors?: string[] }).__errors = errors;
});

test.afterEach(async ({ page }) => {
  expect((page as Page & { __errors?: string[] }).__errors ?? []).toEqual([]);
});

test('files open in tabs that keep their own editor', async ({ page }) => {
  await page.goto('/');
  // No tab bar until a file is open.
  await expect(tabList(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'New design file' }).click();
  await expect(canvas(page)).toBeVisible();
  await rename(page, 'Alpha');
  await expect(page.getByRole('tab', { name: 'Home' })).toBeVisible();
  await expect(fileTabs(page)).toHaveText(['Alpha']);
  await expect(page).toHaveTitle('Alpha – Evora');

  // A rectangle, selected, and the view zoomed in.
  await page.keyboard.press('r');
  await drag(page, [200, 200], [300, 300]);
  await expect(layer(page, 'Rectangle 1')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Equal');
  const alphaZoom = await zoom(page).inputValue();
  expect(alphaZoom).not.toBe('100');

  // Ctrl+T: a new file in a new tab.
  await page.keyboard.press('Control+KeyT');
  await expect(fileTabs(page)).toHaveCount(2);
  await expect(layers(page).getByRole('treeitem')).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveText('Saved');
  await rename(page, 'Beta');
  await expect(fileTabs(page)).toHaveText(['Alpha', 'Beta']);
  await expect(fileTabs(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveTitle('Beta – Evora');
  await page.keyboard.press('o');
  await drag(page, [200, 200], [260, 260]);
  await expect(layer(page, 'Ellipse 1')).toBeVisible();

  // Ctrl+Shift+Tab: back to Alpha, as it was left: the selection, the view and the undo history.
  await page.keyboard.press('Control+Shift+Tab');
  await expect(fileTabs(page).nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveTitle('Alpha – Evora');
  await expect(layer(page, 'Rectangle 1')).toHaveAttribute('aria-selected', 'true');
  await expect(layer(page, 'Ellipse 1')).toHaveCount(0);
  await expect(zoom(page)).toHaveValue(alphaZoom);
  await canvas(page).click({ position: { x: 600, y: 500 } });
  await page.keyboard.press('Control+KeyZ');
  await expect(layer(page, 'Rectangle 1')).toHaveCount(0);
  await page.keyboard.press('Control+Shift+KeyZ');
  await expect(layer(page, 'Rectangle 1')).toBeVisible();

  // Ctrl+Tab goes on to Beta, whose ellipse is still there; then round to home.
  await page.keyboard.press('Control+Tab');
  await expect(layer(page, 'Ellipse 1')).toBeVisible();
  await page.keyboard.press('Control+Tab');
  await expect(page.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'New design file' })).toBeVisible();

  // Ctrl+1 … Ctrl+9.
  await page.keyboard.press('Control+Digit2');
  await expect(page).toHaveTitle('Alpha – Evora');
  await page.keyboard.press('Control+Digit9');
  await expect(page).toHaveTitle('Beta – Evora');
  await page.keyboard.press('Control+Digit1');
  await expect(page.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true');

  // Clicking a tab.
  await fileTabs(page).nth(0).click();
  await expect(layer(page, 'Rectangle 1')).toBeVisible();

  // After a reload the tabs are still there, and the address's file is active.
  await page.reload();
  await expect(fileTabs(page)).toHaveText(['Alpha', 'Beta']);
  await expect(fileTabs(page).nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(layer(page, 'Rectangle 1')).toBeVisible();

  // Ctrl+W closes the active tab; the next one takes its place.
  await page.keyboard.press('Control+KeyW');
  await expect(fileTabs(page)).toHaveText(['Beta']);
  await expect(page).toHaveTitle('Beta – Evora');
  await expect(layer(page, 'Ellipse 1')).toBeVisible();
  await page.keyboard.press('Control+KeyW');
  await expect(tabList(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New design file' })).toBeVisible();
});

test('tabs close with the button and the middle button, reorder by dragging, and open from the file browser', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New design file' }).click();
  await expect(canvas(page)).toBeVisible();
  await rename(page, 'One');
  // The tab bar's own "New file" button.
  await page.getByRole('button', { name: 'New file', exact: true }).click();
  await expect(fileTabs(page)).toHaveCount(2);
  await expect(layers(page).getByRole('treeitem')).toHaveCount(0);
  await rename(page, 'Two');
  // From the file browser in the home tab.
  await page.getByRole('tab', { name: 'Home' }).click();
  await page.getByRole('button', { name: 'New design file' }).click();
  await expect(fileTabs(page)).toHaveCount(3);
  await rename(page, 'Three');
  await expect(fileTabs(page)).toHaveText(['One', 'Two', 'Three']);

  // Changes not yet saved show a dot on the tab.
  await page.keyboard.press('r');
  await drag(page, [100, 100], [150, 150]);
  await expect(fileTabs(page).nth(2).locator('[data-unsaved]')).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Saved');
  await expect(fileTabs(page).nth(2).locator('[data-unsaved]')).toHaveCount(0);

  // Dragging "One" to the end.
  const first = await fileTabs(page).nth(0).boundingBox();
  const last = await fileTabs(page).nth(2).boundingBox();
  if (!first || !last) throw new Error('tabs not visible');
  await page.mouse.move(first.x + 20, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(last.x + last.width - 10, last.y + last.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(fileTabs(page)).toHaveText(['Two', 'Three', 'One']);
  // Dragging did not change the active tab.
  await expect(page).toHaveTitle('Three – Evora');

  // The middle button closes a tab in the background.
  await fileTabs(page).nth(0).click({ button: 'middle' });
  await expect(fileTabs(page)).toHaveText(['Three', 'One']);
  await expect(page).toHaveTitle('Three – Evora');
  // The close button.
  await page.getByRole('button', { name: 'Close Three' }).click();
  await expect(fileTabs(page)).toHaveText(['One']);
  await expect(page).toHaveTitle('One – Evora');

  // "Open in new tab" in the file browser adds a tab without leaving it.
  await page.getByRole('tab', { name: 'Home' }).click();
  await page.getByRole('button', { name: 'Open Two' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open in new tab' }).click();
  await expect(fileTabs(page)).toHaveText(['One', 'Two']);
  await expect(page.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true');
  await fileTabs(page).nth(1).click();
  await expect(page).toHaveTitle('Two – Evora');
  await expect(canvas(page)).toBeVisible();
});
