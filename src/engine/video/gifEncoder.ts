import { ByteWriter } from './bytes';

/**
 * An animated GIF writer: each frame's colours are reduced to a palette of
 * at most 256 by median cut (over a 15-bit histogram, each colour the mean
 * of the pixels it stands for), optionally with Floyd–Steinberg dithering,
 * and compressed with LZW. Only the part of a frame that changed is
 * written (the rest stays from the frame before), and a frame equal to the
 * one before only makes that one last longer. Pure TypeScript, run in a
 * worker by the export (`gif.worker.ts`), directly in tests.
 */

export interface GifOptions {
  width: number;
  height: number;
  /** 0 = loop for ever (the default), a number = play that many times more, null = play once. */
  loop?: number | null;
  dither?: boolean;
  /** At most 256. */
  maxColors?: number;
}

export type Palette = Uint8Array; // r, g, b, r, g, b, …

interface Bin {
  count: number;
  r: number;
  g: number;
  b: number;
}

/** A palette of at most `max` colours for the pixels inside a rectangle, by median cut. */
export function quantize(rgba: Uint8Array | Uint8ClampedArray, width: number, rect: Rect, max = 256): Palette {
  // Few colours: each kept exactly.
  const exact = new Set<number>();
  for (let y = rect.y; y < rect.y + rect.height && exact.size <= max; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const i = (y * width + x) * 4;
      exact.add(((rgba[i] as number) << 16) | ((rgba[i + 1] as number) << 8) | (rgba[i + 2] as number));
      if (exact.size > max) break;
    }
  }
  if (exact.size <= max) {
    const palette = new Uint8Array(exact.size * 3);
    let index = 0;
    for (const color of exact) palette.set([color >> 16, (color >> 8) & 255, color & 255], index++ * 3);
    return palette;
  }
  const bins = new Map<number, Bin>();
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const i = (y * width + x) * 4;
      const r = rgba[i] as number;
      const g = rgba[i + 1] as number;
      const b = rgba[i + 2] as number;
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      const bin = bins.get(key);
      if (bin) {
        bin.count++;
        bin.r += r;
        bin.g += g;
        bin.b += b;
      } else bins.set(key, { count: 1, r, g, b });
    }
  }
  const colors = [...bins.values()].map((bin) => ({ count: bin.count, r: bin.r / bin.count, g: bin.g / bin.count, b: bin.b / bin.count }));
  type Color = (typeof colors)[number];
  type Box = { colors: Color[]; score: number; channel: 'r' | 'g' | 'b' };
  // Each box knows once how widely it is spread (weighted by how many pixels it holds) and along which channel.
  const makeBox = (list: Color[]): Box => {
    let pixels = 0;
    const lo = { r: 255, g: 255, b: 255 };
    const hi = { r: 0, g: 0, b: 0 };
    for (const c of list) {
      pixels += c.count;
      for (const channel of ['r', 'g', 'b'] as const) {
        if (c[channel] < lo[channel]) lo[channel] = c[channel];
        if (c[channel] > hi[channel]) hi[channel] = c[channel];
      }
    }
    let channel: 'r' | 'g' | 'b' = 'r';
    for (const other of ['g', 'b'] as const) if (hi[other] - lo[other] > hi[channel] - lo[channel]) channel = other;
    return { colors: list, channel, score: list.length < 2 ? 0 : (hi[channel] - lo[channel]) * Math.sqrt(pixels) };
  };
  const boxes: Box[] = [makeBox(colors)];
  while (boxes.length < max) {
    let best = -1;
    for (let i = 0; i < boxes.length; i++) if ((boxes[i] as Box).score > 0 && (best < 0 || (boxes[i] as Box).score > (boxes[best] as Box).score)) best = i;
    if (best < 0) break;
    const { colors: list, channel } = boxes[best] as Box;
    list.sort((a, b) => a[channel] - b[channel]);
    const total = list.reduce((sum, c) => sum + c.count, 0);
    let seen = 0;
    let cut = 1;
    for (let i = 0; i < list.length - 1; i++) {
      seen += (list[i] as Color).count;
      cut = i + 1;
      if (seen >= total / 2) break;
    }
    boxes.splice(best, 1, makeBox(list.slice(0, cut)), makeBox(list.slice(cut)));
  }
  const palette = new Uint8Array(boxes.length * 3);
  boxes.forEach((box, index) => {
    let n = 0;
    let r = 0;
    let g = 0;
    let b = 0;
    for (const c of box.colors) {
      n += c.count;
      r += c.r * c.count;
      g += c.g * c.count;
      b += c.b * c.count;
    }
    palette[index * 3] = Math.round(r / Math.max(1, n));
    palette[index * 3 + 1] = Math.round(g / Math.max(1, n));
    palette[index * 3 + 2] = Math.round(b / Math.max(1, n));
  });
  return palette;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The palette indices of the pixels in a rectangle: nearest colour, or dithered. */
export function mapPixels(rgba: Uint8Array | Uint8ClampedArray, width: number, rect: Rect, palette: Palette, dither: boolean): Uint8Array {
  const count = palette.length / 3;
  // Without dithering each exact colour is looked up once; with it, colours that differ by less than 4 share an answer.
  const exact = new Map<number, number>();
  const near = dither ? new Int16Array(1 << 18).fill(-1) : null;
  const nearest = (r: number, g: number, b: number): number => {
    const key = near ? ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2) : (r << 16) | (g << 8) | b;
    const known = near ? (near[key] as number) : (exact.get(key) ?? -1);
    if (known >= 0) return known;
    let best = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < count; i++) {
      const dr = r - (palette[i * 3] as number);
      const dg = g - (palette[i * 3 + 1] as number);
      const db = b - (palette[i * 3 + 2] as number);
      const distance = dr * dr * 2 + dg * dg * 4 + db * db * 3;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    if (near) near[key] = best;
    else exact.set(key, best);
    return best;
  };
  const out = new Uint8Array(rect.width * rect.height);
  if (!dither) {
    for (let y = 0; y < rect.height; y++) {
      for (let x = 0; x < rect.width; x++) {
        const i = ((rect.y + y) * width + rect.x + x) * 4;
        out[y * rect.width + x] = nearest(rgba[i] as number, rgba[i + 1] as number, rgba[i + 2] as number);
      }
    }
    return out;
  }
  // Floyd–Steinberg: each pixel's error spread to the ones not yet done.
  const w = rect.width;
  let current = new Float32Array((w + 2) * 3);
  let next = new Float32Array((w + 2) * 3);
  const clamp = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v);
  for (let y = 0; y < rect.height; y++) {
    next.fill(0);
    for (let x = 0; x < w; x++) {
      const i = ((rect.y + y) * width + rect.x + x) * 4;
      const e = (x + 1) * 3;
      const r = clamp((rgba[i] as number) + (current[e] as number));
      const g = clamp((rgba[i + 1] as number) + (current[e + 1] as number));
      const b = clamp((rgba[i + 2] as number) + (current[e + 2] as number));
      const index = nearest(Math.round(r), Math.round(g), Math.round(b));
      out[y * w + x] = index;
      const er = r - (palette[index * 3] as number);
      const eg = g - (palette[index * 3 + 1] as number);
      const eb = b - (palette[index * 3 + 2] as number);
      const spread = (buffer: Float32Array, at: number, factor: number): void => {
        buffer[at] = (buffer[at] as number) + er * factor;
        buffer[at + 1] = (buffer[at + 1] as number) + eg * factor;
        buffer[at + 2] = (buffer[at + 2] as number) + eb * factor;
      };
      spread(current, e + 3, 7 / 16);
      spread(next, e - 3, 3 / 16);
      spread(next, e, 5 / 16);
      spread(next, e + 3, 1 / 16);
    }
    [current, next] = [next, current];
  }
  return out;
}

/** GIF's LZW compression of palette indices, as data sub-blocks. */
export function lzw(indices: Uint8Array, minCodeSize: number, out: ByteWriter): void {
  out.u8(minCodeSize);
  const clear = 1 << minCodeSize;
  const end = clear + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = end + 1;
  let dict = new Map<number, number>();
  let block: number[] = [];
  let bits = 0;
  let bitCount = 0;
  const emit = (code: number): void => {
    bits |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      block.push(bits & 0xff);
      bits >>>= 8;
      bitCount -= 8;
      if (block.length === 255) {
        out.u8(255).bytes(block);
        block = [];
      }
    }
  };
  emit(clear);
  if (indices.length > 0) {
    let prefix = indices[0] as number;
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i] as number;
      const key = prefix * 4096 + k;
      const known = dict.get(key);
      if (known !== undefined) {
        prefix = known;
        continue;
      }
      emit(prefix);
      if (nextCode < 4096) {
        dict.set(key, nextCode++);
        if (nextCode > 1 << codeSize && codeSize < 12) codeSize++;
      } else {
        emit(clear);
        dict = new Map();
        codeSize = minCodeSize + 1;
        nextCode = end + 1;
      }
      prefix = k;
    }
    emit(prefix);
  }
  emit(end);
  if (bitCount > 0) block.push(bits & 0xff);
  if (block.length > 0) out.u8(block.length).bytes(block);
  out.u8(0);
}

interface PendingFrame {
  rect: Rect;
  indices: Uint8Array;
  palette: Palette;
  delay: number;
}

/** Writes an animated GIF frame by frame. */
export class GifWriter {
  private readonly out = new ByteWriter(64 * 1024);
  private previous: Uint8Array | null = null;
  private pending: PendingFrame | null = null;
  frames = 0;

  constructor(private readonly options: GifOptions) {
    const { width, height } = options;
    this.out.ascii('GIF89a').u16le(width).u16le(height).u8(0x70).u8(0).u8(0); // no global colour table
    if (options.loop !== null) this.out.u8(0x21).u8(0xff).u8(11).ascii('NETSCAPE2.0').u8(3).u8(1).u16le(options.loop ?? 0).u8(0);
  }

  /** Adds a frame of RGBA pixels (the whole picture) shown for `delay` hundredths of a second. */
  addFrame(rgba: Uint8Array | Uint8ClampedArray, delay: number): void {
    const { width, height } = this.options;
    const rect = this.previous ? changedRect(this.previous, rgba, width, height) : { x: 0, y: 0, width, height };
    this.previous = rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.length);
    if (!rect && this.pending) {
      this.pending.delay += delay;
      return;
    }
    this.flush();
    const area = rect ?? { x: 0, y: 0, width: 1, height: 1 };
    const palette = quantize(rgba, width, area, Math.min(256, this.options.maxColors ?? 256));
    this.pending = { rect: area, indices: mapPixels(rgba, width, area, palette, this.options.dither === true), palette, delay };
  }

  private flush(): void {
    const frame = this.pending;
    if (!frame) return;
    this.pending = null;
    this.frames++;
    const out = this.out;
    // Graphic control: do not dispose (the next frame is drawn over this one), the delay, no transparency.
    out.u8(0x21).u8(0xf9).u8(4).u8(1 << 2).u16le(Math.min(65535, Math.max(0, Math.round(frame.delay)))).u8(0).u8(0);
    let tableBits = 1;
    while (1 << tableBits < frame.palette.length / 3) tableBits++;
    out.u8(0x2c).u16le(frame.rect.x).u16le(frame.rect.y).u16le(frame.rect.width).u16le(frame.rect.height).u8(0x80 | (tableBits - 1));
    const table = new Uint8Array((1 << tableBits) * 3);
    table.set(frame.palette);
    out.bytes(table);
    lzw(frame.indices, Math.max(2, tableBits), out);
  }

  /** The finished file. */
  finish(): Uint8Array {
    this.flush();
    this.out.u8(0x3b);
    return this.out.result();
  }
}

/** The smallest rectangle holding every pixel that differs between two pictures; null when none does. */
export function changedRect(a: Uint8Array | Uint8ClampedArray, b: Uint8Array | Uint8ClampedArray, width: number, height: number): Rect | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      const i = row + x * 4;
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/** Hundredths of a second for each of `count` frames at `fps`, rounded so they add up to the right total. */
export function gifDelays(count: number, fps: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(Math.round(((i + 1) * 100) / fps) - Math.round((i * 100) / fps));
  return out;
}
