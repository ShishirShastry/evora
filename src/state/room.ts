import { collectLetGo } from '../engine/perf/collect';

/**
 * Room for reading a very large file. A window and the worker that reads the file share about 4 GB, and reading one of
 * 300,000 layers takes most of that. So whatever holds another large document is waited for first.
 */

const holding = new Set<Promise<unknown>>();
/** The longest that work is waited for, in milliseconds. */
const LONGEST_WAIT = 60_000;

/** Work that goes on after its file was closed and holds the document meanwhile (packing a version of it). */
export function holdsDocument<T>(work: Promise<T>): Promise<T> {
  const done = work.then(
    () => undefined,
    () => undefined,
  );
  holding.add(done);
  void done.then(() => holding.delete(done));
  return work;
}

let leave: (() => Promise<void>) | null = null;
/** Sets what puts the file in view in the background when it is large, and resolves once it is let go. */
export function setLeaveLargeFile(callback: (() => Promise<void>) | null): void {
  leave = callback;
}

export async function makeRoomToRead(): Promise<void> {
  await leave?.();
  if (holding.size > 0) await Promise.race([Promise.all(holding), new Promise((resolve) => setTimeout(resolve, LONGEST_WAIT))]);
  await collectLetGo();
}
