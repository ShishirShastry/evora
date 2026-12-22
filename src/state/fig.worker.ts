import { FigError, type Document } from '../core';
import { createCanvasMeasurer } from '../engine/text/measure';
import { bundledFontFaces } from '../engine/text/bundledFont';
import { soon } from '../engine/text/fonts';
import { googleFontAssetsFor } from '../engine/text/googleFontSync';
import { registerEmbeddedFonts } from '../engine/text/localFonts';
import { prepareShaping } from '../engine/text/shaping';
import { importFigBytes } from '../persistence/fig';
import { IndexedDbStorage } from '../persistence/indexedDbStorage';

/**
 * Reads a large `.fig` file off the main thread, so that the window goes on
 * answering, and stores it from here: handing the document over would hold
 * the window up again.
 */

export interface FigWorkerRequest {
  bytes: Uint8Array;
  fileName: string;
  /** The name of the database the window keeps its files in. */
  database: string;
  /** Whether Google Fonts may be fetched, and the families they are not needed for. */
  googleFonts: boolean;
  installed: readonly string[];
}

export type FigWorkerReply =
  | { type: 'started' }
  | { type: 'done'; id: string; notConverted: string[]; hasGrids: boolean }
  | { type: 'error'; message: string; fig: boolean };

const reply = (message: FigWorkerReply): void => self.postMessage(message);

self.onmessage = async (event: MessageEvent<FigWorkerRequest>) => {
  reply({ type: 'started' });
  const { bytes, fileName, database, googleFonts, installed } = event.data;
  try {
    // A worker has none of the page's fonts: the one that ships with the application is loaded here, its Latin files before anything is measured.
    const fonts = (self as unknown as { fonts?: FontFaceSet }).fonts;
    if (fonts) {
      const faces = bundledFontFaces();
      for (const { face } of faces) fonts.add(face);
      await Promise.allSettled(faces.filter((each) => each.script === 'latin').map((each) => each.face.load()));
    }
    const ctx = new OffscreenCanvas(1, 1).getContext('2d');
    const storage = new IndexedDbStorage(indexedDB, database);
    const { id, notConverted, hasGrids } = await importFigBytes(storage, bytes, fileName, ctx ? createCanvasMeasurer(ctx) : undefined, async (doc) => {
      // Its fonts are here before its text is measured, so that the file need not be laid out again when it is open.
      let added: Document['assets'] = {};
      const prepare = async (): Promise<void> => {
        if (googleFonts) added = await googleFontAssetsFor(doc, { saveAsset: (hash, asset) => storage.saveAsset(hash, asset), installed, online: true });
        await registerEmbeddedFonts({ assets: { ...doc.assets, ...added } }, storage);
        await prepareShaping(doc);
      };
      await soon(prepare(), 20_000);
      return added;
    });
    reply({ type: 'done', id, notConverted, hasGrids });
  } catch (error) {
    reply({ type: 'error', message: error instanceof Error ? error.message : String(error), fig: error instanceof FigError });
  }
};
