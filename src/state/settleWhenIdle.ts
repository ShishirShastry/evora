import { idsOf, knownInOrder, settleAhead, type NodeTest, type TextMeasurer } from '../core';
import type { EditorStore } from './editorStore';

/** From this many layers on, looking at all of a document before its first edit is noticed. */
const LARGE = 2000;
/** The longest one turn takes, in milliseconds, where the browser does not say how long it is idle. */
const TURN = 30;
/** The longest a turn is waited for while the window is busy, in milliseconds. A large file just opened keeps it busy for long: drawing, storing. */
const PATIENCE = 60;

/** What is under way, by the store of the file. */
const settling = new WeakMap<EditorStore, Promise<void>>();

/** Resolves once a file just opened is ready for its first edit, or closed: for work that would only be in the way until then. */
export async function readyForEdits(store: EditorStore): Promise<void> {
  // What is mounted with the editor may ask before the editor has begun.
  await Promise.resolve();
  await settling.get(store);
}

/** Runs `turn` when the window has nothing else to do; it is given a function that says whether there is time left. */
function whenIdle(turn: (timeLeft: () => boolean) => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const handle = requestIdleCallback((deadline) => {
      const end = performance.now() + TURN;
      turn(() => (deadline.didTimeout ? performance.now() < end : deadline.timeRemaining() > 1));
    }, { timeout: PATIENCE });
    return () => cancelIdleCallback(handle);
  }
  const timer = setTimeout(() => {
    const end = performance.now() + TURN;
    turn(() => performance.now() < end);
  }, 0);
  return () => clearTimeout(timer);
}

/**
 * Does what the first edit of a large document would have to do first, while
 * the window is idle after opening it (`settleAhead`). An edit made before
 * that is done does the rest first (`finishAhead`). Returns what stops it.
 */
export function settleWhenIdle(store: EditorStore, measurer: TextMeasurer, tests: readonly NodeTest[] = []): () => void {
  const { doc } = store.getState();
  if (idsOf(doc.nodes).length < LARGE) return () => undefined;
  let steps: Generator<void, void> | null = settleAhead(doc, measurer, tests);
  let cancel = (): void => undefined;
  let over = (): void => undefined;
  settling.set(store, new Promise((resolve) => (over = resolve)));
  const turn = (timeLeft: () => boolean): void => {
    // An edit has looked at everything meanwhile. (It may have finished the steps too: then they say that they are done.)
    const { doc: now } = store.getState();
    if (now.nodes !== doc.nodes && knownInOrder(now, measurer)) steps = null;
    do {
      if (!steps || steps.next().done) {
        steps = null;
        over();
        return;
      }
    } while (timeLeft());
    cancel = whenIdle(turn);
  };
  cancel = whenIdle(turn);
  return () => {
    cancel();
    steps = null;
    over();
  };
}
