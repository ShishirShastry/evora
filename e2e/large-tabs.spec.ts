import { expect, test, type Page } from '@playwright/test';
import { flatDocument } from '../bench/documents';
import { toFile } from '../src/core';

/**
 * Large files opened one after another in one window: only the one in view is
 * in memory. The others are saved, let go, and read again from storage when
 * their tab is chosen, with their undo steps.
 */

const LAYERS = 25_000;

test.describe.configure({ timeout: 240_000 });

test('large files that are not in view do not stay in memory, and come back with their undo steps', async ({ page }) => {
  const client = await page.context().newCDPSession(page);
  const heap = async (): Promise<number> => {
    for (let i = 0; i < 3; i++) {
      await client.send('HeapProfiler.collectGarbage');
      await page.waitForTimeout(200);
    }
    return ((await client.send('Runtime.getHeapUsage')) as { usedSize: number }).usedSize / 1e6;
  };
  const canvas = page.getByRole('application', { name: 'Design canvas' });
  const tab = (name: string) => page.getByRole('tab', { name });
  const toFiles = async (p: Page): Promise<void> => {
    await tab('Home').click();
    await expect(p.getByRole('button', { name: 'Import file…' })).toBeVisible();
    // Its thumbnail and version are made a few seconds after it was opened.
    await p.waitForTimeout(6000);
  };
  await page.addInitScript((layers) => localStorage.setItem('evora.keptLayers', String(layers)), LAYERS / 2);
  await page.goto('/');
  // The first page a run opens: the development server may still be preparing the app.
  await expect(page.getByRole('button', { name: 'Import file…' })).toBeVisible({ timeout: 60_000 });

  const { doc } = flatDocument(LAYERS);
  const open = async (name: string): Promise<void> => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Import file…' }).click()]);
    const at = new Date().toISOString();
    await chooser.setFiles({ name: `${name}.evora`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(toFile({ ...doc, name }, { createdAt: at, updatedAt: at }))) });
    await expect(canvas).toBeVisible({ timeout: 60_000 });
    await expect(tab(name)).toHaveAttribute('aria-selected', 'true');
  };

  await open('One');
  const withOne = await heap();
  await canvas.focus();
  await page.keyboard.press('r');
  const box = (await canvas.boundingBox()) as { x: number; y: number };
  await page.mouse.move(box.x + 200, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 300, box.y + 300, { steps: 4 });
  await page.mouse.up();
  const drawn = page.getByRole('treeitem', { name: 'Rectangle 1', exact: true });
  await expect(drawn).toBeVisible();
  // Left at once, before the change was written.
  await toFiles(page);
  const closed = await heap();
  await open('Two');
  await toFiles(page);
  await open('Three');
  await toFiles(page);
  const after = await heap();
  test.info().annotations.push({ type: 'heap MB', description: `one open ${withOne.toFixed(0)}, file list ${closed.toFixed(0)}, after three ${after.toFixed(0)}` });
  console.log(test.info().annotations[0]?.description);
  // Not even one of the three is held.
  expect(after - closed).toBeLessThan((withOne - closed) / 2);

  await tab('One').click();
  await expect(canvas).toBeVisible({ timeout: 60_000 });
  await expect(drawn).toBeVisible();
  await expect(drawn).toHaveAttribute('aria-selected', 'true');
  await canvas.focus();
  await page.keyboard.press('Control+z');
  await expect(drawn).toHaveCount(0);
  await page.keyboard.press('Control+Shift+z');
  await expect(drawn).toBeVisible();
});
