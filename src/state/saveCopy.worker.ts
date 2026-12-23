import type { DesignNode, Document, NodeId } from '../core';
import { exportFigBytes } from '../persistence/fig';
import { exportSketchBytes } from '../persistence/sketch';
import type { StoredAsset } from '../persistence/storage';

/**
 * Writes a large document as a `.fig` or `.sketch` file off the main thread,
 * so that the window goes on answering. The document comes a few layers at a
 * time (saveCopy.ts), and pictures and fonts are asked for when they are needed.
 */

export type CopyFormat = 'fig' | 'sketch';

export type CopyRequest =
  /** The document without its layers. */
  | { type: 'begin'; format: CopyFormat; rest: Document }
  | { type: 'nodes'; nodes: Record<NodeId, DesignNode> }
  | { type: 'write' }
  | { type: 'asset'; hash: string; asset: StoredAsset | null };

export type CopyReply =
  | { type: 'started' }
  /** Some layers have been taken: the next can come. */
  | { type: 'taken' }
  | { type: 'asset'; hash: string }
  | { type: 'done'; bytes: Uint8Array<ArrayBuffer>; notWritten: string[] }
  | { type: 'error'; message: string };

const reply = (message: CopyReply, transfer: Transferable[] = []): void => self.postMessage(message, { transfer });

let format: CopyFormat = 'fig';
let rest: Document | null = null;
const nodes: Record<NodeId, DesignNode> = {};
const asked = new Map<string, (asset: StoredAsset | null) => void>();

const loadAsset = (hash: string): Promise<StoredAsset | null> =>
  new Promise((resolve) => {
    asked.set(hash, resolve);
    reply({ type: 'asset', hash });
  });

async function write(doc: Document): Promise<void> {
  try {
    // This copy of the layers is given up as soon as it can be: putting the file together takes a great deal of memory too.
    const release = (): void => {
      for (const id in nodes) delete nodes[id];
    };
    const out = await (format === 'fig' ? exportFigBytes({ loadAsset }, doc, release) : exportSketchBytes({ loadAsset }, doc));
    // Handed over, not copied; a view of a larger buffer is cut out of it first.
    const whole = out.bytes.byteLength === out.bytes.buffer.byteLength && out.bytes.buffer instanceof ArrayBuffer;
    const bytes = (whole ? out.bytes : out.bytes.slice()) as Uint8Array<ArrayBuffer>;
    reply({ type: 'done', bytes, notWritten: out.notWritten }, [bytes.buffer]);
  } catch (error) {
    reply({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
}

self.onmessage = (event: MessageEvent<CopyRequest>) => {
  const request = event.data;
  if (request.type === 'begin') {
    ({ format, rest } = request);
    reply({ type: 'started' });
  } else if (request.type === 'nodes') {
    for (const id in request.nodes) nodes[id] = request.nodes[id] as DesignNode;
    reply({ type: 'taken' });
  } else if (request.type === 'write') {
    if (rest) void write({ ...rest, nodes });
  } else {
    asked.get(request.hash)?.(request.asset);
    asked.delete(request.hash);
  }
};
