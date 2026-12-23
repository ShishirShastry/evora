import { execFileSync, spawnSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { difference, hostSite, makeSite, SITE } from './website-helpers';
import { canvas, click, draw, layer, menu, newFile, select, set } from './v11-helpers';

/**
 * Text that animates by letter, word or line, drawn by the application's own
 * renderer and compared pixel by pixel: with the still text, with the whole
 * text moved, and with what a browser shows of the animated SVG and of the
 * website at the same moments.
 */

const text = (id: string, y: number, characters: string, props: Record<string, unknown> = {}) => ({ type: 'TEXT', id, props: { name: id, x: 40, y, width: 520, height: 60, textAutoResize: 'NONE', fontSize: 32, characters, fills: ['#102040'], ...props } });
const TEXTS = [
  text('latin', 10, 'AVATAR To Wave. LTd'),
  text('accents', 70, 'Ae\u0301o\u0302 n\u0303 é 👩‍👩‍👧 🇩🇪 👍🏽 ok'),
  text('arabic', 130, 'مرحبا بالعالم hello'),
  text('hindi', 190, 'नमस्ते दुनिया क्षत्रिय'),
  text('lines', 250, 'Several words that wrap over some lines of the text box, justified to it.', { width: 400, height: 130, fontSize: 24, textAlign: 'JUSTIFIED' }),
  text('turned', 400, 'Turned words here', { rotation: 10 }),
  text('gradient', 340, 'Gradient', { x: 460, width: 130, fontSize: 28, fills: [{ type: 'GRADIENT_LINEAR', from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stops: [{ position: 0, color: { r: 1, g: 0, b: 0 }, opacity: 1 }, { position: 1, color: { r: 0, g: 0, b: 1 }, opacity: 1 }], opacity: 1, visible: true }] }),
  text('mirrored', 440, 'Mirrored', { x: 440, width: 140, fontSize: 28, flipX: true }),
  text('styled', 500, 'Mixed Big small', { styleRanges: [{ start: 6, end: 9, fontSize: 44, color: { r: 1, g: 0, b: 0 } }], letterSpacing: 2, textAlign: 'CENTER' }),
];
const IDS = TEXTS.map((entry) => entry.id);
type Split = { by: string; order: string; delay: number };
/** By how far each text moves and what else it does, over 600 ms of a second. */
const tracksFor = (moves: { property: string; from: number; to: number }[]) => (id: string, own: { x: number; y: number; rotation: number }) =>
  moves.map(({ property, from, to }) => {
    const base = property === 'x' || property === 'y' || property === 'rotation' ? own[property] : 0;
    return { nodeId: id, property, keyframes: [{ time: 0, value: base + from, easing: 'EASE_OUT' }, { time: 600, value: base + to, easing: 'LINEAR' }] };
  });

function frame(split: Split | null, moves: { property: string; from: number; to: number }[], loop = false) {
  const make = tracksFor(moves);
  return {
    type: 'FRAME',
    id: 'screen',
    props: {
      name: 'Screen',
      x: 0,
      y: 0,
      width: 600,
      height: 600,
      fills: ['#ffffff'],
      motion: {
        duration: 1000,
        loop,
        trigger: 'ON_LOAD',
        delay: 0,
        tracks: TEXTS.flatMap(({ id, props }) => make(id, { x: props.x as number, y: props.y as number, rotation: ((props as Record<string, unknown>).rotation as number) ?? 0 })),
        ...(split ? { splits: IDS.map((nodeId) => ({ nodeId, ...split })) } : {}),
      },
    },
    children: TEXTS,
  };
}

/** The frame at some moments as pictures, and its animated SVG. */
async function shots(page: Page, spec: ReturnType<typeof frame>, times: number[], video = false): Promise<{ still: string; at: string[]; svg: string; webm: string }> {
  return page.evaluate(
    async ({ spec, times, video }) => {
      const load = (path: string): Promise<Record<string, any>> => import(/* @vite-ignore */ path); // eslint-disable-line @typescript-eslint/no-explicit-any
      const core = await load('/src/core/index.ts');
      const { draw } = await load('/src/engine/export/export.ts');
      const { exportAnimatedSvg } = await load('/src/engine/export/animatedSvg.ts');
      const { exportEnvironment } = await load('/src/ui/editor/exporting.ts');
      const { bundledFonts } = await load('/src/engine/text/fonts.ts');
      const { getBrowserMeasurer } = await load('/src/engine/text/measure.ts');
      await Promise.all(bundledFonts().map((request: { font: string; text: string }) => document.fonts.load(request.font, request.text)));
      core.clearTextLayoutCache();
      let doc = core.createDocument('Test');
      const pageId = Object.keys(doc.nodes)[0] as string;
      const nodes: Record<string, unknown> = { ...doc.nodes };
      const hex = (value: string) => core.solidPaint({ r: parseInt(value.slice(1, 3), 16) / 255, g: parseInt(value.slice(3, 5), 16) / 255, b: parseInt(value.slice(5, 7), 16) / 255 });
      const add = (entry: any, parent: string, i: number): void => { // eslint-disable-line @typescript-eslint/no-explicit-any
        nodes[entry.id] = { ...core.createLayer(entry.type, parent, `a${i}`, { ...entry.props, fills: entry.props.fills.map((fill: unknown) => (typeof fill === 'string' ? hex(fill) : fill)) }), id: entry.id };
        (entry.children ?? []).forEach((child: unknown, k: number) => add(child, entry.id, k));
      };
      add(spec, pageId, 0);
      doc = core.restoreLayout(doc, { ...doc, nodes }, getBrowserMeasurer());
      const env = exportEnvironment({ loadAsset: async () => null }, { get: () => null });
      const picture = (d: unknown): string => draw(d, { pageId, bounds: { x: 0, y: 0, width: 600, height: 600 }, roots: ['screen'] }, 1, { r: 1, g: 1, b: 1 }, env).toDataURL();
      const { file } = await exportAnimatedSvg(doc, { frameId: 'screen', duration: 1000, fps: 30, loop: spec.props.motion.loop, scale: 1, name: 'Screen' }, env);
      let webm = '';
      if (video) {
        const { exportAnimation } = await load('/src/engine/video/exportAnimation.ts');
        const createCanvas = (width: number, height: number) => Object.assign(document.createElement('canvas'), { width, height });
        const made = await exportAnimation(doc, { source: { kind: 'FRAME', frameId: 'screen' }, format: 'WEBM', fps: 20, duration: 1000, scale: 1, quality: 'HIGH', name: 'Screen' }, { measurer: getBrowserMeasurer(), images: { get: () => null }, load: async () => null, createCanvas });
        for (const byte of made.bytes as Uint8Array) webm += String.fromCharCode(byte);
        webm = btoa(webm);
      }
      return { webm, still: picture(doc), at: times.map((time) => picture(core.documentAt(doc, 'screen', time))), svg: new TextDecoder().decode(file.bytes) };
    },
    { spec, times, video } as never,
  );
}

/** What a page shows with all its animations at one moment. */
async function at(viewer: Page, time: number): Promise<string> {
  await viewer.evaluate(async (time) => {
    await document.fonts.ready;
    for (const animation of document.getAnimations()) {
      animation.pause();
      animation.currentTime = time;
    }
  }, time);
  return `data:image/png;base64,${(await viewer.screenshot({ clip: { x: 0, y: 0, width: 600, height: 600 } })).toString('base64')}`;
}

test('letters, words and lines are those of the still text: kerned, joined and in their places', async ({ page }) => {
  await page.goto('/');
  for (const by of ['LETTER', 'WORD', 'LINE']) {
    // All parts moved alike must look like the text moved as a whole, though each is drawn by itself.
    const moves = [{ property: 'y', from: 20, to: 0 }];
    const parts = await shots(page, frame({ by, order: 'FORWARD', delay: 0 }, moves), [0, 1000]);
    const whole = await shots(page, frame(null, moves), [0, 1000]);
    const off = await difference(page, parts.at[0] as string, whole.at[0] as string);
    console.log(by, 'parts against the whole, moved', off);
    expect(off).toBeLessThan(0.004);
    // At rest nothing at all differs from the still text.
    expect(parts.at[1] === parts.still).toBe(true);
    expect(parts.at[0] === parts.still).toBe(false);
  }
});

const FLY = [{ property: 'y', from: 24, to: 0 }, { property: 'x', from: -10, to: 0 }, { property: 'opacity', from: 0, to: 1 }, { property: 'rotation', from: 30, to: 0 }, { property: 'scale', from: 0.5, to: 1 }];
const BLUR = [{ property: 'blur', from: 6, to: 0 }];
for (const [by, order, loop, moves] of [['LETTER', 'FORWARD', false, FLY], ['WORD', 'CENTER', false, FLY], ['LINE', 'BACKWARD', false, FLY], ['LETTER', 'RANDOM', true, FLY], ['WORD', 'FORWARD', false, BLUR]] as const) {
  test(`the animated SVG and the website show the canvas's moments: ${by} ${order}${moves === BLUR ? ' blur' : ''}${loop ? ', going round' : ''}`, async ({ page, context }) => {
    await page.goto('/');
    const spec = frame({ by, order, delay: 30 }, moves as never, loop);
    const times = [0, 200, 450, 800, loop ? 999.9 : 1000];
    const made = await shots(page, spec, times);
    const viewer = await context.newPage();
    await viewer.setContent(`<body style="margin:0;background:#fff">${made.svg}</body>`);
    const site = await makeSite(page, [spec]);
    const web = await context.newPage();
    await web.setViewportSize({ width: 600, height: 700 });
    await hostSite(web, site);
    await web.goto(SITE);
    for (const [index, time] of times.entries()) {
      const canvas = made.at[index] as string;
      const [svg, html] = [await at(viewer, time), await at(web, time)];
      if (process.env.SHOTS) {
        const { writeFileSync } = await import('node:fs');
        for (const [name, url] of [['canvas', canvas], ['svg', svg], ['web', html]] as const) writeFileSync(`${process.env.SHOTS}/${by}-${order}-${moves === BLUR ? 'blur-' : ''}${time}-${name}.png`, Buffer.from(url.split(',')[1] as string, 'base64'));
      }
      const [a, b, moved] = [await difference(page, canvas, svg, 1), await difference(page, canvas, html, 1), await difference(page, canvas, made.still)];
      console.log(by, order, time, 'svg', a.toFixed(4), 'website', b.toFixed(4), 'canvas against still', moved.toFixed(4));
      expect.soft(a).toBeLessThan(0.004);
      expect.soft(b).toBeLessThan(0.006);
      if (time < 500) expect(moved).toBeGreaterThan(0.01);
    }
    await viewer.close();
    await web.close();
  });
}

test('an exported video shows the parts at their moments', async ({ page }) => {
  test.skip(spawnSync('ffmpeg', ['-version']).status !== 0, 'ffmpeg decodes the video');
  await page.goto('/');
  const times = [100, 300, 500, 700, 900];
  const moves = [{ property: 'opacity', from: 0, to: 1 }, { property: 'y', from: 30, to: 0 }];
  const { at: moments, webm } = await shots(page, frame({ by: 'LETTER', order: 'FORWARD', delay: 20 }, moves), times, true);
  const size = 600 * 600 * 3;
  const raw = (input: Buffer): Buffer => execFileSync('ffmpeg', ['-v', 'error', '-i', '-', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { input, maxBuffer: 1 << 28 });
  const film = raw(Buffer.from(webm, 'base64'));
  expect(film.length / size).toBe(20);
  const pictures = moments.map((url) => raw(Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')));
  const apart = (a: Buffer, b: Buffer): number => {
    let sum = 0;
    for (let i = 0; i < size; i++) sum += Math.abs(a[i]! - b[i]!);
    return sum / size;
  };
  times.forEach((time, i) => {
    // Of all the video's pictures the one of that moment is the most alike (once everything has arrived they are all the same).
    const rows = Array.from({ length: 20 }, (_, k) => apart(film.subarray(k * size, (k + 1) * size), pictures[i]!));
    const own = rows[time / 50]!;
    expect(own, rows.join(' ')).toBeLessThan(1);
    if (time < 800) expect(rows.indexOf(Math.min(...rows)), rows.join(' ')).toBe(time / 50);
    if (process.env.SHOTS) console.log(time, own.toFixed(3), rows[time / 50 - 1]!.toFixed(3));
  });
});

test('a text is split in the Timeline and plays by letter on the canvas and in the prototype', async ({ page }) => {
  const errors = await newFile(page);
  await draw(page, 'f', [60, 60], [560, 260]);
  await canvas(page).focus();
  await page.keyboard.press('t');
  await click(page, [100, 120]);
  await page.keyboard.type('HHHHHHHHHH');
  await page.keyboard.press('Escape');
  await expect(layer(page, 'HHHHHHHHHH')).toHaveAttribute('aria-selected', 'true');
  await set(page, 'Font size', '40');
  await menu(page, 'View', 'Timeline');
  const timeline = page.getByRole('region', { name: 'Timeline' });
  await timeline.getByRole('button', { name: 'Presets' }).click();
  await timeline.getByRole('button', { name: 'Apply preset' }).click();
  await select(timeline, 'Split text by').selectOption('LETTER');
  await set(timeline, 'Delay between parts', '200');
  const slider = timeline.getByRole('slider', { name: 'Playhead' });
  const total = Number(await slider.getAttribute('max'));
  expect(total).toBeGreaterThanOrEqual(1800);

  /** How dark the left and the right half of the frame are, as shares of their pixels. */
  const dark = (selector: string, box?: [number, number, number, number]) =>
    page.evaluate(
      ([selector, box]) => {
        const element = document.querySelector(selector as string) as HTMLCanvasElement;
        const [x, y, w, h] = (box as [number, number, number, number] | undefined) ?? [0, 0, element.width, element.height];
        const { data } = element.getContext('2d')!.getImageData(x, y, w, h);
        const halves = [0, 0];
        for (let i = 0; i < data.length; i += 4) if (data[i + 3]! > 0 && data[i]! < 110 && data[i + 1]! < 110 && data[i + 2]! < 110) halves[(i / 4) % w < w / 2 ? 0 : 1]!++;
        return halves as [number, number];
      },
      [selector, box] as const,
    );
  // The text's own box on the canvas, while the playhead is held in the middle: letters on the left are there, those on the right are not.
  await click(page, [540, 240]);
  const still = await dark('canvas', [100, 80, 290, 90]);
  expect(still[0]).toBeGreaterThan(200);
  expect(still[1]).toBeGreaterThan(200);
  const bar = (await slider.boundingBox())!;
  await page.mouse.move(bar.x + bar.width * 0.2, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.width * 0.5, bar.y + bar.height / 2, { steps: 4 });
  await expect.poll(async () => (await dark('canvas', [100, 80, 290, 90]))[1]).toBeLessThan(still[1] * 0.35);
  expect((await dark('canvas', [100, 80, 290, 90]))[0]).toBeGreaterThan(still[0] * 0.75);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/editor.png` });
  await page.mouse.up();

  // The prototype: the frame starts to play, and letters come one after another.
  await canvas(page).focus();
  await page.getByRole('button', { name: 'Present prototype', exact: true }).click();
  await page.getByRole('button', { name: 'Restart', exact: true }).click();
  const seen: number[] = [];
  const until = Date.now() + 3500;
  while (Date.now() < until) {
    seen.push(
      await page.evaluate(() => {
        const all = [...document.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0]!;
        const { data } = all.getContext('2d')!.getImageData(0, 0, all.width, all.height);
        const columns = new Set<number>();
        for (let i = 0; i < data.length; i += 4) if (data[i + 3]! > 200 && data[i]! < 60 && data[i + 1]! < 60 && data[i + 2]! < 60) columns.add((i / 4) % all.width);
        return columns.size;
      }),
    );
    await page.waitForTimeout(120);
  }
  // More and more of the text, in many steps rather than at once.
  const full = Math.max(...seen);
  expect(seen.at(-1)).toBe(full);
  expect(seen.every((columns, index) => index === 0 || columns >= (seen[index - 1] as number) - 2)).toBe(true);
  expect(new Set(seen).size, seen.join(' ')).toBeGreaterThan(6);
  expect(seen[0] as number, seen.join(' ')).toBeLessThan(full * 0.6);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/prototype.png` });
  expect(errors).toEqual([]);
});
