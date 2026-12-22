import type { Document, FrameNode, NodeId, TextNode } from '../document/schema';
import type { TextMeasurer, TextStyle } from '../text/layout';
import { list, num, obj, str } from './figFields';
import { figFontName } from './figText';
import type { KiwiObject, KiwiValue } from './kiwi';

/**
 * The icons of icon fonts (Font Awesome, Material Icons…) in a `.fig` file.
 *
 * Such a font draws a whole name ("chevron-down") as one shape. Without the
 * font, the name itself is seen. Figma keeps the shapes it drew for every
 * text beside it (`derivedTextData`), so the shapes of these icons are taken
 * from there, by the font and the name. Of them a small font is made
 * (src/persistence/fig.ts), which is embedded in the document and used where
 * the real one is not installed. An icon shows for as long as its text is a
 * name the file has a shape for, wherever it is used.
 *
 * Saving writes the shapes back beside the texts, as Figma keeps them, so
 * that the icons still show where the font is not installed.
 */

/** One path command of a shape, in thousandths of the font's size, y up. */
export interface FigIconCommand {
  command: 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'bezierCurveTo' | 'closePath';
  args: number[];
}

export interface FigIcon {
  /** What the text says: the icon's name, or its one character. */
  text: string;
  /** In thousandths of the font's size. */
  advance: number;
  commands: FigIconCommand[];
}

/** What a file has of one face of an icon font. Lengths are in thousandths of the font's size. */
export interface FigIconFont {
  family: string;
  weight: number;
  italic: boolean;
  /** Above the baseline, positive. */
  ascent: number;
  /** Below the baseline, negative. */
  descent: number;
  icons: FigIcon[];
}

type Face = Pick<TextNode, 'fontFamily' | 'fontWeight' | 'italic'>;

const ICON_FAMILY = /awesome|icon|symbols|glyph/i;
/** A name an icon font may draw as one shape, or one of the characters set aside for such fonts. */
const ICON_TEXT = /^(?:[a-z0-9][\w-]{1,63}|\p{Co})$/iu;
/** A font is made of no more than this many characters of names, which its table of names has room for. */
const MAX_NAMES = 24000;

export const isIconFamily = (family: string): boolean => ICON_FAMILY.test(family);

/** Reads the outline Figma keeps for a glyph; null when it is not one. */
export function figGlyphCommands(bytes: Uint8Array): FigIconCommand[] | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kinds = ['closePath', 'moveTo', 'lineTo', 'quadraticCurveTo', 'bezierCurveTo'] as const;
  const out: FigIconCommand[] = [];
  let at = 0;
  while (at < bytes.length) {
    const kind = bytes[at++] as number;
    const command = kinds[kind];
    const count = [0, 2, 2, 4, 6][kind];
    if (command === undefined || count === undefined || at + count * 4 > bytes.length) return null;
    const args: number[] = [];
    for (let i = 0; i < count; i++, at += 4) {
      const value = view.getFloat32(at, true) * 1000;
      if (!Number.isFinite(value) || Math.abs(value) > 30000) return null;
      args.push(value);
    }
    // (Each outline begins with a command to close the one before it.)
    if (command !== 'closePath' || out.length > 0) out.push({ command, args });
  }
  return out.some((entry) => entry.command === 'moveTo') ? out : null;
}

const faceKey = (face: Face): string => `${face.fontFamily}|${face.fontWeight}|${face.italic}`;

/** Gathers the icons of a file, and measures texts by them. */
export class FigIcons {
  private readonly faces = new Map<string, { face: Face; ascent: number; descent: number; icons: Map<string, FigIcon> }>();

  constructor(private readonly blobs: readonly Uint8Array[]) {}

  /** Takes the shape Figma drew for a text, where it drew the whole text as one. */
  add(face: Face, text: string, derived: KiwiValue | undefined): void {
    if (!isIconFamily(face.fontFamily) || !ICON_TEXT.test(text)) return;
    const { glyphs, baselines, fontMetaData } = obj(derived);
    if (list(glyphs).length !== 1) return;
    // (Where a character is not in the font, Figma draws it in another.)
    if (list(fontMetaData).length > 0 && !isIconFamily(str(obj(obj(list(fontMetaData)[0]).key).family))) return;
    const glyph = obj(list(glyphs)[0]);
    const size = num(glyph.fontSize);
    const key = faceKey(face);
    if (this.faces.get(key)?.icons.has(text)) return;
    const bytes = this.blobs[num(glyph.commandsBlob, -1)];
    const commands = bytes ? figGlyphCommands(bytes) : null;
    if (!commands || size <= 0) return;
    let entry = this.faces.get(key);
    if (!entry) {
      // The font's own line: Figma has it in the middle of the line the text is given.
      const line = obj(list(baselines)[0]);
      const own = num(obj(list(fontMetaData)[0]).fontLineHeight, 1);
      const height = own > 0.5 && own < 3 ? own : 1;
      const above = (num(obj(line.position).y) - num(line.lineY) - (num(line.lineHeight) - height * size) / 2) / size;
      const ascent = above > 0.3 && above < 2 ? above : height * 0.85;
      this.faces.set(key, (entry = { face, ascent: ascent * 1000, descent: (ascent - height) * 1000, icons: new Map() }));
    }
    entry.icons.set(text, { text, advance: Math.max(0, num(glyph.advance, 1)) * 1000, commands });
  }

  has(face: Face, text: string): boolean {
    return this.faces.get(faceKey(face))?.icons.has(text) === true;
  }

  /** Measures as `base` does, and the icons as they are drawn. A name whose shape is not known yet is as wide as most icons. */
  measurer(base: TextMeasurer): TextMeasurer {
    const faceOf = (style: TextStyle) => (isIconFamily(style.fontFamily) ? this.faces.get(faceKey(style)) : undefined);
    return {
      ...base,
      width: (text, style) => {
        if (!isIconFamily(style.fontFamily) || !ICON_TEXT.test(text)) return base.width(text, style);
        const icon = faceOf(style)?.icons.get(text);
        return ((icon ? icon.advance : 1000) / 1000) * style.fontSize;
      },
      metrics: (style) => {
        const face = faceOf(style);
        return face ? { ascent: (face.ascent / 1000) * style.fontSize, descent: (-face.descent / 1000) * style.fontSize } : base.metrics(style);
      },
    };
  }

  fonts(): FigIconFont[] {
    return [...this.faces.values()].map(({ face, ascent, descent, icons }) => {
      let room = MAX_NAMES;
      const kept = [...icons.values()].filter((icon) => (room -= icon.text.length + 4) >= 0);
      return { family: face.fontFamily, weight: face.fontWeight, italic: face.italic, ascent, descent, icons: kept };
    });
  }
}

/** What to pass over when a file is read again only for the shapes drawn for its texts. */
export const FIG_ICON_SKIP: ReadonlySet<string> = new Set([
  'blobs', 'textData', 'vectorData', 'fillPaints', 'strokePaints', 'backgroundPaints', 'effects', 'fillGeometry', 'strokeGeometry', 'symbolData', 'transform', 'pluginData', 'prototypeInteractions',
  'componentPropAssignments', 'variableConsumptionMap', 'parameterConsumptionMap', 'derivedImmutableFrameData', 'editInfo', 'localUndoStack', 'localRedoStack', 'thumbHash', 'thumbHashBase64', 'logicalIndexToCharacterOffsetMap', 'derivedLines', 'fontDigest', 'exportSettings', 'layoutGrids', 'guides',
]);

/** Every text of a file as Figma drew it, by the layers' GUIDs from an instance to the text in it. */
export function* figDrawnTexts(changes: readonly KiwiObject[]): Generator<{ change: KiwiObject; path: readonly KiwiValue[]; derived: KiwiObject }> {
  for (const change of changes) {
    if (change.derivedTextData) yield { change, path: [], derived: obj(change.derivedTextData) };
    for (const item of list(change.derivedSymbolData)) {
      const entry = obj(item);
      if (entry.derivedTextData && list(obj(entry.derivedTextData).glyphs).length === 1) yield { change, path: list(obj(entry.guidPath).guids), derived: obj(entry.derivedTextData) };
    }
  }
}

const isIconText = (node: TextNode): boolean => isIconFamily(node.fontFamily) && ICON_TEXT.test(node.characters) && node.styleRanges.length === 0 && node.textCase === 'ORIGINAL';

/** The icons a document shows, each once: what a font is asked for to write them with their shapes. */
export function figIconTexts(doc: Document): { family: string; weight: number; italic: boolean; text: string }[] {
  const found = new Map<string, { family: string; weight: number; italic: boolean; text: string }>();
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (node?.type !== 'TEXT' || !isIconText(node)) continue;
    const key = `${faceKey(node)}|${node.characters}`;
    if (!found.has(key)) found.set(key, { family: node.fontFamily, weight: node.fontWeight, italic: node.italic, text: node.characters });
  }
  return [...found.values()];
}

/** The bytes Figma keeps for the outline of a glyph (see `figGlyphCommands`). */
export function figGlyphBytes(commands: readonly FigIconCommand[]): Uint8Array {
  const kinds: Record<FigIconCommand['command'], number> = { closePath: 0, moveTo: 1, lineTo: 2, quadraticCurveTo: 3, bezierCurveTo: 4 };
  const bytes = new Uint8Array(1 + commands.reduce((sum, { args }) => sum + 1 + args.length * 4, 0));
  const view = new DataView(bytes.buffer);
  let at = 1;
  for (const { command, args } of commands) {
    bytes[at++] = kinds[command];
    for (const value of args) {
      view.setFloat32(at, value / 1000, true);
      at += 4;
    }
  }
  return bytes;
}

/** Writes icons as Figma keeps them: the shape drawn for each text, beside the text or, in an instance, beside the instance. */
export class FigIconsOut {
  private readonly faces = new Map<string, { font: FigIconFont; icons: Map<string, FigIcon & { blob?: number }> }>();
  private inside: Map<NodeId, TextNode[]> | null = null;

  constructor(
    private readonly doc: Document,
    fonts: readonly FigIconFont[],
    private readonly guid: (id: NodeId) => KiwiObject,
    private readonly blobs: KiwiObject[],
  ) {
    for (const font of fonts) this.faces.set(faceKey({ fontFamily: font.family, fontWeight: font.weight, italic: font.italic }), { font, icons: new Map(font.icons.map((icon) => [icon.text, { ...icon }])) });
  }

  /** The fields of a text that say how it is drawn; none for a text that is no icon, or one without a known shape. */
  drawn(node: TextNode): KiwiObject {
    const face = isIconText(node) ? this.faces.get(faceKey(node)) : undefined;
    const icon = face?.icons.get(node.characters);
    if (!face || !icon) return {};
    if (icon.blob === undefined) icon.blob = this.blobs.push({ bytes: figGlyphBytes(icon.commands) }) - 1;
    const size = node.fontSize;
    const { ascent, descent } = face.font;
    const own = ((ascent - descent) / 1000) * size;
    const lineHeight = node.lineHeight ?? own;
    const width = (icon.advance / 1000) * size;
    const lineY = (node.height - lineHeight) * (node.verticalAlign === 'MIDDLE' ? 0.5 : node.verticalAlign === 'BOTTOM' ? 1 : 0);
    const position = { x: (node.width - width) * (node.textAlign === 'CENTER' ? 0.5 : node.textAlign === 'RIGHT' ? 1 : 0), y: lineY + (lineHeight - own) / 2 + (ascent / 1000) * size };
    return {
      derivedTextData: {
        layoutSize: { x: node.width, y: node.height },
        baselines: [{ position, width, lineY, lineHeight, lineAscent: position.y - lineY, firstCharacter: 0, endCharacter: node.characters.length }],
        glyphs: [{ commandsBlob: icon.blob, position, fontSize: size, firstCharacter: 0, advance: icon.advance / 1000, rotation: 0 }],
        fontMetaData: [{ key: figFontName(node.fontFamily, node.fontWeight, node.italic), fontLineHeight: (ascent - descent) / 1000, fontStyle: node.italic ? 'ITALIC' : 'NORMAL', fontWeight: node.fontWeight }],
        truncationStartIndex: -1,
        truncatedHeight: -1,
        derivedLines: [{ directionality: 'LTR' }],
      },
    };
  }

  /** The fields of an instance that say how the icons in it are drawn, those in instances inside it too. */
  drawnInside(instance: FrameNode): KiwiObject {
    if (this.faces.size === 0) return {};
    const { nodes } = this.doc;
    if (!this.inside) {
      this.inside = new Map();
      for (const id in nodes) {
        const text = nodes[id];
        if (text?.type !== 'TEXT' || text.sourceId === null || !isIconText(text)) continue;
        let around = nodes[text.parentId];
        while (around && around.type !== 'PAGE' && !(around.type === 'FRAME' && around.kind === 'INSTANCE' && around.sourceId === null)) around = nodes[around.parentId];
        if (!around || around.type === 'PAGE') continue;
        const texts = this.inside.get(around.id);
        if (texts) texts.push(text);
        else this.inside.set(around.id, [text]);
      }
    }
    const entries: KiwiObject[] = [];
    for (const text of this.inside.get(instance.id) ?? []) {
      const drawn = this.drawn(text);
      if (!drawn.derivedTextData) continue;
      // The way to the text: the instances it is in, from the outermost, and the text, each as its component has it.
      const path = [text.sourceId as NodeId];
      for (let around = nodes[text.parentId]; around && around.type !== 'PAGE' && around.id !== instance.id; around = nodes[around.parentId]) if (around.type === 'FRAME' && around.kind === 'INSTANCE' && around.sourceId !== null) path.unshift(around.sourceId);
      entries.push({ guidPath: { guids: path.map((id) => this.guid(id)) }, size: { x: text.width, y: text.height }, ...drawn });
    }
    return entries.length > 0 ? { derivedSymbolData: entries, derivedSymbolDataLayoutVersion: 1 } : {};
  }
}
