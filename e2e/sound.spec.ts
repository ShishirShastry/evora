import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { button, canvas, draw, layer, menu, newFile, select, set } from './v11-helpers';

/**
 * Sound on the timeline in a real browser. What is heard is measured, not
 * only that something plays: exported videos are decoded again and the
 * moments at which a tone begins and ends compared with the timeline; what
 * the Timeline, the prototype viewer and a slide show send to the speakers is
 * listened to beside the playhead.
 */

const RATE = 48_000;
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

/** A WAV file: `quiet` ms of silence, then a 1 kHz tone, `length` ms in all. */
function wav(length: number, quiet = 0): Buffer {
  const count = Math.round((length / 1000) * RATE);
  const out = Buffer.alloc(44 + count * 2);
  out.write('RIFF', 0);
  out.writeUInt32LE(36 + count * 2, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(RATE, 24);
  out.writeUInt32LE(RATE * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(count * 2, 40);
  for (let i = Math.round((quiet / 1000) * RATE); i < count; i++) out.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 1000 * i) / RATE) * 16_000), 44 + i * 2);
  return out;
}

const timelineOf = (page: Page) => page.getByRole('region', { name: 'Timeline' });

/** A white 160 × 90 frame, and a timeline with one sound on it. */
async function frameWithSound(page: Page, file: { name: string; buffer: Buffer }, duration: number, start: number): Promise<void> {
  await draw(page, 'f', [100, 100], [300, 300]);
  await set(page, 'Width', '160');
  await set(page, 'Height', '90');
  await menu(page, 'View', 'Timeline');
  await addSound(page, file);
  await expect(timelineOf(page).getByRole('list', { name: 'Sounds' })).toBeVisible();
  await set(timelineOf(page), 'Animation duration', String(duration));
  await set(timelineOf(page), 'Sound start', String(start));
}

async function addSound(page: Page, file: { name: string; buffer: Buffer }): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await button(timelineOf(page), 'Add sound').click();
  await (await chooser).setFiles({ ...file, mimeType: 'audio/wav' });
}

async function exportVideo(page: Page, format: 'MP4' | 'WEBM' | 'GIF', seconds: string, source?: string): Promise<{ bytes: Uint8Array; note: string }> {
  await menu(page, 'File', 'Export animation…');
  const dialog = page.getByRole('dialog', { name: 'Export animation' });
  if (source) await dialog.getByRole('radio', { name: source }).check();
  await select(dialog, 'Format').selectOption(format);
  await select(dialog, 'Frame rate').selectOption('24');
  await dialog.getByRole('textbox', { name: 'Duration in seconds' }).fill(seconds);
  if (format === 'GIF') await expect(dialog).toContainText('GIF files have no sound');
  const download = page.waitForEvent('download', { timeout: 60_000 });
  await dialog.getByRole('button', { name: /^Export (MP4|WebM|GIF)$/ }).click();
  const bytes = new Uint8Array(readFileSync((await (await download).path()) as string));
  const status = dialog.getByRole('status', { name: 'Animation export result' });
  await expect(status).toContainText('Saved');
  const note = (await status.textContent()) ?? '';
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  return { bytes, note };
}

/** The sound of a video as samples from its moment 0 on, by ffmpeg. */
function soundIn(bytes: Uint8Array, extension: string): { samples: Float32Array; streams: string[] } {
  const dir = mkdtempSync(join(tmpdir(), 'evora-sound-'));
  try {
    const file = join(dir, `out.${extension}`);
    writeFileSync(file, bytes);
    const streams = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', file]).toString().trim().split(/\s+/);
    // The stream itself begins with the video (its encoder's own few milliseconds apart), so that a sample's place is its moment.
    const begins = Number(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=start_time', '-of', 'csv=p=0', file]).toString().trim());
    expect(Math.abs(begins)).toBeLessThan(0.0071);
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a', '-af', 'pan=mono|c0=c0', '-ar', String(RATE), '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
    return { samples: new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)), streams };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The stretches in which something is heard, in milliseconds. */
function heard(samples: Float32Array, level = 0.05): [number, number][] {
  const out: [number, number][] = [];
  const gap = RATE * 0.01;
  let from = -1;
  let last = -1;
  for (let i = 0; i <= samples.length; i++) {
    if (i < samples.length && Math.abs(samples[i] as number) > level) {
      if (from < 0) from = i;
      last = i;
    } else if (from >= 0 && (i - last > gap || i === samples.length)) {
      out.push([(from / RATE) * 1000, (last / RATE) * 1000]);
      from = -1;
    }
  }
  return out;
}

const loudest = (samples: Float32Array, at: number): number => {
  let most = 0;
  for (let i = Math.round(((at - 5) / 1000) * RATE); i < ((at + 5) / 1000) * RATE; i++) most = Math.max(most, Math.abs(samples[i] ?? 0));
  return most;
};

function expectHeard(samples: Float32Array, expected: [number, number][], slack: number): void {
  const found = heard(samples);
  const text = JSON.stringify(found);
  expect(found.length, text).toBe(expected.length);
  found.forEach(([from, to], i) => {
    expect(Math.abs(from - expected[i]![0]), `begins: ${text}`).toBeLessThan(slack);
    expect(Math.abs(to - expected[i]![1]), `ends: ${text}`).toBeLessThan(slack);
  });
}

test('exported videos have the sound at its moment, round after round, trimmed, faded and as loud as set', async ({ page }) => {
  test.skip(!hasFfmpeg, 'ffmpeg decodes the videos');
  const errors = await newFile(page);
  // Of 900 ms, the first 300 silent: heard from 400 for 500 ms in a timeline of 1200 ms that goes round.
  await frameWithSound(page, { name: 'Tone.wav', buffer: wav(900, 300) }, 1200, 400);
  const timeline = timelineOf(page);
  await set(timeline, 'Sound trim start', '300');
  await set(timeline, 'Sound trim end', '800');
  await timeline.getByRole('checkbox', { name: 'Loop animation' }).check();
  const rounds: [number, number][] = [[400, 900], [1600, 2100], [2800, 3000]];
  for (const [format, extension] of [['WEBM', 'webm'], ['MP4', 'mp4']] as const) {
    const { bytes, note } = await exportVideo(page, format, '3');
    expect(note).toContain('with sound');
    const { samples, streams } = soundIn(bytes, extension);
    expect(streams).toHaveLength(2);
    expectHeard(samples, rounds, 2);
    expect(Math.abs(samples.length / RATE - 3)).toBeLessThan(0.05);
    expect(Math.abs(loudest(samples, 650) - 0.488)).toBeLessThan(0.05);
  }
  await set(timeline, 'Sound volume', '50');
  await set(timeline, 'Sound fade in', '200');
  await set(timeline, 'Sound fade out', '200');
  const { samples } = soundIn((await exportVideo(page, 'WEBM', '1.2')).bytes, 'webm');
  const gains = [450, 500, 550, 650, 750, 800, 850].map((at) => loudest(samples, at) / 0.488);
  [0.125, 0.25, 0.375, 0.5, 0.375, 0.25, 0.125].forEach((gain, i) => expect(Math.abs(gains[i]! - gain), gains.join(' ')).toBeLessThan(0.05));
  const gif = await exportVideo(page, 'GIF', '1');
  expect(gif.note).toContain('sound on the timeline was left out');
  expect(errors).toEqual([]);
});

test('sounds are added, moved, trimmed, muted, undone and deleted on the Timeline', async ({ page }) => {
  const errors = await newFile(page);
  await draw(page, 'f', [100, 100], [300, 300]);
  await menu(page, 'View', 'Timeline');
  const timeline = timelineOf(page);
  // What is no sound file says so, and changes nothing.
  await addSound(page, { name: 'fake.wav', buffer: Buffer.from('<html>not a sound</html>') });
  await expect(timeline.getByRole('status', { name: 'Sound file' })).toContainText('This is not a sound file that can be used');
  await expect(timeline.getByRole('list', { name: 'Sounds' })).toHaveCount(0);
  await addSound(page, { name: 'Tone.wav', buffer: wav(1000, 400) });
  const clip = timeline.getByRole('button', { name: /^Sound Tone\.wav at/ });
  await expect(clip).toBeVisible();
  await expect(timeline.getByRole('status', { name: 'Sound file' })).toHaveCount(0);
  const value = (label: string) => timeline.getByRole('textbox', { name: label, exact: true }).inputValue();
  expect(await value('Animation duration')).toBe('1000');
  await set(timeline, 'Animation duration', '2000');
  // The waveform: nothing in the first 40%, something after it.
  const drawn = () =>
    clip.locator('canvas').evaluate((element: HTMLCanvasElement) => {
      const { data } = element.getContext('2d')!.getImageData(0, 0, element.width, element.height);
      const tall = (share: number): number => {
        const x = Math.floor(element.width * share);
        let count = 0;
        for (let y = 0; y < element.height; y++) if (data[(y * element.width + x) * 4 + 3]! > 100) count++;
        return count / element.height;
      };
      return [tall(0.2), tall(0.7)];
    });
  await expect.poll(async () => (await drawn())[1]).toBeGreaterThan(0.3);
  expect((await drawn())[0]).toBeLessThan(0.1);
  // Dragged by a quarter of the timeline, then its start cut off by an eighth.
  const lane = (await timeline.locator('[data-sound-lane]').boundingBox())!;
  const box = (await clip.boundingBox())!;
  const y = box.y + box.height / 2;
  const drag = async (from: number, by: number): Promise<void> => {
    await page.mouse.move(from, y);
    await page.mouse.down();
    await page.mouse.move(from + by, y, { steps: 5 });
    await page.mouse.up();
  };
  await drag(box.x + box.width / 2, lane.width / 4);
  expect(Math.abs(Number(await value('Sound start')) - 500)).toBeLessThan(8);
  await drag(box.x + lane.width / 4 + 2, lane.width / 8);
  expect(Math.abs(Number(await value('Sound start')) - 750)).toBeLessThan(12);
  expect(Math.abs(Number(await value('Sound trim start')) - 250)).toBeLessThan(8);
  await drag(box.x + lane.width / 4 + box.width - 2, -lane.width / 8);
  expect(Math.abs(Number(await value('Sound trim end')) - 750)).toBeLessThan(8);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/sound.png` });
  await timeline.getByRole('checkbox', { name: 'Mute sound' }).check();
  await expect(timeline.getByRole('checkbox', { name: 'Mute sound' })).toBeChecked();
  await canvas(page).focus();
  for (let i = 0; i < 2; i++) await page.keyboard.press('ControlOrMeta+z');
  await expect(timeline.getByRole('checkbox', { name: 'Mute sound' })).not.toBeChecked();
  expect(await value('Sound trim end')).toBe('1000');
  await button(timeline, 'Delete sound').click();
  await expect(clip).toHaveCount(0);
  expect(errors).toEqual([]);
});

/** Listens to what goes to the speakers, in every context the page makes. */
async function listen(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const taps: AnalyserNode[] = [];
    const connect = AudioNode.prototype.connect;
    const join = connect as (this: AudioNode, to: AudioNode, ...rest: number[]) => AudioNode;
    AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode, ...rest: number[]) {
      if (to instanceof AudioDestinationNode && this.context instanceof AudioContext) {
        const tap = this.context.createAnalyser();
        tap.fftSize = 256;
        join.call(this, tap);
        taps.push(tap);
      }
      return join.call(this, to, ...rest);
    } as typeof connect;
    (window as unknown as { level: () => number }).level = () =>
      Math.max(
        0,
        ...taps.map((tap) => {
          const data = new Float32Array(tap.fftSize);
          tap.getFloatTimeDomainData(data);
          return Math.max(...data.map(Math.abs));
        }),
      );
  });
}

test('the Timeline plays the sound where the playhead is, and lets it be heard when the playhead is dragged', async ({ page }) => {
  await listen(page);
  const errors = await newFile(page);
  await frameWithSound(page, { name: 'Tone.wav', buffer: wav(500) }, 1500, 600);
  const timeline = timelineOf(page);
  await timeline.getByRole('checkbox', { name: 'Loop animation' }).check();
  const slider = timeline.getByRole('slider', { name: 'Playhead' });
  await slider.fill('0');
  await button(timeline, 'Play').click();
  const seen = await slider.evaluate(async (element: HTMLInputElement) => {
    const out: [number, number][] = [];
    const until = performance.now() + 4000;
    while (performance.now() < until) {
      await new Promise(requestAnimationFrame);
      out.push([Number(element.value), (window as unknown as { level: () => number }).level()]);
    }
    return out;
  });
  const begins = seen.filter(([, level], i) => i > 0 && level > 0.1 && seen[i - 1]![1] <= 0.1).map(([time]) => time);
  const ends = seen.filter(([, level], i) => i > 0 && level <= 0.1 && seen[i - 1]![1] > 0.1).map(([time]) => time);
  expect(begins.length).toBeGreaterThanOrEqual(2);
  expect(begins.length).toBeLessThanOrEqual(3);
  for (const time of begins) expect(Math.abs(time - 600), begins.join(' ')).toBeLessThan(90);
  for (const time of ends) expect(Math.abs(time - 1100), ends.join(' ')).toBeLessThan(90);
  await button(timeline, 'Pause').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { level: () => number }).level())).toBeLessThan(0.01);
  // Dragged over the sound it is heard; beside it, it is not.
  const loud = async (time: string): Promise<number> => {
    await slider.fill(time);
    let most = 0;
    for (let i = 0; i < 8; i++) most = Math.max(most, await page.evaluate(() => (window as unknown as { level: () => number }).level()));
    return most;
  };
  expect(await loud('800')).toBeGreaterThan(0.1);
  await page.waitForTimeout(250);
  expect(await loud('200')).toBeLessThan(0.01);
  expect(errors).toEqual([]);
});

/** The level over a time, sampled in the page. */
const levels = (page: Page, ms: number): Promise<number> =>
  page.evaluate(async (ms) => {
    let most = 0;
    const until = performance.now() + ms;
    while (performance.now() < until) {
      await new Promise(requestAnimationFrame);
      most = Math.max(most, (window as unknown as { level: () => number }).level());
    }
    return most;
  }, ms);

test('the prototype and the exported flow play it too, with a button that mutes it', async ({ page }) => {
  await listen(page);
  const errors = await newFile(page);
  await frameWithSound(page, { name: 'Tone.wav', buffer: wav(700) }, 1000, 200);
  await timelineOf(page).getByRole('checkbox', { name: 'Loop animation' }).check();
  await expect(layer(page, 'Frame 1')).toBeVisible();
  if (hasFfmpeg) {
    const { samples } = soundIn((await exportVideo(page, 'WEBM', '2', 'Prototype flow')).bytes, 'webm');
    expectHeard(samples, [[200, 900], [1200, 1900]], 2);
  }
  await page.getByRole('button', { name: 'Present prototype', exact: true }).click();
  await button(page, 'Restart').click();
  expect(await levels(page, 1500)).toBeGreaterThan(0.3);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/sound-prototype.png` });
  await button(page, 'Mute sound').click();
  await page.waitForTimeout(200);
  expect(await levels(page, 1200)).toBeLessThan(0.01);
  await button(page, 'Unmute sound').click();
  expect(await levels(page, 1500)).toBeGreaterThan(0.3);
  expect(errors).toEqual([]);
});

test('a prototype opened from its address waits for a click before it is heard', async ({ playwright, baseURL }, info) => {
  // A browser without a window lets everything play: this one keeps the rule that people's browsers have.
  const { launchOptions, channel, viewport } = info.project.use;
  const browser = await playwright.chromium.launch({ channel, ...launchOptions, args: [...(launchOptions?.args ?? []), '--autoplay-policy=document-user-activation-required'] });
  try {
    const context = await browser.newContext({ baseURL, viewport });
    const page = await context.newPage();
    await newFile(page);
    await frameWithSound(page, { name: 'Tone.wav', buffer: wav(700) }, 1000, 200);
    await timelineOf(page).getByRole('checkbox', { name: 'Loop animation' }).check();
    await page.getByRole('button', { name: 'Present prototype', exact: true }).click();
    await expect(button(page, 'Mute sound')).toBeVisible();
    const other = await context.newPage();
    await listen(other);
    await other.goto(page.url());
    // Asking the page anything counts as a click to it, so it is left alone until the prototype is there.
    await other.waitForTimeout(4000);
    const turnOn = button(other, 'Turn on sound');
    await expect(turnOn).toBeVisible();
    expect(await levels(other, 800)).toBeLessThan(0.01);
    await turnOn.click();
    // Turned on, and not muted by the same click.
    await expect(button(other, 'Mute sound')).toBeVisible();
    expect(await levels(other, 1500)).toBeGreaterThan(0.3);
  } finally {
    await browser.close();
  }
});

test('a slide show plays the sound of the slide that is shown, and stops it on the next one', async ({ page }) => {
  await listen(page);
  await page.goto('/');
  await button(page, 'New file of another kind').click();
  await page.getByRole('menuitem', { name: 'Slides', exact: true }).click();
  await expect(canvas(page)).toBeVisible();
  await menu(page, 'View', 'Timeline');
  await layer(page, 'Title').click();
  await addSound(page, { name: 'Tone.wav', buffer: wav(4000) });
  await expect(timelineOf(page).getByRole('list', { name: 'Sounds' })).toBeVisible();
  await menu(page, 'View', 'Timeline');
  await button(page, 'New slide').click();
  await menu(page, 'Slides', 'Present from the beginning');
  await expect(button(page, 'Mute sound')).toBeVisible();
  expect(await levels(page, 1000)).toBeGreaterThan(0.3);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/sound-slides.png` });
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(1000);
  expect(await levels(page, 500)).toBeLessThan(0.01);
});
