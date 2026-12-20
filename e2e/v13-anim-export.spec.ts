import { readFileSync } from 'node:fs';
import { expect, test, type Download, type Page } from '@playwright/test';
import { decodeGif } from '../src/engine/media/gif';
import { readMp4 } from '../src/engine/video/mp4';
import { readWebm } from '../src/engine/video/webm';
import { button, draw, layer, menu, newFile, select, set, type RGB } from './v11-helpers';

/**
 * Animation export (1.3) in the real browser: a frame with a square that
 * slides across it on its timeline, exported through File › Export
 * animation… as MP4 and WebM (WebCodecs) and GIF (the worker), each file
 * read back: its frames counted by the container readers, decoded again
 * (VideoDecoder for video, the GIF decoder) and the square's colour found
 * where it should be in the first and the last frame. Cancel stops a long
 * export; a session recorded in the prototype viewer exports too.
 */

const RED: RGB = [255, 0, 0];
const WHITE: RGB = [255, 255, 255];

const near = (actual: RGB, expected: RGB, tolerance: number): boolean => actual.every((v, i) => Math.abs(v - (expected[i] as number)) <= tolerance);

/** A 160 × 90 white frame with a red 30 × 30 square that moves from x 0 to x 130 in a second. */
async function slidingSquare(page: Page): Promise<void> {
  await draw(page, 'f', [100, 100], [300, 300]);
  await set(page, 'Width', '160');
  await set(page, 'Height', '90');
  await draw(page, 'r', [110, 110], [140, 140]);
  await set(page, 'Fill 1 colour hex', 'FF0000');
  await expect(layer(page, 'Rectangle 1')).toHaveAttribute('aria-level', '2');
  await set(page, 'X position', '0');
  await set(page, 'Y position', '30');
  await set(page, 'Width', '30');
  await set(page, 'Height', '30');
  await menu(page, 'View', 'Timeline');
  const timeline = page.getByRole('region', { name: 'Timeline' });
  await set(timeline, 'Animation duration', '1000');
  await timeline.getByRole('button', { name: 'Add keyframe' }).click();
  await timeline.getByRole('slider', { name: 'Playhead' }).fill('1000');
  await set(page, 'X position', '130');
  await timeline.getByRole('button', { name: 'Add keyframe' }).click();
  await expect(timeline.getByRole('listitem', { name: 'Track Rectangle 1 X' }).getByRole('button', { name: 'Keyframe at 1000 ms' })).toBeVisible();
  await menu(page, 'View', 'Timeline');
}

async function exportWith(page: Page, options: { format: string; fps: string; seconds: string; source?: string }): Promise<Uint8Array> {
  await menu(page, 'File', 'Export animation…');
  const dialog = page.getByRole('dialog', { name: 'Export animation' });
  await expect(dialog).toBeVisible();
  if (options.source) await dialog.getByRole('radio', { name: options.source }).check();
  await select(dialog, 'Format').selectOption(options.format);
  await select(dialog, 'Frame rate').selectOption(options.fps);
  await dialog.getByRole('textbox', { name: 'Duration in seconds' }).fill(options.seconds);
  const download = page.waitForEvent('download', { timeout: 60_000 });
  await dialog.getByRole('button', { name: /^Export (MP4|WebM|GIF)$/ }).click();
  const file: Download = await download;
  await expect(dialog.getByRole('status', { name: 'Animation export result' })).toContainText('Saved');
  const bytes = new Uint8Array(readFileSync((await file.path()) as string));
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(dialog).toBeHidden();
  return bytes;
}

/** Decodes encoded frames with the browser's VideoDecoder; the count and, of the first and last frame, the colour at each point. */
async function decodeInPage(page: Page, codec: string, description: number[] | null, samples: { data: number[]; key: boolean; time: number }[], points: [number, number][]): Promise<{ count: number; first: RGB[]; last: RGB[] }> {
  return page.evaluate(
    async ({ codec, description, samples, points }) => {
      const pictures: RGB[][] = [];
      let count = 0;
      const read = (frame: VideoFrame): RGB[] => {
        const canvas = new OffscreenCanvas(frame.displayWidth, frame.displayHeight);
        const ctx = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
        ctx.drawImage(frame, 0, 0);
        return points.map(([x, y]) => {
          const d = ctx.getImageData(x, y, 1, 1).data;
          return [d[0] ?? 0, d[1] ?? 0, d[2] ?? 0] as RGB;
        });
      };
      const decoder = new VideoDecoder({
        output: (frame) => {
          count++;
          if (count === 1 || count === samples.length) pictures.push(read(frame));
          frame.close();
        },
        error: (error) => {
          throw error;
        },
      });
      decoder.configure({ codec, ...(description ? { description: new Uint8Array(description) } : {}) });
      for (const sample of samples) decoder.decode(new EncodedVideoChunk({ type: sample.key ? 'key' : 'delta', timestamp: Math.round(sample.time * 1e6), data: new Uint8Array(sample.data) }));
      await decoder.flush();
      decoder.close();
      return { count, first: pictures[0] ?? [], last: pictures[pictures.length - 1] ?? [] };
    },
    { codec, description, samples, points },
  );
}

const POINTS: [number, number][] = [
  [15, 45],
  [140, 45],
];

test('a frame’s timeline exported as MP4, WebM and GIF, each decoded back', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await newFile(page);
  await slidingSquare(page);

  // MP4: 12 frames at 12 fps, H.264 where the browser has it (VP9 in MP4 otherwise).
  const mp4 = readMp4(await exportWith(page, { format: 'MP4', fps: '12', seconds: '1' }));
  expect([mp4.width, mp4.height]).toEqual([160, 90]);
  expect(mp4.samples).toHaveLength(12);
  expect(mp4.duration).toBeCloseTo(1, 2);
  expect(mp4.samples[0]?.key).toBe(true);
  const avc = mp4.format === 'avc1';
  const config = mp4.config as Uint8Array;
  const mp4Codec = avc ? `avc1.${[...config.subarray(1, 4)].map((b) => b.toString(16).padStart(2, '0')).join('')}` : mp4.format === 'vp09' ? `vp09.${String(config[0]).padStart(2, '0')}.${String(config[1]).padStart(2, '0')}.08` : 'av01.0.08M.08';
  const decodedMp4 = await decodeInPage(page, mp4Codec, avc ? [...config] : null, mp4.samples.map((s) => ({ data: [...s.data], key: s.key, time: s.time })), POINTS);
  expect(decodedMp4.count).toBe(12);
  expect(near(decodedMp4.first[0] as RGB, RED, 70)).toBe(true);
  expect(near(decodedMp4.first[1] as RGB, WHITE, 40)).toBe(true);
  expect(near(decodedMp4.last[0] as RGB, WHITE, 40)).toBe(true);
  expect(near(decodedMp4.last[1] as RGB, RED, 70)).toBe(true);

  // WebM: 15 frames at 15 fps.
  const webm = readWebm(await exportWith(page, { format: 'WEBM', fps: '15', seconds: '1' }));
  expect(webm.docType).toBe('webm');
  expect([webm.width, webm.height]).toEqual([160, 90]);
  expect(webm.blocks).toHaveLength(15);
  expect(webm.cues).toBeGreaterThan(0);
  const webmCodec = webm.codecId === 'V_VP9' ? 'vp09.00.10.08' : webm.codecId === 'V_VP8' ? 'vp8' : 'av01.0.08M.08';
  const decodedWebm = await decodeInPage(page, webmCodec, null, webm.blocks.map((b) => ({ data: [...b.data], key: b.key, time: b.time / 1000 })), POINTS);
  expect(decodedWebm.count).toBe(15);
  expect(near(decodedWebm.first[0] as RGB, RED, 70)).toBe(true);
  expect(near(decodedWebm.last[1] as RGB, RED, 70)).toBe(true);
  expect(near(decodedWebm.last[0] as RGB, WHITE, 40)).toBe(true);

  // GIF: 12 frames at 12 fps, each a hundredth-second multiple, colours exact (there are few of them).
  const gif = decodeGif(await exportWith(page, { format: 'GIF', fps: '12', seconds: '1' }));
  expect([gif.width, gif.height]).toEqual([160, 90]);
  expect(gif.frames).toHaveLength(12);
  expect(gif.frames.reduce((sum, frame) => sum + frame.delay, 0)).toBe(1000);
  const at = (frame: number, [x, y]: [number, number]): RGB => {
    const rgba = gif.frames[frame]?.rgba as Uint8ClampedArray;
    const i = (y * 160 + x) * 4;
    return [rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0];
  };
  expect(near(at(0, POINTS[0] as [number, number]), RED, 8)).toBe(true);
  expect(near(at(11, POINTS[0] as [number, number]), WHITE, 8)).toBe(true);
  expect(near(at(11, POINTS[1] as [number, number]), RED, 8)).toBe(true);

  // The Export section of the frame has the same dialog; a long export is cancelled from it.
  await layer(page, 'Frame 1').click();
  await button(page, 'Export animation…').click();
  const dialog = page.getByRole('dialog', { name: 'Export animation' });
  await select(dialog, 'Format').selectOption('GIF');
  await select(dialog, 'Frame rate').selectOption('50');
  await dialog.getByRole('textbox', { name: 'Duration in seconds' }).fill('100');
  await dialog.getByRole('button', { name: 'Export GIF' }).click();
  await expect(dialog.getByRole('progressbar', { name: 'Export progress' })).toBeVisible();
  await expect(dialog.getByText(/Frame \d+ of 5000/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog.getByRole('status', { name: 'Animation export result' })).toHaveText('Cancelled.');
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  expect(errors).toEqual([]);
});

test('a session recorded in the prototype viewer exports as a video of what was done', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await newFile(page);
  await slidingSquare(page);
  await layer(page, 'Frame 1').click();
  await button(page, 'Present prototype').click();
  const stage = page.getByRole('application', { name: 'Prototype' });
  await expect(stage).toBeVisible();
  await button(page, 'Record').click();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const box = await stage.boundingBox();
  if (!box) throw new Error('no stage');
  await page.mouse.click(box.x + 20, box.y + 20);
  await page.waitForTimeout(1200);
  await button(page, 'Stop').click();
  await button(page, 'Back to the editor').click();

  const bytes = await exportWith(page, { format: 'GIF', fps: '12', seconds: '1', source: 'Recorded session' });
  const gif = decodeGif(bytes);
  // The square played on load, as it did while recording: at the start on the left, at the end on the right.
  expect(gif.frames.length).toBeGreaterThan(5);
  const pixelOf = (frame: number, x: number, y: number): RGB => {
    const rgba = gif.frames[frame]?.rgba as Uint8ClampedArray;
    const i = (y * gif.width + x) * 4;
    return [rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0];
  };
  expect(near(pixelOf(0, 15, 45), RED, 8)).toBe(true);
  expect(near(pixelOf(gif.frames.length - 1, 140, 45), RED, 8)).toBe(true);
  expect(errors).toEqual([]);
});
