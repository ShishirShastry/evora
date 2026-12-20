import type { AssetInfo, Document } from '../document/schema';

/**
 * Copies of deleted main components too large to keep in plugin data or on
 * a page ("Restore component", restore.ts and deletedComponents.ts), kept as
 * an asset of the document instead: the copy's JSON, raw-deflated, named by
 * the SHA-256 of those bytes like every asset, so it travels with the file
 * (saved to disk, shared, exported) as an image does. The copy is made
 * during an edit, which cannot wait, so compressing and hashing here are
 * synchronous; the bytes wait in `pending` until the application stores them
 * (src/state/componentCopies.ts), and the text is remembered for this
 * session. A copy read back from the store is remembered with
 * `rememberComponentCopy` before it is restored.
 */

/** The MIME type of a component copy asset. */
export const COMPONENT_COPY_MIME = 'application/vnd.evora.component+deflate';

const texts = new Map<string, string>();
const pending = new Map<string, Uint8Array>();
const fresh = new Map<string, AssetInfo>();
let last: { text: string; hash: string } | null = null;

/** Keeps a copy's text as an asset: returns its hash. Its bytes wait to be stored, its description to be added to the document. */
export function keepComponentCopy(text: string, name: string): string {
  if (last && last.text === text) return last.hash;
  const bytes = deflateRawSync(new TextEncoder().encode(text));
  const hash = sha256HexSync(bytes);
  texts.set(hash, text);
  pending.set(hash, bytes);
  fresh.set(hash, { mimeType: COMPONENT_COPY_MIME, width: 1, height: 1, name: `${name} (deleted component)` });
  last = { text, hash };
  return hash;
}

/** The text of a copy this session has (made here or read back), if it has it. */
export function componentCopyText(hash: string): string | undefined {
  return texts.get(hash);
}

/** Remembers the text of a copy read back from the asset store. */
export function rememberComponentCopy(hash: string, text: string): void {
  texts.set(hash, text);
}

/** Whether there are copies whose bytes have not been stored yet. */
export function hasPendingComponentCopies(): boolean {
  return pending.size > 0;
}

/** The copies whose bytes are still to be stored (and forgets them: the caller stores them). */
export function takePendingComponentCopies(): { hash: string; mimeType: string; bytes: Uint8Array }[] {
  const out = [...pending.entries()].map(([hash, bytes]) => ({ hash, mimeType: COMPONENT_COPY_MIME, bytes }));
  pending.clear();
  return out;
}

/** For tests: forgets every copy, as a new session would. */
export function forgetComponentCopies(): void {
  texts.clear();
  pending.clear();
  fresh.clear();
  last = null;
}

/** The hashes of the component copies a document's former instances (`evora:deletedMain`) and deleted components lists refer to. */
export function componentCopyHashes(doc: Document): string[] {
  const out = new Set<string>();
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (!node) continue;
    if (node.type === 'PAGE') {
      for (const entry of node.deletedComponents ?? []) if (entry.asset) out.add(entry.asset);
    } else {
      const asset = node.pluginData?.['evora:deletedMain']?.asset;
      if (typeof asset === 'string' && /^[0-9a-f]{64}$/.test(asset)) out.add(asset);
    }
  }
  return [...out];
}

/** Adds the descriptions of copies just made to a document whose layers or pages refer to them. */
export function withComponentCopyAssets(doc: Document): Document {
  if (fresh.size === 0) return doc;
  let assets: Record<string, AssetInfo> | null = null;
  for (const hash of componentCopyHashes(doc)) {
    const info = fresh.get(hash);
    if (!info || doc.assets[hash]) continue;
    assets ??= { ...doc.assets };
    assets[hash] = info;
  }
  return assets ? { ...doc, assets } : doc;
}

// ------------------------------------------------------------------ raw deflate (fixed Huffman codes, LZ77)

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

function reverse(code: number, length: number): number {
  let out = 0;
  for (let i = 0; i < length; i++) {
    out = (out << 1) | (code & 1);
    code >>= 1;
  }
  return out;
}

/**
 * Raw deflate (RFC 1951) of some bytes, in one block with the fixed Huffman
 * codes: matches of 3 to 258 bytes up to 32 KiB back, found through hash
 * chains. JSON shrinks to a fifth or so; any inflater reads it.
 */
export function deflateRawSync(data: Uint8Array): Uint8Array {
  let out = new Uint8Array(Math.max(64, data.length >> 1));
  let at = 0;
  let bits = 0;
  let count = 0;
  const put = (value: number, length: number): void => {
    bits |= value << count;
    count += length;
    while (count >= 8) {
      if (at >= out.length) {
        const grown = new Uint8Array(out.length * 2);
        grown.set(out);
        out = grown;
      }
      out[at++] = bits & 255;
      bits >>>= 8;
      count -= 8;
    }
  };
  const literal = (value: number): void => {
    if (value < 144) put(reverse(0x30 + value, 8), 8);
    else if (value < 256) put(reverse(0x190 + value - 144, 9), 9);
    else if (value < 280) put(reverse(value - 256, 7), 7);
    else put(reverse(0xc0 + value - 280, 8), 8);
  };
  put(1, 1); // the last block
  put(1, 2); // fixed codes
  const WINDOW = 32768;
  const head = new Int32Array(1 << 15).fill(-1);
  const prev = new Int32Array(WINDOW);
  const hashAt = (i: number): number => (((data[i] as number) << 10) ^ ((data[i + 1] as number) << 5) ^ (data[i + 2] as number)) & 0x7fff;
  const insert = (i: number): void => {
    if (i + 2 >= data.length) return;
    const h = hashAt(i);
    prev[i & (WINDOW - 1)] = head[h] as number;
    head[h] = i;
  };
  let i = 0;
  while (i < data.length) {
    let bestLength = 0;
    let bestDistance = 0;
    if (i + 2 < data.length) {
      let candidate = head[hashAt(i)] as number;
      const limit = Math.min(258, data.length - i);
      for (let chain = 0; candidate >= 0 && i - candidate <= WINDOW && chain < 48; chain++) {
        if (data[candidate + bestLength] === data[i + bestLength]) {
          let length = 0;
          while (length < limit && data[candidate + length] === data[i + length]) length++;
          if (length > bestLength) {
            bestLength = length;
            bestDistance = i - candidate;
            if (length === limit) break;
          }
        }
        const next = prev[candidate & (WINDOW - 1)] as number;
        if (next >= candidate) break;
        candidate = next;
      }
    }
    if (bestLength >= 3) {
      let code = 0;
      while (code + 1 < LENGTH_BASE.length && (LENGTH_BASE[code + 1] as number) <= bestLength) code++;
      literal(257 + code);
      if ((LENGTH_EXTRA[code] as number) > 0) put(bestLength - (LENGTH_BASE[code] as number), LENGTH_EXTRA[code] as number);
      let dist = 0;
      while (dist + 1 < DIST_BASE.length && (DIST_BASE[dist + 1] as number) <= bestDistance) dist++;
      put(reverse(dist, 5), 5);
      if ((DIST_EXTRA[dist] as number) > 0) put(bestDistance - (DIST_BASE[dist] as number), DIST_EXTRA[dist] as number);
      for (let k = 0; k < bestLength; k++) insert(i + k);
      i += bestLength;
    } else {
      literal(data[i] as number);
      insert(i);
      i++;
    }
  }
  literal(256);
  if (count > 0) put(0, 8 - count);
  return out.slice(0, at);
}

// ------------------------------------------------------------------ SHA-256

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Lowercase hex SHA-256 of some bytes, worked out synchronously (assets.ts's `sha256Hex` is the platform's, and asynchronous). */
export function sha256HexSync(data: Uint8Array): string {
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const length = data.length;
  const padded = new Uint8Array(((length + 9 + 63) >> 6) << 6);
  padded.set(data);
  padded[length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(length / 0x20000000), false);
  view.setUint32(padded.length - 4, (length << 3) >>> 0, false);
  const w = new Uint32Array(64);
  for (let block = 0; block < padded.length; block += 64) {
    for (let t = 0; t < 16; t++) w[t] = view.getUint32(block + t * 4, false);
    for (let t = 16; t < 64; t++) {
      const a = w[t - 15] as number;
      const b = w[t - 2] as number;
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      w[t] = ((w[t - 16] as number) + s0 + (w[t - 7] as number) + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h as unknown as number[] as [number, number, number, number, number, number, number, number];
    for (let t = 0; t < 64; t++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + (K[t] as number) + (w[t] as number)) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = ((h[0] as number) + a) >>> 0;
    h[1] = ((h[1] as number) + b) >>> 0;
    h[2] = ((h[2] as number) + c) >>> 0;
    h[3] = ((h[3] as number) + d) >>> 0;
    h[4] = ((h[4] as number) + e) >>> 0;
    h[5] = ((h[5] as number) + f) >>> 0;
    h[6] = ((h[6] as number) + g) >>> 0;
    h[7] = ((h[7] as number) + hh) >>> 0;
  }
  return [...h].map((word) => word.toString(16).padStart(8, '0')).join('');
}
