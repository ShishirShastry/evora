import { useEffect, useState } from 'react';
import { getPages, isLayer, rgbCss, type Document } from '../../core';
import { deviceThumbnails, onThumbnailChange, thumbnailChanged, type ThumbnailStore } from '../../persistence/thumbnails';
import type { EditorStore } from '../../state/editorStore';
import { renderCover } from '../community/cover';

/** The width of a file thumbnail, in pixels. */
export const THUMBNAIL_WIDTH = 400;
/** Its height: a card's picture is 16 by 10. */
export const THUMBNAIL_HEIGHT = 250;
/** How long the file must be still before its thumbnail is drawn again, and how often at most. */
export const THUMBNAIL_IDLE_MS = 5000;
export const THUMBNAIL_MIN_INTERVAL_MS = 30_000;

/**
 * A file's thumbnail over its card's placeholder, once there is one on this
 * device. The placeholder (the coloured initial) stays underneath, so a file
 * without a thumbnail looks as before.
 */
export function ThumbnailImage({ id, store = deviceThumbnails() }: { id: string; store?: ThumbnailStore }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const read = (): void => {
      void store.get(id).then(
        (record) => live && setUrl(record?.url ?? null),
        () => undefined,
      );
    };
    read();
    const stop = onThumbnailChange((changed) => {
      if (changed === id) read();
    });
    return () => {
      live = false;
      stop();
    };
  }, [id, store]);
  if (!url) return null;
  return <img src={url} alt="" className="absolute inset-0 h-full w-full bg-field object-contain" draggable={false} data-thumbnail={id} />;
}

function toDataUrl(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/png;base64,${btoa(binary)}`;
}

export type ThumbnailRenderer = (doc: Document, nodeId: string | null) => Promise<Uint8Array | null>;

/**
 * Keeps a file's thumbnail up to date while it is open: drawn a few seconds
 * after the last change (at most every 30 s), from the chosen frame when one
 * was set, else the first page.
 */
export function startThumbnailWriter(
  editor: EditorStore,
  fileId: string,
  render: ThumbnailRenderer,
  store: ThumbnailStore = deviceThumbnails(),
  timing: { idleMs: number; minIntervalMs: number; now: () => number } = { idleMs: THUMBNAIL_IDLE_MS, minIntervalMs: THUMBNAIL_MIN_INTERVAL_MS, now: Date.now },
): { stop(): void; draw(): Promise<void> } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastDrawn = -Infinity;
  let stopped = false;
  const draw = async (): Promise<void> => {
    timer = null;
    lastDrawn = timing.now();
    const held = await store.get(fileId).catch(() => null);
    const doc = editor.getState().doc;
    const nodeId = held?.nodeId && isLayer(doc.nodes[held.nodeId]) ? held.nodeId : null;
    const bytes = await render(doc, nodeId).catch(() => null);
    if (!bytes || stopped) return;
    await store.put({ id: fileId, url: toDataUrl(bytes), nodeId, updatedAt: new Date(timing.now()).toISOString() });
    thumbnailChanged(fileId);
  };
  const schedule = (): void => {
    if (timer !== null || stopped) return;
    const wait = Math.max(timing.idleMs, lastDrawn + timing.minIntervalMs - timing.now());
    timer = setTimeout(() => void draw(), wait);
  };
  const unsubscribe = editor.subscribe((state, previous) => {
    if (state.doc !== previous.doc) schedule();
  });
  // A file opened without a thumbnail gets one soon.
  void store.get(fileId).then((held) => {
    if (!held?.url) schedule();
  }, () => undefined);
  return {
    stop() {
      stopped = true;
      unsubscribe();
      if (timer !== null) clearTimeout(timer);
    },
    draw,
  };
}

/** "Set as thumbnail": the selected frame becomes the file's thumbnail (null goes back to the first page). */
export async function setThumbnailFrame(fileId: string, nodeId: string | null, writer: { draw(): Promise<void> } | null, store: ThumbnailStore = deviceThumbnails()): Promise<void> {
  const held = await store.get(fileId).catch(() => null);
  await store.put({ id: fileId, url: held?.url ?? '', nodeId, updatedAt: new Date().toISOString() });
  await writer?.draw();
}

/** The colour of the first page's canvas, as the picture has it. */
function pageColor(doc: Document): string {
  const page = getPages(doc).find((candidate) => !candidate.library) ?? getPages(doc)[0];
  return page ? rgbCss(page.backgroundColor) : 'transparent';
}

/** Where a picture goes on a card: all of it, in the middle, never larger than it is. */
export function placeOnCard(width: number, height: number): { x: number; y: number; width: number; height: number } {
  const scale = Math.min(1, THUMBNAIL_WIDTH / width, THUMBNAIL_HEIGHT / height);
  const w = width * scale;
  const h = height * scale;
  return { x: (THUMBNAIL_WIDTH - w) / 2, y: (THUMBNAIL_HEIGHT - h) / 2, width: w, height: h };
}

/** The whole picture on a card's shape, with the page's colour around it. */
async function fitToCard(picture: Uint8Array, color: string): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(new Blob([picture as BlobPart], { type: 'image/png' }));
  const canvas = document.createElement('canvas');
  canvas.width = THUMBNAIL_WIDTH;
  canvas.height = THUMBNAIL_HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) return picture;
  context.fillStyle = color;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  const at = placeOnCard(bitmap.width, bitmap.height);
  context.drawImage(bitmap, at.x, at.y, at.width, at.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : picture;
}

/** Gives a copy of a file the picture of the file it was made from, until it has one of its own. */
export async function copyThumbnail(from: string, to: string, store: ThumbnailStore = deviceThumbnails()): Promise<void> {
  const held = await store.get(from).catch(() => null);
  if (!held?.url) return;
  await store.put({ ...held, id: to }).catch(() => undefined);
  thumbnailChanged(to);
}

/** The renderer the editor uses: the app's own PNG export, as for Community covers. */
export function exportRenderer(loadAsset: (hash: string) => Promise<{ mimeType: string; bytes: ArrayBuffer } | null>): ThumbnailRenderer {
  return async (doc, nodeId) => {
    const picture = await renderCover(doc, loadAsset, { nodeId, width: THUMBNAIL_WIDTH });
    return picture && fitToCard(picture, pageColor(doc)).catch(() => picture);
  };
}
