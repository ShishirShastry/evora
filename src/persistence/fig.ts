import type { Font } from 'fontkit';
import { approximateMeasurer, createId, figIconTexts, isVideoMimeType, readFig, referencedAssetHashes, sha256Hex, slidesNotWritten, toFile, writeFig, type Document, type FigEnvironment, type FigIconFont, type TextMeasurer } from '../core';
import { buildTrueType, type OutlineCommand, type SubsetGlyph } from '../core/text/sfnt';
import { ensureFontEngine } from '../engine/text/fontData';
import { deflateRaw, inflateRaw } from './compression';
import { hideLayoutGridsAtFirst } from './session';
import type { DocumentStorage } from './storage';
import { deviceThumbnails } from './thumbnails';

/**
 * Figma `.fig` files to and from the files kept on this device: what the
 * core reads becomes a new local file with its images stored, and a local
 * file is written with the bytes of the images it uses.
 */

function environment(measurer?: TextMeasurer, prepareText?: FigEnvironment['prepareText']): FigEnvironment {
  return { inflateRaw, deflateRaw, sha256Hex, measurer: measurer ?? approximateMeasurer, prepareText };
}

/** Whether bytes look like a `.fig` file: an archive, or a bare canvas. */
export function looksLikeFig(name: string, bytes: Uint8Array): boolean {
  if (/\.fig$/i.test(name)) return true;
  const head = String.fromCharCode(...bytes.subarray(0, 8));
  return head === 'fig-kiwi' || head === 'fig-jam.';
}

/** A font with the icons a `.fig` file has of an icon font: each is drawn where a text says its name. */
export function iconFontFile(font: FigIconFont): Uint8Array {
  const unitsPerEm = 1000;
  // What is not the name of an icon shows as empty boxes, as characters without a shape do.
  const box = (inset: number, turn: boolean): OutlineCommand[] => {
    const corners: [number, number][] = [[60 + inset, inset], [60 + inset, 700 - inset], [540 - inset, 700 - inset], [540 - inset, inset]];
    if (turn) corners.reverse();
    return [...corners.map((args, i): OutlineCommand => ({ command: i === 0 ? 'moveTo' : 'lineTo', args })), { command: 'closePath', args: [] }];
  };
  const missing = { commands: [...box(0, false), ...box(50, true)], advanceWidth: 600 };
  const glyphs: SubsetGlyph[] = [missing];
  const cmap = new Map<number, number>();
  const add = (glyph: SubsetGlyph): number => glyphs.push(glyph) - 1;
  const ligatures: { from: number[]; to: number }[] = [];
  for (const icon of font.icons) if ([...icon.text].length === 1) cmap.set(icon.text.codePointAt(0) as number, add({ commands: icon.commands, advanceWidth: icon.advance }));
  for (const icon of font.icons) {
    const codes = [...icon.text].map((char) => char.codePointAt(0) as number);
    if (codes.length < 2) continue;
    const from = codes.map((code) => {
      if (!cmap.has(code)) cmap.set(code, add(missing));
      return cmap.get(code) as number;
    });
    ligatures.push({ from, to: add({ commands: icon.commands, advanceWidth: icon.advance }) });
  }
  return buildTrueType({ familyName: font.family, unitsPerEm, ascent: font.ascent, descent: font.descent, weight: font.weight, italic: font.italic, glyphs, cmap, ligatures });
}

/** Reads a `.fig` file into a new local file. Returns its ID and what was not converted. Throws a `FigError` when it cannot be read. */
export async function importFigBytes(storage: DocumentStorage, bytes: Uint8Array, fileName: string, measurer?: TextMeasurer, prepareText?: FigEnvironment['prepareText']): Promise<{ id: string; notConverted: string[]; hasGrids: boolean }> {
  const name = fileName.replace(/\.(fig|jam)$/i, '') || 'Figma file';
  const read = await readFig(bytes, name, environment(measurer, prepareText));
  for (const hash in read.images) {
    const image = read.images[hash] as { mimeType: string; bytes: Uint8Array };
    const copy = new Uint8Array(image.bytes.byteLength);
    copy.set(image.bytes);
    await storage.saveAsset(hash, { mimeType: image.mimeType, bytes: copy.buffer });
  }
  const assets = { ...read.doc.assets };
  for (const font of read.iconFonts) {
    const file = iconFontFile(font);
    const hash = await sha256Hex(file);
    await storage.saveAsset(hash, { mimeType: 'font/ttf', bytes: file.slice().buffer });
    assets[hash] = { mimeType: 'font/ttf', width: 1, height: 1, name: `${font.family}-${font.weight}${font.italic ? '-italic' : ''}.ttf`, font: { family: font.family, weight: font.weight, italic: font.italic, source: 'figma' } };
  }
  const now = new Date().toISOString();
  const doc: Document = { ...read.doc, assets, id: createId() };
  await storage.save(toFile(doc, { createdAt: now, updatedAt: now }));
  // Figma opens a file with its layout guides hidden.
  const hasGrids = Object.values(doc.nodes).some((node) => node.type === 'FRAME' && node.layoutGrids.length > 0);
  if (hasGrids) hideLayoutGridsAtFirst(doc.id);
  return { id: doc.id, notConverted: read.notConverted, hasGrids };
}

/** The picture of a file that the file browser shows, or nothing where there is none to use. */
async function pictureOf(id: string): Promise<Uint8Array | undefined> {
  try {
    const [start, data] = ((await deviceThumbnails().get(id))?.url ?? '').split(',');
    return start === 'data:image/png;base64' && data ? Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0)) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The shapes of the icons a document shows, from the fonts embedded in it: for each face used, those of the nearest
 * one there is, as text is drawn. A name the font draws as anything but one shape is no icon.
 */
async function iconFontsOf(doc: Document, loadFont: (hash: string) => Promise<Uint8Array | null>): Promise<FigIconFont[]> {
  const wanted = figIconTexts(doc);
  const embedded = Object.entries(doc.assets).flatMap(([hash, { font }]) => (font ? [{ hash, font }] : []));
  if (!wanted.some(({ family }) => embedded.some(({ font }) => font.family === family))) return [];
  const engine = await ensureFontEngine();
  if (!engine) return [];
  const opened = new Map<string, Font | null>();
  const open = async (hash: string): Promise<Font | null> => {
    let font = opened.get(hash);
    if (font === undefined) {
      const bytes = await loadFont(hash);
      try {
        font = bytes ? (engine.create(bytes as unknown as Parameters<typeof engine.create>[0]) as Font) : null;
      } catch {
        font = null;
      }
      opened.set(hash, font);
    }
    return font;
  };
  const faces = new Map<string, FigIconFont>();
  for (const { family, weight, italic, text } of wanted) {
    const away = ({ font }: (typeof embedded)[number]): number => (font.italic === italic ? 0 : 10000) + Math.max(0, font.weight - weight, weight - (font.weightMax ?? font.weight));
    const nearest = embedded.filter(({ font }) => font.family === family).sort((a, b) => away(a) - away(b))[0];
    const font = nearest && (await open(nearest.hash));
    if (!font) continue;
    const run = font.layout(text);
    const glyph = run.glyphs[0];
    if (run.glyphs.length !== 1 || !glyph || glyph.id === 0) continue;
    const scale = 1000 / font.unitsPerEm;
    const commands = glyph.path.commands.map(({ command, args }) => ({ command, args: args.map((value) => value * scale) })) as FigIconFont['icons'][number]['commands'];
    if (commands.length === 0) continue;
    const key = `${family}|${weight}|${italic}`;
    let face = faces.get(key);
    if (!face) faces.set(key, (face = { family, weight, italic, ascent: font.ascent * scale, descent: font.descent * scale, icons: [] }));
    face.icons.push({ text, advance: run.advanceWidth * scale, commands });
  }
  return [...faces.values()];
}

/** Writes a local document as a `.fig` file, with the images on this device and the shapes of its icons. */
export async function exportFigBytes(storage: DocumentStorage, doc: Document): Promise<{ bytes: Uint8Array; notWritten: string[] }> {
  const images: Record<string, { bytes: Uint8Array }> = {};
  for (const hash of referencedAssetHashes(doc)) {
    const asset = await storage.loadAsset(hash);
    // A video fill goes as its poster frame: the video itself is not written.
    if (asset && !isVideoMimeType(asset.mimeType)) images[hash] = { bytes: new Uint8Array(asset.bytes) };
  }
  const iconFonts = await iconFontsOf(doc, async (hash) => images[hash]?.bytes ?? null);
  const out = await writeFig(doc, images, environment(), await pictureOf(doc.id), iconFonts);
  return { ...out, notWritten: [...out.notWritten, ...slidesNotWritten(doc)] };
}
