/**
 * Text on a path. A text layer with `textPath` is laid out as usual (lines,
 * runs, styles) and each glyph is then carried onto the path of another
 * layer, a vector, which stays an ordinary vector and can be edited at any
 * time: the text follows it. (Figma's text on a path makes the path part of
 * the text; here it is a layer of its own, so it can be reshaped, restyled,
 * hidden or reused.)
 *
 * The mapping is a function from a place in the flat layout (a glyph's left
 * edge, its advance, its line's baseline) to a point and an angle on the path,
 * shared by the canvas, hit testing, SVG and PDF.
 */
import type { Document, NodeId, TextNode, TextPathSettings } from '../document/schema';
import type { Point } from '../math/geometry';
import { applyToPoint, invert, multiply, type Matrix } from '../math/matrix';
import { getWorldMatrix } from '../scene/tree';
import { flattenRuns } from '../vector/widthProfile';
import { displayNetworkOf } from '../vector/pathEffects';
import type { Direction } from './bidi';
import { JOINS_NEXT, lettersAlone } from './cursive';

export interface GlyphPlace {
  /** Where the glyph's baseline starts (its left edge), in the text layer's space. */
  x: number;
  y: number;
  /** Radians, the direction the glyph's baseline runs. */
  angle: number;
}

/** Places a glyph: its left edge `x` in the flat layout, its `advance`, and the baseline of its line. Null when it falls off an open path. */
export type GlyphPlacer = (x: number, advance: number, baseline: number) => GlyphPlace | null;

export interface PathLayout {
  /** The path as straight pieces, in the text layer's space, in the direction the text runs. */
  points: Point[];
  closed: boolean;
  length: number;
  /** Where the flat layout's x = 0 lands, as a distance along the path. */
  start: number;
  place: GlyphPlacer;
}

export function textPathOf(node: TextNode): TextPathSettings | null {
  return node.textPath && typeof node.textPath.pathId === 'string' ? node.textPath : null;
}

/** The polyline of a vector layer's first path, in the text layer's space. Null when the layer is not a vector with a path. */
export function pathPointsFor(doc: Document, textId: NodeId, pathId: NodeId): { points: Point[]; closed: boolean } | null {
  const path = doc.nodes[pathId];
  if (!path || path.type !== 'VECTOR' || !doc.nodes[textId]) return null;
  const run = flattenRuns(displayNetworkOf(path))[0];
  if (!run || run.points.length < 2) return null;
  const toText: Matrix = multiply(invert(getWorldMatrix(doc, textId)), getWorldMatrix(doc, pathId));
  const points = run.points.map((p) => applyToPoint(toText, p));
  if (run.closed) points.push(points[0] as Point);
  return { points, closed: run.closed };
}

/**
 * Lays a path out for text: `width` is the width of the widest line, which
 * alignment works from; `firstBaseline` the baseline of the first line, which
 * sits on the path (later lines sit further from it).
 */
export function pathLayout(points: readonly Point[], closed: boolean, settings: TextPathSettings, width: number, firstBaseline: number): PathLayout | null {
  const pts = settings.side === 'BELOW' ? [...points].reverse() : [...points];
  if (pts.length < 2) return null;
  const lengths = [0];
  for (let i = 1; i < pts.length; i++) lengths.push((lengths[i - 1] as number) + Math.hypot((pts[i] as Point).x - (pts[i - 1] as Point).x, (pts[i] as Point).y - (pts[i - 1] as Point).y));
  const length = lengths[lengths.length - 1] as number;
  if (!(length > 0)) return null;
  const offset = (settings.offset ?? 0) * length;
  const start = settings.align === 'CENTER' ? (length - width) / 2 + offset : settings.align === 'END' ? length - width - offset : offset;
  const shift = settings.baselineShift ?? 0;
  const at = (s: number): { p: Point; t: Point } => {
    let i = 1;
    // Binary search for the piece the distance falls on.
    let lo = 1;
    let hi = pts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((lengths[mid] as number) < s) lo = mid + 1;
      else hi = mid;
    }
    i = lo;
    const a = pts[i - 1] as Point;
    const b = pts[i] as Point;
    const span = (lengths[i] as number) - (lengths[i - 1] as number);
    const k = span > 0 ? (s - (lengths[i - 1] as number)) / span : 0;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { p: { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }, t: { x: (b.x - a.x) / len, y: (b.y - a.y) / len } };
  };
  const place: GlyphPlacer = (x, advance, baseline) => {
    let middle = start + x + advance / 2;
    if (closed) middle = ((middle % length) + length) % length;
    else if (middle < 0 || middle > length) return null;
    const { p, t } = at(middle);
    // Later lines sit below the first, away from the path on the glyphs' downward side.
    const down = baseline - firstBaseline - shift;
    const nx = -t.y;
    const ny = t.x;
    return { x: p.x - (t.x * advance) / 2 + nx * down, y: p.y - (t.y * advance) / 2 + ny * down, angle: Math.atan2(t.y, t.x) };
  };
  return { points: pts, closed, length, start, place };
}

/**
 * Each character of a string with its left edge, given a function that
 * measures a prefix. In a right-to-left run the first is furthest right, and
 * letters that join are written so that they still look joined.
 */
export function glyphEdges(text: string, startX: number, measure: (prefix: string) => number, direction: Direction = 'ltr'): { char: string; x: number; advance: number }[] {
  const out: { char: string; x: number; advance: number }[] = [];
  if (direction === 'rtl') {
    let prefix = '';
    let edge = startX + measure(text);
    const end = edge;
    for (const { letter, shown, joined } of lettersAlone(text)) {
      prefix += letter;
      // Measured in the form the last letter has here, which can be wider or narrower than the one it ends a word in.
      const x = end - measure(joined ? prefix + JOINS_NEXT : prefix);
      out.push({ char: shown, x, advance: Math.max(0, edge - x) });
      edge = x;
    }
    return out;
  }
  let before = '';
  let left = startX;
  for (const char of text) {
    const right = startX + measure(before + char);
    out.push({ char, x: left, advance: Math.max(0, right - left) });
    before += char;
    left = right;
  }
  return out;
}

/** The text's path laid out for a layout of the text: the widest line sets the alignment, the first baseline sits on the path. */
export function textPathLayout(doc: Document, node: TextNode, lines: readonly { width: number; baseline: number }[]): PathLayout | null {
  const settings = textPathOf(node);
  if (!settings) return null;
  const found = pathPointsFor(doc, node.id, settings.pathId);
  if (!found) return null;
  const width = lines.reduce((most, line) => Math.max(most, line.width), 0);
  return pathLayout(found.points, found.closed, settings, width, lines[0]?.baseline ?? 0);
}

/** Distance from a point to a polyline. */
function distanceToPolyline(points: readonly Point[], p: Point): number {
  let best = Infinity;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Point;
    const b = points[i] as Point;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const k = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + dx * k), p.y - (a.y + dy * k)));
  }
  return best;
}

/**
 * Hit testing of text on a path, with a point in the text layer's space: the
 * band along the path that the glyphs occupy. Null when the text is not on a
 * path (or its path is gone), so the caller tests the box as usual.
 */
export function hitsTextOnPath(doc: Document, node: TextNode, p: Point, tolerance: number): boolean | null {
  const settings = textPathOf(node);
  if (!settings) return null;
  const found = pathPointsFor(doc, node.id, settings.pathId);
  if (!found) return null;
  const lines = Math.max(1, node.characters.split('\n').length);
  return distanceToPolyline(found.points, p) <= node.fontSize * 1.2 * lines + Math.abs(settings.baselineShift ?? 0) + tolerance;
}

/** The page-space box the text on a path can paint in, or null when it is not on a path. */
export function textOnPathWorldPoints(doc: Document, node: TextNode): Point[] | null {
  const settings = textPathOf(node);
  if (!settings) return null;
  const found = pathPointsFor(doc, node.id, settings.pathId);
  if (!found) return null;
  const m = getWorldMatrix(doc, node.id);
  return found.points.map((q) => applyToPoint(m, q));
}
