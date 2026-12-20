import { expect, test, type Page } from '@playwright/test';
import { button, canvas, draw, expectNear, layer, menu, near, newFile, number, select, set, type RGB } from './v11-helpers';

/**
 * Prototype device frames and the motion timeline in the real browser: a
 * square animated across a phone-sized frame with keyframes, scrubbed and
 * played in the Timeline, then presented in a device model where it plays
 * on load.
 */

const RED: RGB = [255, 0, 0];
const WHITE: RGB = [255, 255, 255];

/** A pixel of the timeline's small preview of the frame. */
async function previewPixel(page: Page, x: number, y: number): Promise<RGB> {
  const preview = page.getByRole('region', { name: 'Timeline' }).locator('canvas[aria-label="Animation preview"]');
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return preview.evaluate((element, [px, py]) => {
    const c = element as HTMLCanvasElement;
    const ratio = c.width / c.clientWidth;
    const data = c.getContext('2d')?.getImageData(Math.round(px * ratio), Math.round(py * ratio), 1, 1).data;
    return [data?.[0] ?? 0, data?.[1] ?? 0, data?.[2] ?? 0] as RGB;
  }, [x, y] as const);
}

/** A pixel of the presented screen, at a point of the frame (in the frame's own units). */
async function screenPixel(page: Page, frameWidth: number, x: number, y: number): Promise<RGB> {
  const stage = page.getByRole('application', { name: 'Prototype' });
  return stage.evaluate((element, [w, px, py]) => {
    const c = element as HTMLCanvasElement;
    const ratio = c.width / w;
    const data = c.getContext('2d')?.getImageData(Math.round(px * ratio), Math.round(py * ratio), 1, 1).data;
    return [data?.[0] ?? 0, data?.[1] ?? 0, data?.[2] ?? 0] as RGB;
  }, [frameWidth, x, y] as const);
}

test('motion timeline keyframes, scrubbed and played, then presented in a device frame where it plays on load', async ({ page }) => {
  const errors = await newFile(page);

  // A white frame the size of an iPhone 16 screen, with a red 50 × 50 square near its top-left corner.
  await draw(page, 'f', [100, 100], [300, 300]);
  await set(page, 'Width', '393');
  await set(page, 'Height', '852');
  await draw(page, 'r', [120, 120], [170, 170]);
  await set(page, 'Fill 1 colour hex', 'FF0000');
  await expect(layer(page, 'Rectangle 1')).toHaveAttribute('aria-level', '2');
  const startX = await number(page, 'X position');
  expect(startX).toBe(20);

  // View > Timeline opens the panel under the canvas, on the frame that holds the selection.
  await menu(page, 'View', 'Timeline');
  const timeline = page.getByRole('region', { name: 'Timeline' });
  await expect(timeline).toContainText('Timeline · Frame 1');
  await set(timeline, 'Animation duration', '800');
  await expect(select(timeline, 'Keyframe property')).toHaveValue('x');

  // A keyframe at 0 ms where the square is, and one at 800 ms 200 further right.
  await timeline.getByRole('button', { name: 'Add keyframe' }).click();
  const track = timeline.getByRole('listitem', { name: 'Track Rectangle 1 X' });
  await expect(track.getByRole('button', { name: 'Keyframe at 0 ms' })).toBeVisible();
  await timeline.getByRole('slider', { name: 'Playhead' }).fill('800');
  await expect(timeline.getByRole('status', { name: 'Playhead time' })).toHaveText('800 ms');
  await set(page, 'X position', String(startX + 200));
  await timeline.getByRole('button', { name: 'Add keyframe' }).click();
  await expect(track.getByRole('button', { name: 'Keyframe at 800 ms' })).toBeVisible();

  // The preview follows the playhead: the square is on the right at 800 ms and on the left at 0.
  // (The preview shows the 393-wide frame at 200 / 852 × … : the smaller of 200/393 and 180/852.)
  const k = Math.min(200 / 393, 180 / 852);
  expectNear(await previewPixel(page, (startX + 225) * k, 45 * k), RED, 40);
  expectNear(await previewPixel(page, (startX + 25) * k, 45 * k), WHITE, 40);
  await timeline.getByRole('slider', { name: 'Playhead' }).fill('0');
  expectNear(await previewPixel(page, (startX + 25) * k, 45 * k), RED, 40);
  expectNear(await previewPixel(page, (startX + 225) * k, 45 * k), WHITE, 40);

  // Play runs the playhead to the end and stops there.
  await timeline.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(timeline.getByRole('button', { name: 'Pause', exact: true }).or(timeline.getByRole('status', { name: 'Playhead time' }).filter({ hasText: '800 ms' }))).toBeVisible();
  await expect(timeline.getByRole('status', { name: 'Playhead time' })).toHaveText('800 ms', { timeout: 5000 });
  await expect(timeline.getByRole('button', { name: 'Play', exact: true })).toBeVisible();

  // The easing of a segment is chosen on its first keyframe.
  await track.getByRole('button', { name: 'Keyframe at 0 ms' }).click();
  await expect(timeline.getByRole('group', { name: 'Selected keyframe' }).or(timeline.getByLabel('Selected keyframe'))).toContainText('Rectangle 1 · X at 0 ms');
  await select(timeline, 'Segment easing').selectOption({ index: 0 });

  // It plays when the frame is shown.
  await select(timeline, 'Animation starts').selectOption('ON_LOAD');
  // The layer itself goes back to the left (there is no auto-keyframing): only the animation can move it right.
  await layer(page, 'Rectangle 1').click();
  await set(page, 'X position', String(startX));
  await expect(track.getByRole('button', { name: 'Keyframe at 800 ms' })).toBeVisible();

  // Prototype settings for the page: an iPhone 16 in pink, on a dark background.
  await canvas(page).focus();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Prototype' }).click();
  await select(page, 'Device model').selectOption('IPHONE_16');
  const colours = page.getByRole('radiogroup', { name: 'Device colour' });
  await colours.getByRole('radio', { name: 'Pink' }).click();
  await expect(colours.getByRole('radio', { name: 'Pink' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Set background colour' }).click();
  await expect(select(page, 'Device scaling')).toBeVisible();
  // The old one-word device menu has gone now that the settings exist.
  await expect(select(page, 'Prototype device')).toHaveCount(0);

  // Presented: the phone is drawn round the screen, on the chosen background, and the square slides to the right.
  await layer(page, 'Frame 1').click();
  await button(page, 'Present prototype').click();
  const stage = page.getByRole('application', { name: 'Prototype' });
  await expect(stage).toBeVisible();
  const device = page.locator('[data-device-frame]');
  await expect(device).toHaveAttribute('data-device', 'IPHONE_16');
  // The body is drawn in the chosen colour (Pink, #e7c3c6).
  await expect(device.locator('img').first()).toHaveAttribute('src', /e7c3c6/i);
  await expect(page.locator('[data-presentation-background]')).toHaveAttribute('data-presentation-background', /rgb/);
  await expect.poll(async () => near(await screenPixel(page, 393, startX + 225, 45), RED, 30), { timeout: 5000 }).toBe(true);
  expectNear(await screenPixel(page, 393, startX + 25, 45), WHITE, 30);

  // Restart plays it again from the start.
  await button(page, 'Restart').click();
  await expect.poll(async () => near(await screenPixel(page, 393, startX + 225, 45), RED, 30), { timeout: 5000 }).toBe(true);
  expect(errors).toEqual([]);
});
