/**
 * Writes a small TrueType font (glyf outlines) from glyph outlines: what
 * Evora embeds in PDF (FontFile2) and SVG (@font-face). Every glyph is
 * written as a simple glyph from its drawn outline, so the same code serves
 * TrueType, CFF (cubic curves are approximated by quadratic ones) and
 * instances of variable fonts, and only the glyphs used are written
 * (subsetting). No hinting is kept.
 */

/** A path command in font units, y up, as fontkit gives them. */
export interface OutlineCommand {
  command: 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'bezierCurveTo' | 'closePath';
  args: number[];
}

export interface OutlinePoint {
  x: number;
  y: number;
  onCurve: boolean;
}

export interface SubsetGlyph {
  commands: readonly OutlineCommand[];
  advanceWidth: number;
}

export interface SubsetFontInput {
  familyName: string;
  unitsPerEm: number;
  /** Above the baseline, positive. */
  ascent: number;
  /** Below the baseline, negative. */
  descent: number;
  weight?: number;
  italic?: boolean;
  /** Glyph 0 is .notdef. */
  glyphs: readonly SubsetGlyph[];
  /** Unicode code point → glyph index in `glyphs`. */
  cmap: ReadonlyMap<number, number>;
  /** Rows of glyphs drawn as one other glyph: the names of an icon font. */
  ligatures?: readonly { from: readonly number[]; to: number }[];
}

/** The contours of a path as TrueType points; cubic curves become quadratic ones. */
export function contoursOf(commands: readonly OutlineCommand[]): OutlinePoint[][] {
  const contours: OutlinePoint[][] = [];
  let current: OutlinePoint[] = [];
  let x = 0;
  let y = 0;
  const finish = (): void => {
    if (current.length > 1) {
      const first = current[0] as OutlinePoint;
      const last = current[current.length - 1] as OutlinePoint;
      if (last.onCurve && Math.round(last.x) === Math.round(first.x) && Math.round(last.y) === Math.round(first.y)) current.pop();
    }
    if (current.length > 0) contours.push(current);
    current = [];
  };
  for (const { command, args } of commands) {
    if (command === 'moveTo') {
      finish();
      [x, y] = args as [number, number];
      current.push({ x, y, onCurve: true });
    } else if (command === 'lineTo') {
      [x, y] = args as [number, number];
      current.push({ x, y, onCurve: true });
    } else if (command === 'quadraticCurveTo') {
      const [cx, cy, ex, ey] = args as [number, number, number, number];
      current.push({ x: cx, y: cy, onCurve: false }, { x: ex, y: ey, onCurve: true });
      x = ex;
      y = ey;
    } else if (command === 'bezierCurveTo') {
      const [c1x, c1y, c2x, c2y, ex, ey] = args as [number, number, number, number, number, number];
      // Split into pieces and give each the quadratic that best matches it at its middle.
      const pieces = 4;
      const at = (t: number): [number, number] => {
        const u = 1 - t;
        return [u * u * u * x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * ex, u * u * u * y + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * ey];
      };
      const tangent = (t: number): [number, number] => {
        const u = 1 - t;
        return [3 * u * u * (c1x - x) + 6 * u * t * (c2x - c1x) + 3 * t * t * (ex - c2x), 3 * u * u * (c1y - y) + 6 * u * t * (c2y - c1y) + 3 * t * t * (ey - c2y)];
      };
      for (let i = 0; i < pieces; i++) {
        const t0 = i / pieces;
        const t1 = (i + 1) / pieces;
        const [p0x, p0y] = at(t0);
        const [p3x, p3y] = at(t1);
        const [d0x, d0y] = tangent(t0);
        const [d1x, d1y] = tangent(t1);
        const h = (t1 - t0) / 3;
        // The cubic piece's own control points, then the quadratic between them.
        const q1x = p0x + d0x * h;
        const q1y = p0y + d0y * h;
        const q2x = p3x - d1x * h;
        const q2y = p3y - d1y * h;
        current.push({ x: (3 * (q1x + q2x) - p0x - p3x) / 4, y: (3 * (q1y + q2y) - p0y - p3y) / 4, onCurve: false }, { x: p3x, y: p3y, onCurve: true });
      }
      x = ex;
      y = ey;
    } else finish();
  }
  finish();
  return contours;
}

class Writer {
  bytes: number[] = [];

  /** (One by one: spread into one call, the bytes of a large table are more arguments than fit on the stack.) */
  add(bytes: ArrayLike<number>): this {
    for (let i = 0; i < bytes.length; i++) this.bytes.push(bytes[i] as number);
    return this;
  }
  u8(v: number): this {
    this.bytes.push(v & 0xff);
    return this;
  }
  u16(v: number): this {
    return this.u8(v >> 8).u8(v);
  }
  i16(v: number): this {
    return this.u16(v < 0 ? v + 0x10000 : v);
  }
  u32(v: number): this {
    return this.u16(Math.floor(v / 0x10000) & 0xffff).u16(v & 0xffff);
  }
  tag(t: string): this {
    for (let i = 0; i < 4; i++) this.u8(t.charCodeAt(i));
    return this;
  }
  zeros(n: number): this {
    for (let i = 0; i < n; i++) this.u8(0);
    return this;
  }
  pad4(): this {
    while (this.bytes.length % 4 !== 0) this.u8(0);
    return this;
  }
  done(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

const clamp16 = (v: number): number => Math.max(-32768, Math.min(32767, Math.round(v)));

function checksum(data: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const word = ((data[i] ?? 0) << 24) | ((data[i + 1] ?? 0) << 16) | ((data[i + 2] ?? 0) << 8) | (data[i + 3] ?? 0);
    sum = (sum + (word >>> 0)) >>> 0;
  }
  return sum;
}

interface GlyphData {
  data: Uint8Array;
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  points: number;
  contours: number;
}

function encodeGlyph(commands: readonly OutlineCommand[]): GlyphData {
  const contours = contoursOf(commands)
    .map((contour) => contour.map((p) => ({ x: clamp16(p.x), y: clamp16(p.y), onCurve: p.onCurve })))
    .filter((contour) => contour.length >= 2);
  const all = contours.flat();
  if (all.length === 0) return { data: new Uint8Array(0), xMin: 0, yMin: 0, xMax: 0, yMax: 0, points: 0, contours: 0 };
  const xs = all.map((p) => p.x);
  const ys = all.map((p) => p.y);
  const box = { xMin: Math.min(...xs), yMin: Math.min(...ys), xMax: Math.max(...xs), yMax: Math.max(...ys) };
  const w = new Writer().i16(contours.length).i16(box.xMin).i16(box.yMin).i16(box.xMax).i16(box.yMax);
  let end = -1;
  for (const contour of contours) {
    end += contour.length;
    w.u16(end);
  }
  w.u16(0); // no instructions
  for (const p of all) w.u8(p.onCurve ? 1 : 0);
  let last = 0;
  for (const p of all) {
    w.i16(p.x - last);
    last = p.x;
  }
  last = 0;
  for (const p of all) {
    w.i16(p.y - last);
    last = p.y;
  }
  return { data: w.pad4().done(), ...box, points: all.length, contours: contours.length };
}

function utf16be(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    out.push(c >> 8, c & 0xff);
  }
  return out;
}

function nameTable(family: string, style: string): Uint8Array {
  const clean = family.replace(/[^\x20-\x7e]/g, '').trim() || 'Font';
  const postscript = `${clean.replace(/[\s[\](){}<>/%]/g, '')}-${style}`.slice(0, 63);
  const records: [number, string][] = [
    [1, clean],
    [2, style],
    [3, `Evora:${postscript}`],
    [4, `${clean} ${style}`],
    [6, postscript],
  ];
  const strings = records.map(([, text]) => utf16be(text));
  const w = new Writer().u16(0).u16(records.length).u16(6 + records.length * 12);
  let offset = 0;
  records.forEach(([id], i) => {
    const length = (strings[i] as number[]).length;
    w.u16(3).u16(1).u16(0x409).u16(id).u16(length).u16(offset);
    offset += length;
  });
  for (const s of strings) w.add(s);
  return w.done();
}

function cmapTable(cmap: ReadonlyMap<number, number>): Uint8Array {
  const entries = [...cmap.entries()].sort((a, b) => a[0] - b[0]);
  const bmp = entries.filter(([code]) => code < 0xffff);
  // Format 4 with one segment per character, plus the closing segment.
  const segments = [...bmp.map(([code, gid]) => ({ start: code, end: code, delta: (gid - code + 0x10000) & 0xffff })), { start: 0xffff, end: 0xffff, delta: 1 }];
  const segCount = segments.length;
  const searchRange = 2 * 2 ** Math.floor(Math.log2(segCount));
  const f4 = new Writer()
    .u16(4)
    .u16(16 + segCount * 8)
    .u16(0)
    .u16(segCount * 2)
    .u16(searchRange)
    .u16(Math.log2(searchRange / 2))
    .u16(segCount * 2 - searchRange);
  for (const s of segments) f4.u16(s.end);
  f4.u16(0);
  for (const s of segments) f4.u16(s.start);
  for (const s of segments) f4.u16(s.delta);
  for (let i = 0; i < segCount; i++) f4.u16(0);
  // Format 12 for everything, characters beyond the BMP included.
  const f12 = new Writer().u16(12).u16(0).u32(16 + entries.length * 12).u32(0).u32(entries.length);
  for (const [code, gid] of entries) f12.u32(code).u32(code).u32(gid);
  const a = f4.done();
  const b = f12.done();
  const w = new Writer().u16(0).u16(2).u16(3).u16(1).u32(4 + 16).u16(3).u16(10).u32(4 + 16 + a.length);
  w.add(a).add(b);
  return w.done();
}

/**
 * The table that turns rows of glyphs into one glyph. It is under `ccmp`, the
 * composition of characters, which is applied whatever the letter spacing or
 * the features of a text are. Longer rows come before the shorter ones they
 * begin with.
 */
function gsubTable(ligatures: NonNullable<SubsetFontInput['ligatures']>): Uint8Array {
  const sets = new Map<number, { from: readonly number[]; to: number }[]>();
  for (const ligature of ligatures) {
    if (ligature.from.length < 2) continue;
    const first = ligature.from[0] as number;
    sets.set(first, [...(sets.get(first) ?? []), ligature]);
  }
  const firsts = [...sets.keys()].sort((a, b) => a - b);
  const written = firsts.map((first) => {
    const entries = (sets.get(first) as { from: readonly number[]; to: number }[]).sort((a, b) => b.from.length - a.from.length);
    const w = new Writer().u16(entries.length);
    let offset = 2 + entries.length * 2;
    for (const entry of entries) {
      w.u16(offset);
      offset += 2 + entry.from.length * 2;
    }
    for (const entry of entries) {
      w.u16(entry.to).u16(entry.from.length);
      for (const glyph of entry.from.slice(1)) w.u16(glyph);
    }
    return w.done();
  });
  const lookup = new Writer().u16(1); // the subtable's format
  let offset = 6 + firsts.length * 2;
  lookup.u16(offset + written.reduce((sum, set) => sum + set.length, 0)).u16(firsts.length);
  for (const set of written) {
    lookup.u16(offset);
    offset += set.length;
  }
  for (const set of written) for (const byte of set) lookup.u8(byte);
  lookup.u16(1).u16(firsts.length);
  for (const first of firsts) lookup.u16(first);
  const script = (w: Writer): Writer => w.u16(4).u16(0).u16(0).u16(0xffff).u16(1).u16(0);
  const w = new Writer().u32(0x00010000).u16(10).u16(48).u16(62);
  // Scripts: the default one and Latin, each with the one feature.
  w.u16(2).tag('DFLT').u16(14).tag('latn').u16(26);
  script(script(w));
  w.u16(1).tag('ccmp').u16(8).u16(0).u16(1).u16(0);
  w.u16(1).u16(4).u16(4).u16(0).u16(1).u16(8);
  for (const byte of lookup.done()) w.u8(byte);
  return w.done();
}

/** Writes the font. The result is a complete .ttf file. */
export function buildTrueType(input: SubsetFontInput): Uint8Array {
  const glyphs = input.glyphs.length > 0 ? input.glyphs : [{ commands: [], advanceWidth: input.unitsPerEm / 2 }];
  const encoded = glyphs.map((glyph) => encodeGlyph(glyph.commands));
  const drawn = encoded.filter((g) => g.points > 0);
  const box = drawn.length > 0 ? { xMin: Math.min(...drawn.map((g) => g.xMin)), yMin: Math.min(...drawn.map((g) => g.yMin)), xMax: Math.max(...drawn.map((g) => g.xMax)), yMax: Math.max(...drawn.map((g) => g.yMax)) } : { xMin: 0, yMin: 0, xMax: 0, yMax: 0 };
  const advances = glyphs.map((g) => Math.max(0, Math.min(65535, Math.round(g.advanceWidth))));
  const ascent = clamp16(input.ascent);
  const descent = clamp16(input.descent);
  const weight = Math.round(Math.min(1000, Math.max(1, input.weight ?? 400)));
  const style = input.italic ? 'Italic' : 'Regular';

  const glyf = new Writer();
  const loca = new Writer();
  for (const g of encoded) {
    loca.u32(glyf.bytes.length);
    glyf.add(g.data);
  }
  loca.u32(glyf.bytes.length);

  const head = new Writer()
    .u32(0x00010000)
    .u32(0x00010000)
    .u32(0) // checkSumAdjustment, set below
    .u32(0x5f0f3cf5)
    .u16(0x000b)
    .u16(input.unitsPerEm)
    .zeros(16)
    .i16(box.xMin)
    .i16(box.yMin)
    .i16(box.xMax)
    .i16(box.yMax)
    .u16(input.italic ? 2 : 0)
    .u16(8)
    .i16(2)
    .i16(1)
    .i16(0);
  const hhea = new Writer()
    .u32(0x00010000)
    .i16(ascent)
    .i16(descent)
    .i16(0)
    .u16(Math.max(0, ...advances))
    .i16(Math.min(0, ...encoded.map((g) => g.xMin)))
    .i16(Math.min(0, ...encoded.map((g, i) => (advances[i] as number) - g.xMax)))
    .i16(box.xMax)
    .i16(1)
    .i16(0)
    .i16(0)
    .zeros(8)
    .i16(0)
    .u16(glyphs.length);
  const maxp = new Writer()
    .u32(0x00010000)
    .u16(glyphs.length)
    .u16(Math.max(0, ...encoded.map((g) => g.points)))
    .u16(Math.max(0, ...encoded.map((g) => g.contours)))
    .u16(0)
    .u16(0)
    .u16(2)
    .zeros(16);
  const hmtx = new Writer();
  encoded.forEach((g, i) => hmtx.u16(advances[i] as number).i16(g.xMin));
  const codes = [...input.cmap.keys()];
  const avg = Math.round(advances.reduce((a, b) => a + b, 0) / Math.max(1, advances.length));
  const os2 = new Writer()
    .u16(4)
    .i16(avg)
    .u16(weight)
    .u16(5)
    .u16(0) // fsType: installable, so it may be embedded
    .i16(Math.round(input.unitsPerEm * 0.65))
    .i16(Math.round(input.unitsPerEm * 0.6))
    .i16(0)
    .i16(Math.round(input.unitsPerEm * 0.075))
    .i16(Math.round(input.unitsPerEm * 0.65))
    .i16(Math.round(input.unitsPerEm * 0.6))
    .i16(0)
    .i16(Math.round(input.unitsPerEm * 0.35))
    .i16(Math.round(input.unitsPerEm * 0.05))
    .i16(Math.round(input.unitsPerEm * 0.25))
    .i16(0)
    .zeros(10) // panose
    .zeros(16) // unicode ranges
    .tag('EVRA')
    .u16(input.italic ? 0x01 : 0x40)
    .u16(Math.min(0xffff, codes.length > 0 ? Math.min(...codes) : 0x20))
    .u16(Math.min(0xffff, codes.length > 0 ? Math.max(...codes) : 0x20))
    .i16(ascent)
    .i16(descent)
    .i16(0)
    .u16(Math.max(0, Math.max(ascent, box.yMax)))
    .u16(Math.max(0, Math.max(-descent, -box.yMin)))
    .u32(1)
    .u32(0)
    .i16(Math.round(input.unitsPerEm * 0.5))
    .i16(Math.round(input.unitsPerEm * 0.7))
    .u16(0)
    .u16(32)
    .u16(0);
  const post = new Writer().u32(0x00030000).u32(0).i16(-Math.round(input.unitsPerEm * 0.1)).i16(Math.round(input.unitsPerEm * 0.05)).zeros(20);

  const tables: [string, Uint8Array][] = [
    ['OS/2', os2.done()],
    ['cmap', cmapTable(input.cmap)],
    ['glyf', glyf.done()],
    ['head', head.done()],
    ['hhea', hhea.done()],
    ['hmtx', hmtx.done()],
    ['loca', loca.done()],
    ['maxp', maxp.done()],
    ['name', nameTable(input.familyName, style)],
    ['post', post.done()],
  ];
  if (input.ligatures && input.ligatures.length > 0) tables.push(['GSUB', gsubTable(input.ligatures)]);
  tables.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const count = tables.length;
  const searchRange = 16 * 2 ** Math.floor(Math.log2(count));
  const dir = new Writer()
    .u32(0x00010000)
    .u16(count)
    .u16(searchRange)
    .u16(Math.floor(Math.log2(count)))
    .u16(count * 16 - searchRange);
  let offset = 12 + count * 16;
  const body = new Writer();
  let headOffset = 0;
  for (const [tag, data] of tables) {
    if (tag === 'head') headOffset = offset;
    dir.tag(tag).u32(checksum(data)).u32(offset).u32(data.length);
    body.add(data);
    body.pad4();
    offset += Math.ceil(data.length / 4) * 4;
  }
  const out = new Uint8Array(offset);
  out.set(dir.done(), 0);
  out.set(body.done(), 12 + count * 16);
  const adjustment = (0xb1b0afba - checksum(out)) >>> 0;
  new DataView(out.buffer).setUint32(headOffset + 8, adjustment);
  return out;
}
