import { GifWriter, type GifOptions } from './gifEncoder';

/**
 * The GIF encoder off the main thread: the export sends the frames' pixels
 * as they are painted, and gets the file back at the end.
 */

export type GifWorkerRequest =
  | { type: 'start'; options: GifOptions }
  | { type: 'frame'; rgba: ArrayBuffer; delay: number }
  | { type: 'finish' };

export type GifWorkerReply = { type: 'frame'; frames: number } | { type: 'done'; bytes: Uint8Array } | { type: 'error'; message: string };

let writer: GifWriter | null = null;

self.onmessage = (event: MessageEvent<GifWorkerRequest>) => {
  const message = event.data;
  try {
    if (message.type === 'start') writer = new GifWriter(message.options);
    else if (message.type === 'frame') {
      if (!writer) throw new Error('Not started.');
      writer.addFrame(new Uint8Array(message.rgba), message.delay);
      self.postMessage({ type: 'frame', frames: writer.frames } satisfies GifWorkerReply);
    } else if (message.type === 'finish') {
      if (!writer) throw new Error('Not started.');
      const bytes = writer.finish();
      writer = null;
      self.postMessage({ type: 'done', bytes } satisfies GifWorkerReply, { transfer: [bytes.buffer] });
    }
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) } satisfies GifWorkerReply);
  }
};
