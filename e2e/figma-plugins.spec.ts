import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { canvas, layer, menu, newFile } from './v11-helpers';

/**
 * Plugins written for Figma's Plugin API (plugins/figma-examples), imported
 * from their manifest.json, code.js and ui.html, run unchanged in Evora's
 * sandboxed frames with the `figma` global.
 */

const files = (name: string, list: string[]) =>
  list.map((file) => ({ name: file, mimeType: file.endsWith('.json') ? 'application/json' : file.endsWith('.html') ? 'text/html' : 'text/javascript', buffer: readFileSync(`plugins/figma-examples/${name}/${file}`) }));

async function importFigmaPlugin(page: Page, name: string, list: string[], title: string): Promise<void> {
  await menu(page, 'Plugins', 'Manage plugins…');
  const manager = page.getByRole('dialog', { name: 'Plugins and widgets' });
  const chooser = page.waitForEvent('filechooser');
  await manager.getByRole('button', { name: 'Import Figma plugin…' }).click();
  await (await chooser).setFiles(files(name, list));
  const prompt = page.getByRole('dialog', { name: 'Install plugin' });
  await expect(prompt).toContainText(title);
  await expect(prompt).toContainText('Written for Figma');
  await expect(prompt.getByRole('region', { name: 'Permissions' })).toContainText('Change the current file');
  await prompt.getByRole('button', { name: 'Install', exact: true }).click();
  await expect(prompt).toHaveCount(0);
  await manager.getByRole('button', { name: 'Close' }).click();
  await expect(manager).toHaveCount(0);
}

test('Figma plugins run unchanged: a window that makes variables and styles, and a command that builds an Auto Layout grid', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await newFile(page);

  await importFigmaPlugin(page, 'palette', ['manifest.json', 'code.js', 'ui.html'], 'Palette to variables');
  await menu(page, 'Plugins', 'Palette to variables');
  const window = page.getByRole('region', { name: 'Palette to variables' });
  await expect(window).toBeVisible();
  const ui = window.frameLocator('iframe');
  await ui.getByRole('button', { name: 'Create variables' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Made 3 colour variables' })).toBeVisible();
  await expect(window).toHaveCount(0);
  await expect(layer(page, 'Palette')).toBeVisible();

  await importFigmaPlugin(page, 'shape-grid', ['manifest.json', 'code.js'], 'Shape grid');
  await menu(page, 'Plugins', 'Shape grid', 'Grid of cards');
  await expect(page.getByRole('status').filter({ hasText: 'Made 6 cards' })).toBeVisible();
  await expect(layer(page, 'Card grid')).toBeVisible();
  // Its relaunch button is shown for the grid, which is selected.
  await expect(page.getByRole('region', { name: 'Plugins', exact: true }).getByRole('button', { name: /Make another grid/ })).toBeVisible();
  // One run, one undo step.
  await canvas(page).focus();
  await page.keyboard.press('Control+z');
  await expect(layer(page, 'Card grid')).toHaveCount(0);
  expect(errors).toEqual([]);
});
