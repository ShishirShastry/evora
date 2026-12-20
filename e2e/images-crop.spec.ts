import { crc32, deflateSync } from 'node:zlib';
import { expect, test, type Locator, type Page } from '@playwright/test';

/** Crop mode on the canvas (double-click, handles, Enter) and the Slice tool. */

type RGB = [number, number, number];
const RED: RGB = [255, 0, 0];
const BLUE: RGB = [0, 0, 255];
const PAGE: RGB = [30, 30, 30];

function png(width: number, height: number, colourAt: (x: number, y: number) => RGB): Buffer {
  const row = width * 4 + 1;
  const raw = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set([...colourAt(x, y), 255], y * row + 1 + x * 4);
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([length, body, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** 200 × 100: the left half red, the right half blue. */
const TWO_HALVES = png(200, 100, (x) => (x < 100 ? RED : BLUE));

const canvas = (page: Page): Locator => page.getByRole('application', { name: 'Design canvas' });
const field = (page: Page, label: string): Locator => page.getByRole('textbox', { name: label, exact: true });
const select = (page: Page, label: string): Locator => page.getByRole('combobox', { name: label, exact: true });

async function pixel(page: Page, x: number, y: number): Promise<RGB> {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return page.evaluate(([px, py]) => {
    const ctx = document.querySelector('canvas')?.getContext('2d');
    if (!ctx) throw new Error('design canvas not found');
    const data = ctx.getImageData(px as number, py as number, 1, 1).data;
    return [data[0], data[1], data[2]] as RGB;
  }, [x, y]);
}

const expectPixel = (page: Page, x: number, y: number, expected: RGB): Promise<void> => expect.poll(() => pixel(page, x, y), { message: `pixel at ${x}, ${y}` }).toEqual(expected);

async function placeFromMenu(page: Page, file: { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Main menu' }).click();
  await page.getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: /Place image/ }).click();
  await (await chooser).setFiles(file);
}

test('crop an image on the canvas: double-click, drag the crop box and the image, Enter applies', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'New design file' }).click();
  await expect(canvas(page)).toBeVisible();
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('canvas not visible');
  const cx = Math.floor(box.width) / 2;
  const cy = Math.floor(box.height) / 2;
  const left = cx - 100;
  const at = (x: number, y: number): [number, number] => [box.x + x, box.y + y];
  const drag = async (from: [number, number], to: [number, number]): Promise<void> => {
    await page.mouse.move(...at(...from));
    await page.mouse.down();
    await page.mouse.move(...at(...to), { steps: 8 });
    await page.mouse.up();
  };

  await placeFromMenu(page, { name: 'two halves.png', mimeType: 'image/png', buffer: TWO_HALVES });
  await expect(field(page, 'Width')).toHaveValue('200');
  await expect(select(page, 'Fill 1 image fit')).toHaveValue('FILL');
  await expectPixel(page, left + 50, cy, RED);

  // Double-clicking the image opens crop mode: the fill becomes a crop of what it showed.
  await page.mouse.dblclick(...at(cx, cy));
  await expect(select(page, 'Fill 1 image fit')).toHaveValue('CROP');
  const crop = page.getByRole('button', { name: 'Crop Fill 1' });
  await expect(crop).toHaveAttribute('aria-pressed', 'true');

  // The crop box's right handle pulled in by half: the layer is half as wide, the image stays where it was.
  await drag([left + 200, cy], [left + 100, cy]);
  await expect(field(page, 'Width')).toHaveValue('100');
  await expect(field(page, 'Fill 1 crop width')).toHaveValue('50');
  await expectPixel(page, left + 50, cy, RED);
  await expectPixel(page, left + 150, cy, PAGE);

  // The image dragged 100 to the left: its blue half now shows in the box.
  await drag([left + 50, cy], [left - 50, cy]);
  await expect(field(page, 'Fill 1 crop left')).toHaveValue('50');
  await expectPixel(page, left + 50, cy, BLUE);

  // The crop box's left handle pulled out over the image: the layer grows to the left and shows red there.
  await drag([left, cy], [left - 60, cy]);
  await expect(field(page, 'Width')).toHaveValue('160');
  await expectPixel(page, left - 30, cy, RED);
  await expectPixel(page, left + 50, cy, BLUE);

  // Enter applies: crop mode ends, the crop stays, and each step was its own undo.
  await canvas(page).focus();
  await page.keyboard.press('Enter');
  await expect(crop).toHaveAttribute('aria-pressed', 'false');
  await expect(field(page, 'Width')).toHaveValue('160');
  await page.keyboard.press('Control+z');
  await expect(field(page, 'Width')).toHaveValue('100');
  await expect(field(page, 'Fill 1 crop left')).toHaveValue('50');

  // The Crop button opens it again.
  await crop.click();
  await expect(crop).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(crop).toHaveAttribute('aria-pressed', 'false');
  expect(errors).toEqual([]);
});

test('draw a slice with S and export what is under it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'New design file' }).click();
  await expect(canvas(page)).toBeVisible();
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('canvas not visible');
  await canvas(page).focus();
  await page.keyboard.press('s');
  await expect(page.getByRole('button', { name: 'Slice', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(box.x + 300, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 380, box.y + 260, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem', { name: 'Slice 1', exact: true })).toBeVisible();
  await expect(field(page, 'Width')).toHaveValue('80');
  // A slice paints nothing: no fill, and its export setting is there from the start.
  await expect(page.getByRole('group', { name: 'Fill 1' })).toHaveCount(0);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Export Slice 1/ }).click();
  expect((await download).suggestedFilename()).toBe('Slice 1.png');
  expect(errors).toEqual([]);
});
