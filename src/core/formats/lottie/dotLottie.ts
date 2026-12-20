import { readZip, writeZip, type ZipEntry } from '../../files/zip';
import { FormatImportError } from '../common';

/**
 * dotLottie (.lottie): a ZIP archive holding one or more Lottie animations
 * and their pictures. Version 1 keeps them in `animations/` and `images/`
 * with a `manifest.json`; version 2 in `a/` and `i/`. Both are read; version 1
 * (which every player reads) is written, with pictures inside the JSON.
 */

export interface DotLottieContent {
  /** The first (or active) animation, parsed. */
  animation: unknown;
  /** The name of every animation in the archive. */
  animations: string[];
  /** A file of the archive by its path ("images/img_0.png"). */
  file(path: string): Uint8Array | null;
}

export async function readDotLottie(bytes: Uint8Array, inflateRaw: (bytes: Uint8Array, limit?: number) => Promise<Uint8Array>): Promise<DotLottieContent> {
  let entries: ZipEntry[];
  try {
    entries = await readZip(bytes, inflateRaw, 512 * 2 ** 20);
  } catch (error) {
    throw new FormatImportError(`This .lottie file could not be opened. ${error instanceof Error ? error.message : ''}`.trim());
  }
  const byName = new Map(entries.map((entry) => [entry.name.replace(/^\.?\//, ''), entry.bytes]));
  const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
  let manifest: { activeAnimationId?: string; animations?: { id?: string }[]; initial?: { animation?: string } } = {};
  const manifestBytes = byName.get('manifest.json');
  if (manifestBytes) {
    try {
      manifest = JSON.parse(text(manifestBytes));
    } catch {
      manifest = {};
    }
  }
  const animationFiles = [...byName.keys()].filter((name) => /^(animations|a)\/[^/]+\.json$/i.test(name));
  if (animationFiles.length === 0) throw new FormatImportError('This .lottie file holds no animation.');
  const wanted = manifest.activeAnimationId ?? manifest.initial?.animation ?? manifest.animations?.[0]?.id;
  const chosen = (wanted && animationFiles.find((name) => name.replace(/^.*\//, '').replace(/\.json$/i, '') === wanted)) || (animationFiles[0] as string);
  let animation: unknown;
  try {
    animation = JSON.parse(text(byName.get(chosen) as Uint8Array));
  } catch {
    throw new FormatImportError('The animation in this .lottie file is not valid JSON.');
  }
  return {
    animation,
    animations: animationFiles.map((name) => name.replace(/^.*\//, '').replace(/\.json$/i, '')),
    file: (path) => {
      const clean = path.replace(/^\.?\//, '');
      return byName.get(clean) ?? byName.get(`images/${clean.replace(/^.*\//, '')}`) ?? byName.get(`i/${clean.replace(/^.*\//, '')}`) ?? null;
    },
  };
}

/** One Lottie animation (pictures inside it) as a version 1 .lottie archive. */
export function writeDotLottie(animation: unknown, id = 'animation'): Uint8Array {
  const safe = id.replace(/[^\w-]+/g, '_') || 'animation';
  const manifest = { version: '1.0', generator: 'Evora', author: '', revision: 1, activeAnimationId: safe, animations: [{ id: safe, speed: 1, loop: true, direction: 1, playMode: 'normal' }] };
  const encode = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));
  return writeZip([
    { name: 'manifest.json', bytes: encode(manifest) },
    { name: `animations/${safe}.json`, bytes: encode(animation) },
  ]);
}
