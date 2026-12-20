import { GifWriter, type GifOptions } from './gifEncoder';
import type { GifWorkerReply, GifWorkerRequest } from './gif.worker';

/**
 * Writing a GIF from the export: in a worker where there are workers (the
 * quantising and compressing take far longer than painting), in place
 * otherwise (tests). At most a few frames wait for the worker at a time.
 */

export interface GifSink {
  addFrame(rgba: Uint8ClampedArray | Uint8Array, delay: number): Promise<void>;
  finish(): Promise<Uint8Array>;
  cancel(): void;
}

const MAX_WAITING = 3;

class WorkerGif implements GifSink {
  private sent = 0;
  private acknowledged = 0;
  private failure: Error | null = null;
  private waiters: (() => void)[] = [];
  private done: ((bytes: Uint8Array) => void) | null = null;
  private fail: ((error: Error) => void) | null = null;

  constructor(private readonly worker: Worker, options: GifOptions) {
    worker.onmessage = (event: MessageEvent<GifWorkerReply>) => {
      const reply = event.data;
      if (reply.type === 'frame') this.acknowledged++;
      else if (reply.type === 'done') this.done?.(reply.bytes);
      else this.failWith(new Error(reply.message));
      this.wake();
    };
    worker.onerror = (event) => {
      this.failWith(new Error(event.message || 'The GIF encoder stopped.'));
      this.wake();
    };
    this.post({ type: 'start', options });
  }

  private failWith(error: Error): void {
    this.failure = error;
    this.fail?.(error);
  }

  private wake(): void {
    const waiting = this.waiters;
    this.waiters = [];
    for (const wake of waiting) wake();
  }

  private post(message: GifWorkerRequest, transfer: Transferable[] = []): void {
    this.worker.postMessage(message, transfer);
  }

  async addFrame(rgba: Uint8ClampedArray | Uint8Array, delay: number): Promise<void> {
    while (!this.failure && this.sent - this.acknowledged >= MAX_WAITING) await new Promise<void>((resolve) => this.waiters.push(resolve));
    if (this.failure) throw this.failure;
    const copy = new Uint8Array(rgba).buffer;
    this.sent++;
    this.post({ type: 'frame', rgba: copy, delay }, [copy]);
  }

  finish(): Promise<Uint8Array> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise<Uint8Array>((resolve, reject) => {
      this.done = (bytes) => {
        this.worker.terminate();
        resolve(bytes);
      };
      this.fail = (error) => {
        this.worker.terminate();
        reject(error);
      };
      this.post({ type: 'finish' });
    });
  }

  cancel(): void {
    this.worker.terminate();
  }
}

class InlineGif implements GifSink {
  private readonly writer: GifWriter;
  constructor(options: GifOptions) {
    this.writer = new GifWriter(options);
  }
  async addFrame(rgba: Uint8ClampedArray | Uint8Array, delay: number): Promise<void> {
    this.writer.addFrame(new Uint8Array(rgba), delay);
  }
  async finish(): Promise<Uint8Array> {
    return this.writer.finish();
  }
  cancel(): void {}
}

/** A GIF being written: in a worker when possible. */
export function createGifSink(options: GifOptions, useWorker = typeof Worker !== 'undefined'): GifSink {
  if (useWorker) {
    try {
      const worker = new Worker(new URL('./gif.worker.ts', import.meta.url), { type: 'module' });
      return new WorkerGif(worker, options);
    } catch {
      // Fall through to writing it here.
    }
  }
  return new InlineGif(options);
}
