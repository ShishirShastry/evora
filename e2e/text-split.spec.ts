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
    { spec, times, video },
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


test('diag', async ({ page, context }) => {
  await page.goto('/');
  const made = await shots(page, frame(null, [{ property: 'y', from: 20, to: 0 }]), [1000]);
  const variants: Record<string, string> = { plain: made.svg };
  for (const mode of ['optimizeSpeed', 'optimizeLegibility', 'geometricPrecision']) variants[mode] = made.svg.replace('<svg ', `<svg text-rendering="${mode}" `);
  const small = async (url: string) => page.evaluate(async (url) => { const i = new Image(); i.src = url; await i.decode(); const c = document.createElement('canvas'); c.width = c.height = 600; const x = c.getContext('2d')!; x.fillStyle = '#fff'; x.fillRect(0, 0, 600, 600); x.drawImage(i, 0, 0); return c.toDataURL('image/webp', 0.6); }, url);
  const canvasPic = made.at[0] as string;
  console.log('PIC canvas', await small(canvasPic));
  const rows: Record<string, [number, number]> = { latin: [10, 70], accents: [70, 130], arabic: [130, 190], hindi: [190, 250], lines: [250, 340], gradient: [340, 400], turned: [400, 440], mirrored: [440, 500], styled: [500, 590] };
  for (const [name, svg] of Object.entries(variants)) {
    const viewer = await context.newPage();
    await viewer.setContent(`<body style="margin:0;background:#fff">${svg}</body>`);
    const shot = await at(viewer, 1000);
    const per = await page.evaluate(async ({ a, b, rows }) => {
      const px = async (url: string) => { const i = new Image(); i.src = url; await i.decode(); const c = document.createElement('canvas'); c.width = c.height = 600; const x = c.getContext('2d')!; x.drawImage(i, 0, 0); return x.getImageData(0, 0, 600, 600).data; };
      const [p, q] = [await px(a), await px(b)];
      const ink = (d: Uint8ClampedArray, y0: number, y1: number) => { let l = 600, r = 0; for (let y = y0; y < y1; y++) for (let x = 0; x < 600; x++) if (d[(y * 600 + x) * 4]! < 128) { l = Math.min(l, x); r = Math.max(r, x); } return [l, r]; };
      return Object.entries(rows).map(([n, [y0, y1]]) => { let off = 0; for (let i = y0 * 600 * 4; i < y1 * 600 * 4; i += 4) if ([0, 1, 2].some((k) => Math.abs(p[i + k]! - q[i + k]!) > 48)) off++; return `${n} ${off} ${ink(p, y0, y1)} ${ink(q, y0, y1)}`; }).join(' | ');
    }, { a: canvasPic, b: shot, rows });
    console.log('VAR', name, (await difference(page, canvasPic, shot, 1)).toFixed(4), per);
    if (name === 'plain') console.log('PIC svg', await small(shot));
    if (name === 'plain') console.log('WIDTHS', JSON.stringify(await viewer.evaluate(() => [...document.querySelectorAll('tspan')].map((t) => { const s = getComputedStyle(t); const c = document.createElement('canvas').getContext('2d')!; c.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; return [t.textContent!.slice(0, 12), t.getComputedTextLength(), c.measureText(t.textContent!).width]; }))));
    await viewer.close();
  }
});
