import { FigError, type TextMeasurer } from '../core';
import { googleFontsEnabled } from '../engine/text/googleFonts';
import { installedFonts } from '../engine/text/localFonts';
import { importFigBytes } from '../persistence/fig';
import type { FigWorkerReply, FigWorkerRequest } from './fig.worker';
import { IndexedDbStorage } from '../persistence/indexedDbStorage';
import { hideLayoutGridsAtFirst } from '../persistence/session';
import type { DocumentStorage } from '../persistence/storage';
import { makeRoomToRead } from './room';

/** From this size on, in bytes, a `.fig` file is read in a worker: it can take a minute, and the window would not answer meanwhile. */
export const LARGE_FIG = 1_000_000;

/** Reads a `.fig` file in a worker, which stores it. Null when no worker could be started. */
function importInWorker(database: string, bytes: Uint8Array, fileName: string): Promise<{ id: string; notConverted: string[] } | null> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./fig.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      resolve(null);
      return;
    }
    let started = false;
    worker.onmessage = (event: MessageEvent<FigWorkerReply>) => {
      const reply = event.data;
      if (reply.type === 'started') {
        started = true;
        return;
      }
      worker.terminate();
      // Whether a file's layout grids are shown is kept where a worker cannot write.
      if (reply.type === 'done' && reply.hasGrids) hideLayoutGridsAtFirst(reply.id);
      if (reply.type === 'done') resolve({ id: reply.id, notConverted: reply.notConverted });
      else reject(reply.fig ? new FigError(reply.message) : new Error(reply.message));
    };
    worker.onerror = (event) => {
      event.preventDefault();
      worker.terminate();
      if (started) reject(new Error(event.message || 'The file could not be read.'));
      else resolve(null);
    };
    worker.postMessage({ bytes, fileName, database, googleFonts: googleFontsEnabled(), installed: installedFonts() ?? [] } satisfies FigWorkerRequest);
  });
}

/** `importFigBytes`, in a worker when the file is large and there can be one. */
export async function importFigFile(storage: DocumentStorage, bytes: Uint8Array, fileName: string, measurer?: TextMeasurer): Promise<{ id: string; notConverted: string[] }> {
  if (bytes.length >= LARGE_FIG && storage instanceof IndexedDbStorage && typeof Worker !== 'undefined') {
    await makeRoomToRead();
    const read = await importInWorker(storage.name, bytes, fileName);
    if (read) return read;
  }
  return importFigBytes(storage, bytes, fileName, measurer);
}
