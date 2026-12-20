import type { RGB } from '../document/schema';
import { applyToPoint, multiply, type Matrix } from '../math/matrix';
import type { Point } from '../math/geometry';

/**
 * PDF tiling patterns as pictures: the pattern's cell (`XStep` × `YStep`)
 * drawn from the drawing operations PDF.js gives for it, so that a layer
 * filled with the pattern can be filled with the picture, tiled. Only paths
 * are drawn (filled with the non-zero or even-odd rule, and stroked, with
 * PDF.js's RGB colours or, for an uncoloured pattern, the colour it is used
 * with); text and pictures in a cell are left out. Content that crosses the
 * cell's edges is wrapped round, as neighbouring tiles would show it.
 */

export interface TileImage {
  width: number;
  height: number;
  rgba: Uint8Array;
  /** The cell's colour on average, for what cannot take a picture (text, strokes). */
  average: { color: RGB; opacity: number };
  /** How many frame pixels one picture pixel covers. */
  pixelSize: number;
  /** Whether something in the cell could not be drawn (text or a picture). */
  partial: boolean;
}

export interface TileOptions {
  /** PDF.js's names of operations to numbers (`OPS`). */
  ops: Record<string, number>;
  /** The pattern's matrix, to the page's default space. */
  matrix: Matrix;
  /** The page's default space to the frame's. */
  base: Matrix;
  xstep: number;
  ystep: number;
  /** 1: the cell has its own colours; 2: it is painted in `color`. */
  paintType: number;
  color: RGB | null;
}

/** The largest side of a tile picture, in pixels. */
export const MAX_TILE_SIDE = 256;

function hex(value: unknown): RGB | null {
  if (typeof value !== 'string') return null;
  const m = /^#([0-9a-f]{6})$/i.exec(value);
  if (!m) return null;
  const n = parseInt(m[1] as string, 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}

const matrixOf = (value: unknown): Matrix | null => {
  if (!value || typeof (value as ArrayLike<number>).length !== 'number' || (value as ArrayLike<number>).length < 6) return null;
  const m = Array.from(value as ArrayLike<number>).slice(0, 6);
  return m.every(Number.isFinite) ? (m as unknown as Matrix) : null;
};

/** Fills polygons into a coverage buffer: four rows of samples a pixel, exact coverage across. */
function fillPolygons(polygons: readonly Point[][], width: number, height: number, evenOdd: boolean): Float32Array {
  const coverage = new Float32Array(width * height);
  const edges: { x0: number; y0: number; x1: number; y1: number; dir: number }[] = [];
  for (const polygon of polygons) {
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i] as Point;
      const b = polygon[(i + 1) % polygon.length] as Point;
      if (a.y === b.y) continue;
      edges.push(a.y < b.y ? { x0: a.x, y0: a.y, x1: b.x, y1: b.y, dir: 1 } : { x0: b.x, y0: b.y, x1: a.x, y1: a.y, dir: -1 });
    }
  }
  if (edges.length === 0) return coverage;
  const SUB = 4;
  for (let row = 0; row < height; row++) {
    for (let s = 0; s < SUB; s++) {
      const y = row + (s + 0.5) / SUB;
      const crossings: { x: number; dir: number }[] = [];
      for (const e of edges) if (y >= e.y0 && y < e.y1) crossings.push({ x: e.x0 + ((y - e.y0) / (e.y1 - e.y0)) * (e.x1 - e.x0), dir: e.dir });
      if (crossings.length < 2) continue;
      crossings.sort((p, q) => p.x - q.x);
      let winding = 0;
      for (let i = 0; i + 1 < crossings.length; i++) {
        winding += evenOdd ? 1 : (crossings[i] as { dir: number }).dir;
        const inside = evenOdd ? winding % 2 === 1 : winding !== 0;
        if (!inside) continue;
        const from = Math.max(0, (crossings[i] as { x: number }).x);
        const to = Math.min(width, (crossings[i + 1] as { x: number }).x);
        for (let x = Math.floor(from); x < to && x < width; x++) {
          const covered = Math.min(to, x + 1) - Math.max(from, x);
          if (covered > 0) coverage[row * width + x] = (coverage[row * width + x] as number) + covered / SUB;
        }
      }
    }
  }
  return coverage;
}

/** Draws a pattern cell; null when it has no size to draw. */
export function rasterizeTile(ir: unknown, options: TileOptions): TileImage | null {
  const list = ir as { fnArray?: number[]; argsArray?: unknown[] } | null;
  const xstep = Math.abs(options.xstep);
  const ystep = Math.abs(options.ystep);
  if (!list || !Array.isArray(list.fnArray) || !(xstep > 0) || !(ystep > 0)) return null;
  const OPS = options.ops;
  const placed = multiply(options.base, options.matrix);
  const device = Math.sqrt(Math.abs(placed[0] * placed[3] - placed[1] * placed[2])) || 1;
  // Twice the size it is seen at, for a sharp picture, but no larger than MAX_TILE_SIDE.
  let scale = device * 2;
  scale = Math.min(scale, MAX_TILE_SIDE / xstep, MAX_TILE_SIDE / ystep);
  const width = Math.max(1, Math.round(xstep * scale));
  const height = Math.max(1, Math.round(ystep * scale));
  const sx = width / xstep;
  const sy = height / ystep;
  // Pattern space (y up) to the picture (y down).
  const toPixels: Matrix = [sx, 0, 0, -sy, 0, height];
  const accum = new Float32Array(width * height * 4);
  let partial = false;

  interface State {
    ctm: Matrix;
    fill: RGB;
    fillAlpha: number;
    stroke: RGB;
    strokeAlpha: number;
    lineWidth: number;
  }
  const own = options.paintType !== 2;
  const fixed = options.color ?? { r: 0, g: 0, b: 0 };
  let state: State = { ctm: [1, 0, 0, 1, 0, 0], fill: fixed, fillAlpha: 1, stroke: fixed, strokeAlpha: 1, lineWidth: 1 };
  const stack: State[] = [];

  const paint = (polygons: Point[][], colour: RGB, alpha: number, evenOdd: boolean): void => {
    // Wrapped round: drawn again a cell over in each direction.
    const shifted: Point[][] = [];
    for (const dx of [-width, 0, width]) for (const dy of [-height, 0, height]) for (const polygon of polygons) shifted.push(polygon.map((p) => ({ x: p.x + dx, y: p.y + dy })));
    const coverage = fillPolygons(shifted, width, height, evenOdd);
    for (let i = 0; i < coverage.length; i++) {
      const a = Math.min(1, coverage[i] as number) * alpha;
      if (a <= 0) continue;
      const o = i * 4;
      accum[o] = (accum[o] as number) * (1 - a) + colour.r * a;
      accum[o + 1] = (accum[o + 1] as number) * (1 - a) + colour.g * a;
      accum[o + 2] = (accum[o + 2] as number) * (1 - a) + colour.b * a;
      accum[o + 3] = (accum[o + 3] as number) * (1 - a) + a;
    }
  };

  const fills = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const strokes = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const evenOdds = new Set([OPS.eoFill, OPS.eoFillStroke, OPS.closeEOFillStroke]);

  const count = Math.min(list.fnArray.length, 20_000);
  for (let i = 0; i < count; i++) {
    const fn = list.fnArray[i];
    const args = ((list.argsArray ?? [])[i] ?? []) as unknown[];
    if (fn === OPS.save) stack.push({ ...state });
    else if (fn === OPS.restore) state = stack.pop() ?? state;
    else if (fn === OPS.transform) {
      const m = matrixOf(args);
      if (m) state.ctm = multiply(state.ctm, m);
    } else if (fn === OPS.setFillRGBColor && own) state.fill = hex(args[0]) ?? state.fill;
    else if (fn === OPS.setStrokeRGBColor && own) state.stroke = hex(args[0]) ?? state.stroke;
    else if (fn === OPS.setLineWidth) state.lineWidth = Number(args[0]) || 0;
    else if (fn === OPS.setGState) {
      for (const entry of (Array.isArray(args[0]) ? args[0] : []) as unknown[][]) {
        if (entry[0] === 'ca' && typeof entry[1] === 'number') state.fillAlpha = Math.min(1, Math.max(0, entry[1]));
        if (entry[0] === 'CA' && typeof entry[1] === 'number') state.strokeAlpha = Math.min(1, Math.max(0, entry[1]));
        if (entry[0] === 'LW' && typeof entry[1] === 'number') state.lineWidth = entry[1];
      }
    } else if (fn === OPS.constructPath) {
      const op = Number(args[0]);
      const data = (args[1] as ArrayLike<ArrayLike<number> | null> | undefined)?.[0];
      if (!data || (!fills.has(op) && !strokes.has(op))) continue;
      const m = multiply(toPixels, state.ctm);
      const subpaths: { points: Point[]; closed: boolean }[] = [];
      let current: { points: Point[]; closed: boolean } | null = null;
      let at: Point = { x: 0, y: 0 };
      const map = (x: number, y: number): Point => applyToPoint(m, { x, y });
      for (let k = 0; k < data.length; ) {
        const code = data[k++];
        if (code === 0) {
          at = map(data[k] as number, data[k + 1] as number);
          k += 2;
          current = { points: [at], closed: false };
          subpaths.push(current);
        } else if (code === 1) {
          at = map(data[k] as number, data[k + 1] as number);
          k += 2;
          current?.points.push(at);
        } else if (code === 2 || code === 3) {
          const p0 = at;
          const control = code === 2 ? [map(data[k] as number, data[k + 1] as number), map(data[k + 2] as number, data[k + 3] as number)] : [map(data[k] as number, data[k + 1] as number)];
          const p3 = code === 2 ? map(data[k + 4] as number, data[k + 5] as number) : map(data[k + 2] as number, data[k + 3] as number);
          k += code === 2 ? 6 : 4;
          for (let step = 1; step <= 8; step++) {
            const t = step / 8;
            const u = 1 - t;
            const point =
              code === 2
                ? { x: u * u * u * p0.x + 3 * u * u * t * (control[0] as Point).x + 3 * u * t * t * (control[1] as Point).x + t * t * t * p3.x, y: u * u * u * p0.y + 3 * u * u * t * (control[0] as Point).y + 3 * u * t * t * (control[1] as Point).y + t * t * t * p3.y }
                : { x: u * u * p0.x + 2 * u * t * (control[0] as Point).x + t * t * p3.x, y: u * u * p0.y + 2 * u * t * (control[0] as Point).y + t * t * p3.y };
            current?.points.push(point);
          }
          at = p3;
        } else if (code === 4) {
          if (current) {
            current.closed = true;
            at = current.points[0] as Point;
          }
          current = null;
        } else break;
      }
      if (fills.has(op)) paint(subpaths.map((s) => s.points).filter((p) => p.length >= 3), state.fill, state.fillAlpha, evenOdds.has(op));
      if (strokes.has(op)) {
        const half = Math.max(0.5, (state.lineWidth || 1) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]))) / 2;
        const quads: Point[][] = [];
        const closeAll = op === OPS.closeStroke || op === OPS.closeFillStroke || op === OPS.closeEOFillStroke;
        for (const sub of subpaths) {
          const points = sub.closed || closeAll ? [...sub.points, sub.points[0] as Point] : sub.points;
          for (let k = 0; k + 1 < points.length; k++) {
            const a = points[k] as Point;
            const b = points[k + 1] as Point;
            const length = Math.hypot(b.x - a.x, b.y - a.y);
            if (length === 0) continue;
            const nx = (-(b.y - a.y) / length) * half;
            const ny = ((b.x - a.x) / length) * half;
            quads.push([{ x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny }, { x: b.x - nx, y: b.y - ny }, { x: a.x - nx, y: a.y - ny }]);
          }
        }
        paint(quads, state.stroke, state.strokeAlpha, false);
      }
    } else if (fn === OPS.showText || fn === OPS.showSpacedText || fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) partial = true;
  }

  const rgba = new Uint8Array(width * height * 4);
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  for (let i = 0; i < width * height; i++) {
    const alpha = accum[i * 4 + 3] as number;
    const o = i * 4;
    if (alpha > 0) {
      rgba[o] = Math.round(((accum[o] as number) / alpha) * 255);
      rgba[o + 1] = Math.round(((accum[o + 1] as number) / alpha) * 255);
      rgba[o + 2] = Math.round(((accum[o + 2] as number) / alpha) * 255);
    }
    rgba[o + 3] = Math.round(alpha * 255);
    r += accum[o] as number;
    g += accum[o + 1] as number;
    b += accum[o + 2] as number;
    a += alpha;
  }
  const average = a > 0 ? { color: { r: r / a, g: g / a, b: b / a }, opacity: a / (width * height) } : { color: { r: 0.5, g: 0.5, b: 0.5 }, opacity: 0 };
  return { width, height, rgba, average, pixelSize: device / scale, partial };
}
