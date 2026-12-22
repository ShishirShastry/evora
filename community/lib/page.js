/** Runs in the page: builds a design, draws its frames and composes its cover, with the app's own core and exporter. */
import * as core from '/src/core/index.ts';
import { exportOne } from '/src/engine/export/export.ts';
import { ImageCache } from '/src/engine/images/imageCache.ts';
import { getBrowserMeasurer } from '/src/engine/text/measure.ts';
import { bundledFonts } from '/src/engine/text/fonts.ts';
import { Kit, compactFile, inspect } from './kit.js';
import { DESIGNS } from '../designs/index.js';

const DATE = '2026-12-22T09:00:00.000Z';
let ready = null;
const fonts = () => (ready ??= Promise.all(bundledFonts().map((f) => document.fonts.load(f.font, f.text + '–—’“”·→€£°'))).then(() => core.clearTextLayoutCache()));

const base64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s); };
const makeCanvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const encode = (canvas, type = 'image/png', quality) => new Promise((done) => canvas.toBlob((blob) => blob.arrayBuffer().then((b) => done(new Uint8Array(b))), type, quality));

async function draw(doc, nodeId, width) {
  const loadAsset = async () => null;
  const { file } = await exportOne(doc, { nodeId, fileName: 'x.png', setting: core.newExportSetting({ format: 'PNG', constraint: { type: 'WIDTH', value: Math.round(width) }, background: true }) },
    { measurer: getBrowserMeasurer(), images: new ImageCache(loadAsset), loadAsset, createCanvas: makeCanvas, encode });
  return file.bytes;
}

export const list = () => DESIGNS.map((d) => d.meta.slug);

export async function build(slug) {
  await fonts();
  const design = DESIGNS.find((d) => d.meta.slug === slug);
  const kit = new Kit(slug, design.meta.title, design.meta.file ?? 'DESIGN');
  design.build(kit);
  const doc = kit.finish();
  const { file, ...meta } = design.meta;
  return {
    text: compactFile(doc, DATE),
    problems: inspect(doc),
    nodes: Object.keys(doc.nodes).length,
    resource: { slug, kind: meta.kind, title: meta.title, description: meta.description, tags: meta.tags, license: 'MIT', createdAt: '2026-12-22', updatedAt: '2026-12-22' },
  };
}

/** Every page of a file, or one frame, as a PNG. Reads the file as the app would. */
export async function picture(text, name, width) {
  await fonts();
  const { file } = core.parseFileText(text);
  const doc = file.document;
  const node = Object.values(doc.nodes).find((n) => n.name === name && (n.type === 'PAGE' || doc.nodes[n.parentId]?.type === 'PAGE')) ?? Object.values(doc.nodes).find((n) => n.name === name);
  if (!node) throw new Error(`No "${name}"`);
  return base64(await draw(doc, node.id, width));
}
export const pagesOf = (text) => core.getPages(core.parseFileText(text).file.document).map((p) => p.name);

/** A cover of 640 x 400: a coloured ground, the title, and frames of the real file. */
export async function cover(slug, text) {
  await fonts();
  const { cover: plan } = DESIGNS.find((d) => d.meta.slug === slug);
  const doc = core.parseFileText(text).file.document;
  const S = 2;
  const canvas = makeCanvas(1280 * S, 800 * S);
  const c = canvas.getContext('2d');
  c.scale(S, S);
  const fill = (value, x, y, w, h) => {
    if (typeof value === 'string') return value;
    const g = c.createLinearGradient(x, y, value.across ? x + w : x, value.across === 'only' ? y : y + h);
    value.stops.forEach(([p, color]) => g.addColorStop(p, color));
    return g;
  };
  c.fillStyle = fill(plan.bg, 0, 0, 1280, 800);
  c.fillRect(0, 0, 1280, 800);
  for (const item of plan.items) {
    c.save();
    if (item.rect) {
      const [x, y, w, h] = item.rect;
      c.translate(x + w / 2, y + h / 2); c.rotate(((item.rot ?? 0) * Math.PI) / 180);
      c.beginPath(); c.roundRect(-w / 2, -h / 2, w, h, item.r ?? 0);
      c.fillStyle = fill(item.color, -w / 2, -h / 2, w, h); c.globalAlpha = item.opacity ?? 1; c.fill();
    } else if (item.text) {
      c.fillStyle = item.color; c.font = `${item.weight ?? 700} ${item.size}px Inter`; c.letterSpacing = `${item.spacing ?? 0}px`; c.textAlign = item.align ?? 'left';
      item.text.split('\n').forEach((line, i) => c.fillText(line, item.x, item.y + i * (item.line ?? item.size * 1.05)));
    } else {
      const node = Object.values(doc.nodes).find((n) => (item.page ? n.type === 'PAGE' && n.name === item.page : n.name === item.frame && doc.nodes[n.parentId]?.type === 'PAGE'));
      if (!node) throw new Error(`The cover shows "${item.frame}", which is not there`);
      const w = item.w;
      const bitmap = await createImageBitmap(new Blob([await draw(doc, node.id, Math.min(4096, w * S))]));
      const full = (bitmap.height / bitmap.width) * w;
      const h = item.h ?? full;
      c.translate(item.x + w / 2, item.y + h / 2); c.rotate(((item.rot ?? 0) * Math.PI) / 180);
      c.beginPath(); c.roundRect(-w / 2, -h / 2, w, h, item.r ?? 0);
      if (item.shadow !== false && !item.page) { c.save(); c.shadowColor = item.shadow ?? 'rgba(10,12,30,.28)'; c.shadowBlur = 50 * S; c.shadowOffsetY = 22 * S; c.fillStyle = '#888'; c.fill(); c.restore(); }
      c.clip(); c.imageSmoothingQuality = 'high'; c.drawImage(bitmap, -w / 2, -h / 2 - (item.top ?? 0), w, full);
    }
    c.restore();
  }
  // Down to size in halves, which keeps small text clean.
  const half = makeCanvas(1280, 800); const hc = half.getContext('2d'); hc.imageSmoothingQuality = 'high'; hc.drawImage(canvas, 0, 0, 1280, 800);
  const small = makeCanvas(640, 400); const sc = small.getContext('2d'); sc.imageSmoothingQuality = 'high'; sc.drawImage(half, 0, 0, 640, 400);
  return base64(await encode(small));
}
