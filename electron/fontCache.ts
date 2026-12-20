import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GOOGLE_FONTS_ORIGINS } from '../src/persistence/desktopContract.js';

/**
 * The desktop app's cache of Google Fonts files (and the CSS API's answers
 * that name them), in the user-data folder under `google-fonts/`, so a font
 * used once keeps working offline. Files are named by the SHA-256 of their
 * address; only addresses on the two Google Fonts hosts are accepted.
 */

/** The most one file may weigh. */
export const FONT_CACHE_MAX_BYTES = 32 * 1024 * 1024;

/** Whether an address may be cached: https on fonts.googleapis.com or fonts.gstatic.com, nothing else. */
export function cacheableFontUrl(url: unknown): url is string {
  if (typeof url !== 'string' || url.length > 4096) return false;
  return GOOGLE_FONTS_ORIGINS.some((origin) => url.startsWith(`${origin}/`));
}

const fileFor = (dir: string, url: string): string => join(dir, `${createHash('sha256').update(url).digest('hex')}.bin`);

/** A cached file, or null. */
export async function fontCacheGet(dir: string, url: unknown): Promise<Uint8Array | null> {
  if (!cacheableFontUrl(url)) return null;
  try {
    return new Uint8Array(await readFile(fileFor(dir, url)));
  } catch {
    return null;
  }
}

/** Keeps a file (written to a temporary name first, so a crash never leaves half a file). */
export async function fontCachePut(dir: string, url: unknown, bytes: unknown): Promise<void> {
  if (!cacheableFontUrl(url) || !(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > FONT_CACHE_MAX_BYTES) return;
  await mkdir(dir, { recursive: true });
  const target = fileFor(dir, url);
  const temporary = `${target}.${process.pid}.tmp`;
  await writeFile(temporary, bytes);
  await rename(temporary, target);
}
