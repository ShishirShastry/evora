/**
 * A small GIF decoder in plain TypeScript, for animated GIFs where the
 * browser has no `ImageDecoder` (WebCodecs) to give their frames. Each frame
 * comes out composed onto the whole picture, as it is shown, with how long
 * it stays. Handles global and local colour tables, transparency, interlacing
 * and the three ways a frame is cleared before the next.
 */

export interface GifFrame {
  /** The whole picture as this frame shows it: width × height RGBA. */
  rgba: Uint8ClampedArray;
  /** How long it is shown, in milliseconds. */
  delay: number;
}

export interface DecodedGif {
  width: number;
  height: number;
  frames: GifFrame[];
}

export class GifError extends Error {}

/** Browsers show a frame with no delay, or one under 20 ms, for 100 ms; so does this. */
export function frameDelay(centiseconds: number): number {
  return centiseconds < 2 ? 100 : centiseconds * 10;
}

/** Whether bytes start as a GIF. */
export function isGif(bytes: Uint8Array): boolean {
  return bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38 && (bytes[4] === 0x39 || bytes[4] === 0x37) && bytes[5] === 0x61;
}

/** Decodes the LZW data of one frame into colour indices. Stops at `count` pixels, or where the data ends. */
export function lzwDecode(data: Uint8Array, minCodeSize: number, count: number): Uint8Array {
  const out = new Uint8Array(count);
  const clear = 1 << minCodeSize;
  const end = clear + 1;
  // The table as prefix links: each code is a previous code plus one last index.
  const prefix = new Int16Array(4096);
  const suffix = new Uint8Array(4096);
  const first = new Uint8Array(4096);
  const length = new Uint16Array(4096);
  for (let i = 0; i < clear; i++) {
    prefix[i] = -1;
    suffix[i] = i;
    first[i] = i;
    length[i] = 1;
  }
  let size = minCodeSize + 1;
  let next = end + 1;
  let previous = -1;
  let written = 0;
  let bits = 0;
  let buffer = 0;
  let at = 0;
  while (written < count) {
    while (bits < size && at < data.length) {
      buffer |= (data[at++] as number) << bits;
      bits += 8;
    }
    if (bits < size) break;
    const code = buffer & ((1 << size) - 1);
    buffer >>>= size;
    bits -= size;
    if (code === clear) {
      size = minCodeSize + 1;
      next = end + 1;
      previous = -1;
      continue;
    }
    if (code === end) break;
    let entry: number;
    if (code < next) entry = code;
    else if (code === next && previous >= 0) entry = previous;
    else break; // A code that is not in the table: damaged data.
    // Writes the entry's indices (backwards along the links), then, for code === next, the first index again.
    const len = length[entry] as number;
    const extra = code === next ? 1 : 0;
    const room = Math.min(len, count - written);
    let c = entry;
    for (let i = len - 1; i >= 0; i--) {
      if (i < room) out[written + i] = suffix[c] as number;
      c = prefix[c] as number;
    }
    written += room;
    if (extra && written < count) out[written++] = first[entry] as number;
    if (previous >= 0 && next < 4096) {
      prefix[next] = previous;
      suffix[next] = first[code < next ? code : entry] as number;
      first[next] = first[previous] as number;
      length[next] = (length[previous] as number) + 1;
      next++;
      if (next === 1 << size && size < 12) size++;
    }
    previous = code;
  }
  return out;
}

/** Decodes every frame of a GIF. Throws `GifError` for bytes that are not one. */
export function decodeGif(bytes: Uint8Array): DecodedGif {
  if (!isGif(bytes) || bytes.length < 13) throw new GifError('Not a GIF file');
  let at = 6;
  const u16 = (): number => {
    const value = (bytes[at] as number) | ((bytes[at + 1] as number) << 8);
    at += 2;
    return value;
  };
  const width = u16();
  const height = u16();
  if (width === 0 || height === 0 || width * height > 64_000_000) throw new GifError('Bad GIF size');
  const packed = bytes[at++] as number;
  at += 2; // background index and aspect ratio
  let globalTable: Uint8Array | null = null;
  if (packed & 0x80) {
    const size = 3 * (1 << ((packed & 7) + 1));
    globalTable = bytes.subarray(at, at + size);
    at += size;
  }
  const frames: GifFrame[] = [];
  const canvas = new Uint8ClampedArray(width * height * 4);
  let delay = 0;
  let transparent = -1;
  let disposal = 0;
  const subBlocks = (): Uint8Array => {
    const parts: Uint8Array[] = [];
    let total = 0;
    while (at < bytes.length) {
      const n = bytes[at++] as number;
      if (n === 0) break;
      parts.push(bytes.subarray(at, at + n));
      total += n;
      at += n;
    }
    const out = new Uint8Array(total);
    let o = 0;
    for (const part of parts) {
      out.set(part, o);
      o += part.length;
    }
    return out;
  };
  while (at < bytes.length) {
    const block = bytes[at++];
    if (block === 0x3b) break;
    if (block === 0x21) {
      const label = bytes[at++];
      if (label === 0xf9 && bytes[at] === 4) {
        const p = bytes[at + 1] as number;
        disposal = (p >> 2) & 7;
        delay = (bytes[at + 2] as number) | ((bytes[at + 3] as number) << 8);
        transparent = p & 1 ? (bytes[at + 4] as number) : -1;
        at += 6; // size, packed, delay (2), index, terminator
      } else subBlocks();
      continue;
    }
    if (block !== 0x2c) break; // Anything else: the rest is not readable.
    const left = u16();
    const top = u16();
    const w = u16();
    const h = u16();
    const p = bytes[at++] as number;
    let table = globalTable;
    if (p & 0x80) {
      const size = 3 * (1 << ((p & 7) + 1));
      table = bytes.subarray(at, at + size);
      at += size;
    }
    const interlaced = (p & 0x40) !== 0;
    const minCodeSize = bytes[at++] as number;
    if (minCodeSize < 1 || minCodeSize > 11) throw new GifError('Bad LZW code size');
    const indices = lzwDecode(subBlocks(), minCodeSize, w * h);
    const before = disposal === 3 ? canvas.slice() : null;
    // The order rows come in, for an interlaced frame: every 8th from 0, every 8th from 4, every 4th from 2, every 2nd from 1.
    const rows: number[] = [];
    if (interlaced) for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]] as const) for (let y = start; y < h; y += step) rows.push(y);
    else for (let y = 0; y < h; y++) rows.push(y);
    rows.forEach((y, row) => {
      const cy = top + y;
      if (cy >= height) return;
      for (let x = 0; x < w; x++) {
        const cx = left + x;
        if (cx >= width) continue;
        const index = indices[row * w + x] as number;
        if (index === transparent || !table || index * 3 + 2 >= table.length) continue;
        const o = (cy * width + cx) * 4;
        canvas[o] = table[index * 3] as number;
        canvas[o + 1] = table[index * 3 + 1] as number;
        canvas[o + 2] = table[index * 3 + 2] as number;
        canvas[o + 3] = 255;
      }
    });
    frames.push({ rgba: canvas.slice(), delay: frameDelay(delay) });
    // Clearing before the next frame: to transparent, or back to how it was.
    if (disposal === 2) {
      for (let y = top; y < Math.min(height, top + h); y++) canvas.fill(0, (y * width + left) * 4, (y * width + Math.min(width, left + w)) * 4);
    } else if (disposal === 3 && before) canvas.set(before);
    delay = 0;
    transparent = -1;
    disposal = 0;
  }
  if (frames.length === 0) throw new GifError('A GIF without frames');
  return { width, height, frames };
}

/** Which frame shows `time` milliseconds after the start, playing round and round. */
export function frameIndexAt(delays: readonly number[], time: number): number {
  const total = delays.reduce((sum, d) => sum + d, 0);
  if (delays.length <= 1 || total <= 0) return 0;
  let t = ((time % total) + total) % total;
  for (let i = 0; i < delays.length; i++) {
    t -= delays[i] as number;
    if (t < 0) return i;
  }
  return delays.length - 1;
}
