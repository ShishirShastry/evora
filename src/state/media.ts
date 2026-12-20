import { nameFromFile, sha256Hex, videoPaint, videoTypeOf, type AssetInfo, type NodeId, type Point } from '../core';
import type { ImageCache } from '../engine/images/imageCache';
import type { PosterCapture } from '../engine/media/poster';
import type { DocumentStorage } from '../persistence/storage';
import type { EditorStore } from './editorStore';
import { placeImages, type ImageFile, type ImportedImage } from './images';

/** A placed video: its file and its poster frame, both stored as assets. */
export interface ImportedVideo {
  video: ImportedImage;
  poster: ImportedImage;
}

/** Whether a file is a video that can be placed (MP4, WebM, MOV). */
export function isVideoFile(file: Pick<ImageFile, 'name' | 'type'>): boolean {
  return videoTypeOf(file) !== null;
}

/**
 * Turns video files into assets: each is hashed and stored, and its first
 * frame taken (which proves the browser can play it) and stored as a PNG,
 * the poster shown on the canvas and in exports. Files that cannot be
 * played are skipped and counted in `failed`.
 */
export async function importVideoFiles(
  storage: DocumentStorage,
  images: ImageCache,
  files: readonly ImageFile[],
  capture: PosterCapture,
): Promise<{ imported: ImportedVideo[]; failed: number }> {
  const imported: ImportedVideo[] = [];
  let failed = 0;
  for (const file of files) {
    const mimeType = videoTypeOf(file);
    if (!mimeType) {
      failed++;
      continue;
    }
    try {
      const bytes = await file.arrayBuffer();
      const poster = await capture(bytes, mimeType);
      const hash = await sha256Hex(bytes);
      const posterHash = await sha256Hex(poster.png);
      await images.put(posterHash, { mimeType: 'image/png', bytes: poster.png });
      await storage.saveAsset(posterHash, { mimeType: 'image/png', bytes: poster.png });
      await storage.saveAsset(hash, { mimeType, bytes });
      const name = file.name;
      const size = { width: poster.width, height: poster.height };
      const videoInfo: AssetInfo = { mimeType, ...size, name, ...(poster.duration > 0 ? { duration: poster.duration } : {}) };
      imported.push({ video: { hash, info: videoInfo }, poster: { hash: posterHash, info: { mimeType: 'image/png', ...size, name: `${nameFromFile(name)} (poster).png` } } });
    } catch {
      failed++;
    }
  }
  return { imported, failed };
}

/**
 * Places imported videos like images: rectangles with a video fill, at the
 * video's size unless that would not fit in the view, in the frame they land
 * on. One undo step.
 */
export function placeVideos(store: EditorStore, imported: readonly ImportedVideo[], at?: Point): NodeId[] {
  if (imported.length === 0) return [];
  const videos = new Map(imported.map((entry) => [entry.poster.hash, entry.video]));
  store.getState().addAssets(Object.fromEntries(imported.map((entry) => [entry.video.hash, entry.video.info])));
  return placeImages(
    store,
    imported.map((entry) => ({ ...entry.poster, info: { ...entry.poster.info, name: entry.video.info.name } })),
    at,
    (image) => videoPaint(image.hash, videos.get(image.hash)?.hash ?? image.hash),
    imported.length === 1 ? 'Place video' : 'Place videos',
  );
}
