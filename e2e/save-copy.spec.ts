import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { flatKit } from '../bench/documents';
import { readFig, serializeFile, sha256Hex, toFile, writeFig, approximateMeasurer, type FigEnvironment } from '../src/core';
import { deflateRaw, inflateRaw } from '../src/persistence/compression';

/** A copy of a large file is written by a worker (src/state/saveCopy.ts), while the window goes on. */
test('a large file is saved as a .fig file while it is edited, as it was when Save was pressed', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const workers: string[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));
  const { doc } = flatKit(2500);
  const now = '2026-01-01T00:00:00.000Z';
  await page.goto('/');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Import file…' }).click()]);
  await chooser.setFiles({ name: 'Kit.evora', mimeType: 'application/json', buffer: Buffer.from(serializeFile(toFile(doc, { createdAt: now, updatedAt: now }))) });
  const canvas = page.getByRole('application', { name: 'Design canvas' });
  await expect(canvas).toBeVisible({ timeout: 60_000 });

  await page.getByRole('button', { name: 'Main menu' }).click();
  await page.getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Save a copy to disk…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save a copy to disk' });
  const downloading = page.waitForEvent('download', { timeout: 120_000 });
  await dialog.getByRole('button', { name: 'Figma (.fig)' }).click();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  // Drawn after Save was pressed: not in the copy.
  await canvas.focus();
  await page.keyboard.press('r');
  const box = (await canvas.boundingBox()) as { x: number; y: number };
  await page.mouse.move(box.x + 200, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 300, box.y + 280, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole('treeitem', { name: 'Rectangle 1', exact: true })).toBeVisible();
  const saved = new Uint8Array(readFileSync(await (await downloading).path()));
  expect(workers.some((url) => url.includes('saveCopy'))).toBe(true);

  const env: FigEnvironment = { inflateRaw, deflateRaw, sha256Hex, measurer: approximateMeasurer };
  const look = async (bytes: Uint8Array): Promise<string[]> =>
    Object.values((await readFig(bytes, 'Kit', env)).doc.nodes).map((node) => [node.type, node.name, 'x' in node ? [node.x, node.y, node.width, node.height] : ''].join(' ')).sort();
  const got = await look(saved);
  expect(got).toEqual(await look((await writeFig(doc, {}, env)).bytes));
  expect(got.some((line) => line.includes('Rectangle 1'))).toBe(false);
  expect(errors).toEqual([]);
});
