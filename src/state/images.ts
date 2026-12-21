import {
  addLayer,
  containerAt,
  placeInFlow,
  imagePaint,
  gifAssetExtras,
  isImageMimeType,
  nameFromFile,
  placementInParent,
  PDF_PAGE_GAP,
  placePdf,
  placeSvg,
  sha256Hex,
  type ImportedPdf,
  type AssetInfo,
  type ImportedSvg,
  type NodeId,
  type Paint,
  type Point,
} from '../core';
import type { ImageCache } from '../engine/images/imageCache';
import { visibleRect } from '../engine/viewport';
import type { DocumentStorage } from '../persistence/storage';
import type { EditorStore } from './editorStore';

export interface ImportedImage {
  hash: string;
  info: AssetInfo;
}

/** A file as far as importing cares: the browser's File satisfies this, and so can a test. */
export interface ImageFile {
  name: string;
  type: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

const EXTENSION_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
};

/** The image type of a file, from its declared type or, failing that, its extension. Null if it is not an image we place. */
export function imageTypeOf(file: Pick<ImageFile, 'name' | 'type'>): string | null {
  if (isImageMimeType(file.type)) return file.type;
  const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase();
  return (extension && EXTENSION_TYPES[extension]) || null;
}

/**
 * Turns image files into assets: each is hashed, decoded (which proves it
 * really is an image and gives its size) and stored. Files that are not
 * images, or that cannot be decoded, are skipped and counted in `failed`.
 */
export async function importImageFiles(
  storage: DocumentStorage,
  images: ImageCache,
  files: readonly ImageFile[],
): Promise<{ imported: ImportedImage[]; failed: number }> {
  const imported: ImportedImage[] = [];
  let failed = 0;
  for (const file of files) {
    const mimeType = imageTypeOf(file);
    if (!mimeType) {
      failed++;
      continue;
    }
    try {
      const bytes = await file.arrayBuffer();
      const hash = await sha256Hex(bytes);
      const decoded = await images.put(hash, { mimeType, bytes });
      await storage.saveAsset(hash, { mimeType, bytes });
      imported.push({ hash, info: { mimeType, width: decoded.width, height: decoded.height, name: file.name, ...gifAssetExtras(mimeType, new Uint8Array(bytes)) } });
    } catch {
      failed++;
    }
  }
  return { imported, failed };
}

/**
 * Puts what was read from an SVG file on the current page as layers that
 * can be edited, in a frame of the drawing's size centred on `at` (page
 * space) or on the middle of the view. One undo step. Returns the frame.
 */
export function placeSvgLayers(store: EditorStore, imported: ImportedSvg, name: string, at?: Point): NodeId | null {
  const state = store.getState();
  const view = visibleRect(state.viewport, state.canvasSize);
  const hasView = state.canvasSize.width > 0 && state.canvasSize.height > 0;
  const center = at ?? (hasView ? { x: view.x + view.width / 2, y: view.y + view.height / 2 } : { x: 0, y: 0 });
  let frameId: NodeId | null = null;
  store.getState().apply('Import SVG', (doc) => {
    const placed = placeSvg(doc, state.pageId, imported, name, { x: center.x - imported.width / 2, y: center.y - imported.height / 2 });
    frameId = placed.id;
    return placed.doc;
  });
  if (frameId !== null) store.getState().setSelection([frameId]);
  return frameId;
}

/**
 * Puts the pages read from a PDF file on the current page, one frame a page
 * side by side, the first one's corner at `at` (page space) or the row centred
 * on the middle of the view. The pictures' bytes must already be stored (and
 * given to the image cache). One undo step. Returns the frames, selected.
 */
export function placePdfPages(store: EditorStore, imported: ImportedPdf, name: string, at?: Point): NodeId[] {
  const state = store.getState();
  const view = visibleRect(state.viewport, state.canvasSize);
  const hasView = state.canvasSize.width > 0 && state.canvasSize.height > 0;
  const centre = hasView ? { x: view.x + view.width / 2, y: view.y + view.height / 2 } : { x: 0, y: 0 };
  const rowWidth = imported.pages.reduce((sum, page) => sum + page.width, 0) + Math.max(0, imported.pages.length - 1) * PDF_PAGE_GAP;
  const rowHeight = Math.max(0, ...imported.pages.map((page) => page.height));
  const corner = at ?? { x: Math.round(centre.x - rowWidth / 2), y: Math.round(centre.y - rowHeight / 2) };
  let ids: NodeId[] = [];
  store.getState().apply(imported.pages.length === 1 ? 'Import PDF' : `Import PDF (${imported.pages.length} pages)`, (doc) => {
    const placed = placePdf(doc, state.pageId, imported, name, corner);
    ids = placed.ids;
    return placed.doc;
  });
  if (ids.length > 0) store.getState().setSelection(ids);
  return ids;
}

/**
 * Places imported images on the current page as rectangles with an image
 * fill, one undo step for all of them. They are centred on `at` (page space)
 * or on the middle of the view, at their natural size unless that would not
 * fit in the view, and go inside a frame if they land on one.
 */
export function placeImages(store: EditorStore, imported: readonly ImportedImage[], at?: Point, paintFor: (image: ImportedImage) => Paint = (image) => imagePaint(image.hash), undoName?: string): NodeId[] {
  if (imported.length === 0) return [];
  const state = store.getState();
  const assets: Record<string, AssetInfo> = {};
  for (const image of imported) assets[image.hash] = image.info;
  state.addAssets(assets);

  const view = visibleRect(state.viewport, state.canvasSize);
  const hasView = state.canvasSize.width > 0 && state.canvasSize.height > 0;
  const center = at ?? (hasView ? { x: view.x + view.width / 2, y: view.y + view.height / 2 } : { x: 0, y: 0 });
  const created: NodeId[] = [];

  store.getState().apply(undoName ?? (imported.length === 1 ? 'Place image' : 'Place images'), (doc) => {
    let next = doc;
    imported.forEach((image, index) => {
      let { width, height } = image.info;
      if (hasView) {
        // Never larger than most of what the user can see right now.
        const fit = Math.min(1, (view.width * 0.8) / width, (view.height * 0.8) / height);
        width = Math.max(1, Math.round(width * fit));
        height = Math.max(1, Math.round(height * fit));
      }
      // Several images are fanned out so that none hides another completely.
      const middle = { x: center.x + index * 24, y: center.y + index * 24 };
      const parentId = containerAt(next, state.pageId, middle);
      const placed = placementInParent(next, parentId, middle, width, height, 0);
      const out = addLayer(next, 'RECTANGLE', parentId, {
        name: nameFromFile(image.info.name),
        x: Math.round(placed.x),
        y: Math.round(placed.y),
        rotation: placed.rotation,
        width,
        height,
        fills: [paintFor(image)],
      });
      // On a frame that lays out its children it takes the place in the row or column that it was dropped over.
      next = placeInFlow(out.doc, [out.id], middle);
      created.push(out.id);
    });
    return next;
  });
  store.getState().setSelection(created);
  return created;
}
