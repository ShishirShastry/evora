import type { Font } from 'fontkit';
import { figIconTexts, type Document, type FigIconFont } from '../core';
import { ensureFontEngine } from '../engine/text/fontData';

/**
 * The shapes of the icons a document shows, from the fonts embedded in it: for each face used, those of the nearest
 * one there is, as text is drawn. A name the font draws as anything but one shape is no icon.
 */
export async function iconFontsOf(doc: Document, loadFont: (hash: string) => Promise<Uint8Array | null>): Promise<FigIconFont[]> {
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
