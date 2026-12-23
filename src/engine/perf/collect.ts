/**
 * Asks for the memory of what was just let go of. A browser collects it when it sees fit, which can be much later than
 * the next very large file needs it: 3 GB of a closed file were seen to stay until then. Only the desktop app lets a
 * page ask (`--expose-gc` in electron/main.ts); elsewhere this does nothing.
 */
export async function collectLetGo(): Promise<void> {
  const collect = (globalThis as { gc?: (options?: { type: 'major'; execution: 'async' }) => unknown }).gc;
  if (typeof collect !== 'function') return;
  // As a task of its own: nothing on the stack holds what was let go.
  await new Promise((resolve) => setTimeout(resolve, 0));
  try {
    await collect({ type: 'major', execution: 'async' });
  } catch {
    // It is only asked for.
  }
}
