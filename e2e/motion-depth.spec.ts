import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { canvas, click, drag, draw, expectNear, layer, menu, near, newFile, number, pixel, select, set, type RGB } from './v11-helpers';

/**
 * Motion on the editing canvas in the real browser: a timeline that plays
 * and scrubs there, auto-keyframing of a drag and of a typed value, a
 * preset, the animated SVG (drawn by the browser at several moments), and
 * the code for the Motion library.
 */

const RED: RGB = [255, 0, 0];
const WHITE: RGB = [255, 255, 255];

const timelineOf = (page: Page) => page.getByRole('region', { name: 'Timeline' });
const playhead = (page: Page) => timelineOf(page).getByRole('slider', { name: 'Playhead' });
const key = (page: Page, track: string, ms: number) => timelineOf(page).getByRole('listitem', { name: `Track ${track}` }).getByRole('button', { name: `Keyframe at ${ms} ms` });

/** A white 400 × 200 frame with a red 50 × 50 square at 20, 20, the square selected and the Timeline open. Returns where the frame is on the canvas. */
async function square(page: Page): Promise<{ x: number; y: number }> {
  await draw(page, 'f', [100, 100], [500, 300]);
  await draw(page, 'r', [120, 120], [170, 170]);
  await set(page, 'Fill 1 colour hex', 'FF0000');
  await expect(layer(page, 'Rectangle 1')).toHaveAttribute('aria-level', '2');
  await menu(page, 'View', 'Timeline');
  await expect(timelineOf(page)).toContainText('Timeline · Frame 1');
  return { x: 100, y: 100 };
}

test('auto-keyframing records a drag and a typed value; the animation plays and scrubs on the canvas; the design stays', async ({ page }) => {
  const errors = await newFile(page);
  const at = await square(page);
  const auto = timelineOf(page).getByRole('button', { name: 'Auto-keyframe' });
  await auto.click();
  await expect(auto).toHaveAttribute('aria-pressed', 'true');

  // Dragged on the canvas at 1000 ms: a keyframe there, and one at the start where it was.
  await playhead(page).fill('1000');
  await drag(page, [at.x + 45, at.y + 45], [at.x + 245, at.y + 45]);
  await expect(key(page, 'Rectangle 1 X', 0)).toBeVisible();
  await expect(key(page, 'Rectangle 1 X', 1000)).toBeVisible();
  expect(await number(page, 'X position')).toBe(220);
  await click(page, [at.x + 390, at.y + 290]);
  expectNear(await pixel(page, at.x + 245, at.y + 45), RED);
  expectNear(await pixel(page, at.x + 45, at.y + 45), WHITE);

  // The canvas, the hit test and the panel follow the playhead, with nothing selected too.
  await playhead(page).fill('0');
  await expect.poll(async () => near(await pixel(page, at.x + 45, at.y + 45), RED)).toBe(true);
  await playhead(page).fill('1000');
  await click(page, [at.x + 245, at.y + 45]);
  await expect(layer(page, 'Rectangle 1')).toHaveAttribute('aria-selected', 'true');
  await playhead(page).fill('500');
  await set(page, 'Y position', '100');
  await expect(key(page, 'Rectangle 1 Y', 500)).toBeVisible();

  // One undo for each change.
  await canvas(page).focus();
  await page.keyboard.press('Control+z');
  await expect(key(page, 'Rectangle 1 Y', 500)).toHaveCount(0);
  await expect(key(page, 'Rectangle 1 X', 1000)).toBeVisible();

  // Off again: the canvas shows the design, where the square never moved.
  await auto.click();
  expect(await number(page, 'X position')).toBe(20);
  await expect.poll(async () => near(await pixel(page, at.x + 45, at.y + 45), RED)).toBe(true);

  // Playing shows on the canvas: the square passes the middle, then the design is back.
  await set(timelineOf(page), 'Animation duration', '1500');
  await playhead(page).fill('0');
  await timelineOf(page).getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => near(await pixel(page, at.x + 145, at.y + 45), RED), { intervals: [30], timeout: 3000 }).toBe(true);
  await expect(timelineOf(page).getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await expect.poll(async () => near(await pixel(page, at.x + 45, at.y + 45), RED)).toBe(true);
  expectNear(await pixel(page, at.x + 145, at.y + 45), WHITE);

  // Dragging the playhead shows on the canvas while it is held.
  const slider = (await playhead(page).boundingBox())!;
  await page.mouse.move(slider.x + 8, slider.y + slider.height / 2);
  await page.mouse.down();
  await page.mouse.move(slider.x + slider.width - 2, slider.y + slider.height / 2, { steps: 5 });
  await expect.poll(async () => near(await pixel(page, at.x + 245, at.y + 45), RED)).toBe(true);
  await page.mouse.up();
  await expect.poll(async () => near(await pixel(page, at.x + 45, at.y + 45), RED)).toBe(true);
  expect(errors).toEqual([]);
});

test('a preset, exported as an SVG that the browser plays as the timeline does, and its code', async ({ page }) => {
  const errors = await newFile(page);
  await square(page);
  const timeline = timelineOf(page);
  await timeline.getByRole('button', { name: 'Presets' }).click();
  await select(timeline, 'Preset').selectOption('MOVE_OUT');
  await select(timeline, 'Preset direction').selectOption('RIGHT');
  await set(timeline, 'Preset distance', '200');
  await set(timeline, 'Preset length', '1000');
  await timeline.getByRole('button', { name: 'Apply preset' }).click();
  await expect(key(page, 'Rectangle 1 X', 1000)).toBeVisible();
  // It grows as well, and turns blue: looks that are shown in turn.
  await timeline.getByRole('button', { name: 'Auto-keyframe' }).click();
  await playhead(page).fill('1000');
  await set(page, 'Height', '150');
  await set(page, 'Fill 1 colour hex', '0000FF');
  await expect(key(page, 'Rectangle 1 Fill', 1000)).toBeVisible();
  await timeline.getByRole('button', { name: 'Auto-keyframe' }).click();

  await menu(page, 'File', 'Export animation…');
  const dialog = page.getByRole('dialog', { name: 'Export animation' });
  await select(dialog, 'Format').selectOption('SVG');
  const waiting = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export SVG' }).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe('Frame 1.svg');
  await expect(dialog.getByRole('status', { name: 'Animation export result' })).toContainText('Saved Frame 1.svg: plays by itself');
  const svg = readFileSync((await download.path()) as string, 'utf8');

  // The file on a page of its own, stopped at a moment: the colours of some points of it.
  const viewer = await page.context().newPage();
  await viewer.setContent(`<body style="margin:0;background:#fff">${svg}</body>`);
  const shot = async (time: number, points: [number, number][]): Promise<RGB[]> => {
    await viewer.evaluate((moment) => document.getAnimations().forEach((animation) => { animation.pause(); animation.currentTime = moment; }), time);
    const picture = (await viewer.screenshot()).toString('base64');
    return viewer.evaluate(async ([data, list]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data as string}`;
      await image.decode();
      const surface = new OffscreenCanvas(image.width, image.height);
      const ctx = surface.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      return (list as [number, number][]).map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)] as RGB);
    }, [picture, points] as const);
  };
  const start = await shot(0, [[45, 45], [245, 45], [45, 120]]);
  expectNear(start[0]!, RED);
  expectNear(start[1]!, WHITE);
  expectNear(start[2]!, WHITE);
  const end = await shot(999.9, [[45, 45], [245, 45], [245, 150]]);
  expectNear(end[0]!, WHITE);
  expectNear(end[1]!, [0, 0, 255], 12);
  expectNear(end[2]!, [0, 0, 255], 12);
  // Part of the way it is neither, and still one square.
  const [middle] = await shot(500, [[110, 45]]);
  expect(middle![0]).toBeGreaterThan(60);
  expect(middle![2]).toBeGreaterThan(60);
  expect(middle![1]).toBeLessThan(10);
  await viewer.close();
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();

  await page.getByRole('tab', { name: 'Inspect' }).click();
  await select(page, 'Animation code').selectOption('REACT');
  await expect(page.getByLabel('React (Motion) animation of Frame 1')).toContainText('<motion.div');
  expect(errors).toEqual([]);
});
