import type { VideoSettings } from '../document/schema';
import { DEFAULT_VIDEO_SETTINGS, sniffVideoType } from '../media/media';
import type { KiwiObject, KiwiValue } from './kiwi';
import { toHex } from './sha1';

/**
 * Video fills in `.fig` files. Figma keeps a video paint's still in
 * `imageThumbnail` and the video itself in `video` (a hash naming a file of
 * the archive, under `videos/` or `images/`, or a blob of the message);
 * `videoPlayback` says whether it plays by itself, loops and is muted.
 */

const obj = (value: KiwiValue | undefined): KiwiObject => (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array) ? (value as KiwiObject) : {});

/** The video of a Figma video paint, hashed as this application keeps assets, or null when the file does not hold it. */
export async function figVideoFor(
  paint: KiwiObject,
  zipped: ReadonlyMap<string, Uint8Array>,
  blobs: readonly Uint8Array[],
  sha256Hex: (bytes: Uint8Array) => Promise<string>,
): Promise<{ hash: string; mimeType: string; bytes: Uint8Array } | null> {
  const video = obj(paint.video);
  const key = video.hash instanceof Uint8Array ? toHex(video.hash) : '';
  const blob = typeof video.dataBlob === 'number' ? video.dataBlob : -1;
  const bytes = (key ? (zipped.get(`videos/${key}`) ?? zipped.get(`images/${key}`)) : undefined) ?? (blob >= 0 ? blobs[blob] : undefined);
  const mimeType = bytes ? sniffVideoType(bytes) : null;
  if (!bytes || !mimeType) return null;
  return { hash: await sha256Hex(bytes), mimeType, bytes };
}

/** How a Figma video paint plays. Missing settings are Figma's defaults: autoplay, loop, muted. */
export function figVideoPlayback(paint: KiwiObject): Omit<VideoSettings, 'hash'> {
  const playback = obj(paint.videoPlayback);
  return {
    autoplay: playback.autoplay !== false,
    loop: playback.mediaLoop !== false && playback.loop !== false,
    muted: playback.muted !== false,
    controls: DEFAULT_VIDEO_SETTINGS.controls,
  };
}
