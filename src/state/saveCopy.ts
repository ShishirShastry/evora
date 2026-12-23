import { idsOf, type DesignNode, type Document, type NodeId } from '../core';
import { exportFigBytes } from '../persistence/fig';
import { exportSketchBytes } from '../persistence/sketch';
import type { DocumentStorage } from '../persistence/storage';
import { holdsDocument } from './room';
import type { CopyFormat, CopyReply, CopyRequest } from './saveCopy.worker';

/** From this many layers on, a copy in another format is written in a worker: it can take many seconds, and the window would not answer meanwhile. */
const LARGE_COPY = 5000;
/** How long handing over some layers may hold the window up, in milliseconds. How many that is, is found out on the way. */
const TURN = 8;
const FIRST_PIECE = 100;
const LARGEST_PIECE = 4000;

export interface SavedCopy {
  bytes: Uint8Array;
  notWritten: string[];
}

type Assets = Pick<DocumentStorage, 'loadAsset'>;

const underWay = new Set<Promise<unknown>>();
const listeners = new Set<() => void>();

/** Calls back when the first copy begins to be saved, and when the last one is. Returns what stops it. */
export function onCopiesChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Counts something as a copy being saved, until it settles. */
export function savingCopy<T>(work: Promise<T>): Promise<T> {
  const tell = (): void => {
    for (const listener of listeners) listener();
  };
  const over = (): void => {
    underWay.delete(work);
    if (underWay.size === 0) tell();
  };
  underWay.add(work);
  if (underWay.size === 1) tell();
  work.then(over, over);
  return work;
}

/** Whether a copy is being saved in the background: leaving now would lose it. */
export function copiesUnderWay(): boolean {
  return underWay.size > 0;
}

/** Resolves once no copy is being saved any more, whether it worked or not. */
export async function copiesSaved(): Promise<void> {
  while (underWay.size > 0) await Promise.allSettled(underWay);
}

/**
 * Has a worker write the document. It is given over a few layers at a time:
 * all at once would hold the window up as long as writing the file does. The
 * layers of a document never change (an edit makes another document), so
 * edits made meanwhile do not get into the copy, and the document need not be
 * stored. Null when no worker could be started.
 */
function writeInWorker(format: CopyFormat, assets: Assets, doc: Document): Promise<SavedCopy | null> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./saveCopy.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      resolve(null);
      return;
    }
    let started = false;
    const fail = (error: unknown): void => {
      worker.terminate();
      if (started) reject(error instanceof Error ? error : new Error(String(error)));
      else resolve(null);
    };
    const send = (message: CopyRequest): void => worker.postMessage(message);

    const ids = idsOf(doc.nodes);
    let at = 0;
    let size = FIRST_PIECE;
    const sendNodes = (): void => {
      if (at >= ids.length) {
        send({ type: 'write' });
        return;
      }
      const from = performance.now();
      const nodes: Record<NodeId, DesignNode> = {};
      const end = Math.min(ids.length, at + size);
      for (; at < end; at++) nodes[ids[at] as NodeId] = doc.nodes[ids[at] as NodeId] as DesignNode;
      send({ type: 'nodes', nodes });
      const took = performance.now() - from;
      size = Math.max(1, Math.min(LARGEST_PIECE, Math.round(size * Math.min(2, TURN / Math.max(took, 0.1)))));
    };

    worker.onmessage = (event: MessageEvent<CopyReply>) => {
      const reply = event.data;
      try {
        if (reply.type === 'started') {
          started = true;
          sendNodes();
        } else if (reply.type === 'taken') sendNodes();
        else if (reply.type === 'asset') {
          const { hash } = reply;
          assets.loadAsset(hash).then((asset) => send({ type: 'asset', hash, asset })).catch(fail);
        } else {
          worker.terminate();
          if (reply.type === 'done') resolve({ bytes: reply.bytes, notWritten: reply.notWritten });
          else reject(new Error(reply.message));
        }
      } catch (error) {
        fail(error);
      }
    };
    worker.onmessageerror = () => fail('The file could not be written.');
    worker.onerror = (event) => {
      event.preventDefault();
      fail(event.message || 'The file could not be written.');
    };
    try {
      send({ type: 'begin', format, rest: { ...doc, nodes: {} } });
    } catch (error) {
      fail(error);
    }
  });
}

/** A document as a `.fig` or `.sketch` file, written in a worker when it is large and there can be one. */
export function writeCopy(format: CopyFormat, assets: Assets, doc: Document): Promise<SavedCopy> {
  const here = (): Promise<SavedCopy> => (format === 'fig' ? exportFigBytes : exportSketchBytes)(assets, doc);
  if (typeof Worker === 'undefined' || idsOf(doc.nodes).length < LARGE_COPY) return here();
  return savingCopy(holdsDocument(writeInWorker(format, assets, doc).then((written) => written ?? here())));
}
