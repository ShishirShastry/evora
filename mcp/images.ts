// Images the agent puts in a design: from a web address, a file in the
// workspace, or a data: URL. They are stored in the document by their
// SHA-256, as the editor stores the images a person places.

import { promises as fs } from 'node:fs';
import { bytesToBase64, sha256Hex, type AssetInfo, type Document } from '../src/core';
import { ToolError } from './specs.ts';

export interface ImageAsset {
  hash: string;
  info: AssetInfo;
  base64: string;
}

/** The natural size of a PNG, JPEG, GIF or WebP, read from its header. */
export function imageSize(bytes: Uint8Array): { mimeType: string; width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (at: number, n: number) => String.fromCharCode(...bytes.subarray(at, at + n));
  if (bytes.length > 24 && bytes[0] === 0x89 && ascii(1, 3) === 'PNG') return { mimeType: 'image/png', width: view.getUint32(16), height: view.getUint32(20) };
  if (bytes.length > 10 && ascii(0, 3) === 'GIF') return { mimeType: 'image/gif', width: view.getUint16(6, true), height: view.getUint16(8, true) };
  if (bytes.length > 30 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    const kind = ascii(12, 4);
    if (kind === 'VP8X') return { mimeType: 'image/webp', width: 1 + (view.getUint32(24, true) & 0xffffff), height: 1 + (view.getUint32(27, true) & 0xffffff) };
    if (kind === 'VP8L') {
      const b = view.getUint32(21, true);
      return { mimeType: 'image/webp', width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) };
    }
    if (kind === 'VP8 ') return { mimeType: 'image/webp', width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
  }
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) {
        at++;
        continue;
      }
      const marker = bytes[at + 1]!;
      const length = view.getUint16(at + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { mimeType: 'image/jpeg', height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
      }
      at += 2 + length;
    }
  }
  return null;
}

const MAX_BYTES = 25 * 1024 * 1024;

/** Reads an image from a web address, a data: URL or a file (resolved by `readFile`). */
export async function fetchImage(src: string, readFile: (file: string) => Promise<Uint8Array>): Promise<{ bytes: Uint8Array; name: string }> {
  if (src.startsWith('data:')) {
    const match = /^data:[^;,]*(;base64)?,(.*)$/s.exec(src);
    if (!match) throw new ToolError('That data: URL could not be read.');
    const bytes = match[1] ? Uint8Array.from(Buffer.from(match[2]!, 'base64')) : new TextEncoder().encode(decodeURIComponent(match[2]!));
    return { bytes, name: 'Image' };
  }
  if (/^https?:\/\//i.test(src)) {
    let response: Response;
    try {
      response = await fetch(src, { redirect: 'follow', signal: AbortSignal.timeout(20000) });
    } catch (error) {
      throw new ToolError(`The image at ${src} could not be downloaded: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!response.ok) throw new ToolError(`The image at ${src} could not be downloaded (HTTP ${response.status}).`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const name = decodeURIComponent(new URL(src).pathname.split('/').pop() || 'Image');
    return { bytes, name };
  }
  return { bytes: await readFile(src), name: src.split(/[\\/]/).pop() || 'Image' };
}

/** Turns image bytes into an asset of the document. */
export async function imageAsset(bytes: Uint8Array, name: string): Promise<ImageAsset> {
  if (bytes.length > MAX_BYTES) throw new ToolError(`"${name}" is larger than 25 MB.`);
  const size = imageSize(bytes);
  if (!size) throw new ToolError(`"${name}" is not a PNG, JPEG, GIF or WebP image.`);
  const hash = await sha256Hex(bytes);
  return { hash, base64: bytesToBase64(bytes), info: { mimeType: size.mimeType, width: size.width, height: size.height, name: name.replace(/\.[a-z0-9]+$/i, '') || 'Image' } };
}

export function addAsset(doc: Document, asset: ImageAsset): Document {
  if (doc.assets[asset.hash]) return doc;
  return { ...doc, assets: { ...doc.assets, [asset.hash]: asset.info } };
}

/** Reads a file for an image source, from the workspace only. */
export function workspaceReader(resolve: (file: string) => string): (file: string) => Promise<Uint8Array> {
  return async (file) => {
    const abs = resolve(file);
    try {
      return new Uint8Array(await fs.readFile(abs));
    } catch {
      throw new ToolError(`There is no image at "${file}" in the workspace.`);
    }
  };
}
