import { expect, type Locator, type Page } from '@playwright/test';

/** Helpers shared by the browser tests of the 1.1 features (`v11-*.spec.ts`). */

export type RGB = [number, number, number];

export const canvas = (page: Page): Locator => page.getByRole('application', { name: 'Design canvas' });
export const layers = (page: Page): Locator => page.getByRole('tree', { name: 'Layers' });
export const layer = (page: Page, name: string | RegExp): Locator =>
  layers(page).getByRole('treeitem', typeof name === 'string' ? { name, exact: true } : { name });
export const field = (page: Page | Locator, label: string): Locator => page.getByRole('textbox', { name: label, exact: true });
export const select = (page: Page | Locator, label: string): Locator => page.getByRole('combobox', { name: label, exact: true });
export const button = (page: Page | Locator, name: string | RegExp): Locator =>
  page.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name });
export const section = (page: Page, name: string): Locator => page.getByRole('region', { name, exact: true });

/** Opens a new design file and collects uncaught page errors into the returned list. */
export async function newFile(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'New design file' }).click();
  await expect(canvas(page)).toBeVisible();
  await canvas(page).focus();
  return errors;
}

export async function canvasBox(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('canvas not visible');
  return box;
}

/** A drag on the canvas, in canvas coordinates. */
export async function drag(page: Page, from: [number, number], to: [number, number], steps = 8): Promise<void> {
  const box = await canvasBox(page);
  await page.mouse.move(box.x + from[0], box.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + to[0], box.y + to[1], { steps });
  await page.mouse.up();
}

export async function click(page: Page, at: [number, number], options: { clickCount?: number; modifiers?: ('Alt' | 'Shift' | 'Control')[] } = {}): Promise<void> {
  const box = await canvasBox(page);
  for (const key of options.modifiers ?? []) await page.keyboard.down(key);
  await page.mouse.click(box.x + at[0], box.y + at[1], { clickCount: options.clickCount ?? 1 });
  for (const key of options.modifiers ?? []) await page.keyboard.up(key);
}

/** Draws with a tool key (r, o, f, l…) from one canvas point to another. */
export async function draw(page: Page, key: string, from: [number, number], to: [number, number]): Promise<void> {
  await canvas(page).focus();
  await page.keyboard.press(key);
  await drag(page, from, to);
}

export async function set(page: Page | Locator, label: string, value: string): Promise<void> {
  const input = field(page, label);
  await input.fill(value);
  await input.press('Enter');
}

export const number = async (page: Page, label: string): Promise<number> => Number(await field(page, label).inputValue());

/** Opens the main menu and walks the given path of menu items (the last one is clicked). */
export async function menu(page: Page, ...path: (string | RegExp)[]): Promise<void> {
  await page.getByRole('button', { name: 'Main menu' }).click();
  for (const name of path) {
    const item = page.getByRole('menuitem', typeof name === 'string' ? { name, exact: true } : { name }).or(page.getByRole('menuitemcheckbox', typeof name === 'string' ? { name, exact: true } : { name }));
    await item.first().click();
  }
}

export const frames = (page: Page): Promise<void> =>
  page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

/** A pixel of the design canvas, in CSS pixels from its top-left corner. */
export async function pixel(page: Page, x: number, y: number): Promise<RGB> {
  await frames(page);
  return page.evaluate(
    ([px, py]) => {
      const element = document.querySelector('canvas');
      const ctx = element?.getContext('2d');
      if (!element || !ctx) throw new Error('design canvas not found');
      const ratio = element.width / element.clientWidth;
      const data = ctx.getImageData(Math.round((px as number) * ratio), Math.round((py as number) * ratio), 1, 1).data;
      return [data[0], data[1], data[2]] as RGB;
    },
    [x, y],
  );
}

export function near(actual: RGB, expected: RGB, tolerance = 6): boolean {
  return actual.every((channel, i) => Math.abs(channel - (expected[i] as number)) <= tolerance);
}

export function expectNear(actual: RGB, expected: RGB, tolerance = 6): void {
  expect(near(actual, expected, tolerance), `expected about rgb(${expected.join(', ')}), got rgb(${actual.join(', ')})`).toBe(true);
}

/** Sets the selection's first fill by its hex field. */
export async function setFill(page: Page, hex: string): Promise<void> {
  await set(page, 'Fill 1 colour hex', hex);
}
