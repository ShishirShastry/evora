import { idsOf, knownInOrder, settleAhead, type NodeTest, type TextMeasurer } from '../core';
import type { EditorStore } from './editorStore';

/** From this many layers on, looking at all of a document before its first edit is noticed. */
const LARGE = 2000;
/** The longest one turn takes, in milliseconds, where the browser does not say how long it is idle. */
const TURN = 10;
/** The longest a turn is waited for while the window is busy, in milliseconds. */
const PATIENCE = 500;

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
 * that is done does the rest itself, as ever. Returns what stops it.
 */
export function settleWhenIdle(store: EditorStore, measurer: TextMeasurer, tests: readonly NodeTest[] = [], done?: () => void): () => void {
  const { doc } = store.getState();
  if (idsOf(doc.nodes).length < LARGE) return () => undefined;
  let steps: Generator<void, void> | null = settleAhead(doc, measurer, tests);
  let cancel = (): void => undefined;
  const turn = (timeLeft: () => boolean): void => {
    // An edit has looked at everything meanwhile.
    const { doc: now } = store.getState();
    if (now.nodes !== doc.nodes && knownInOrder(now, measurer)) steps = null;
    do {
      if (!steps || steps.next().done) {
        steps = null;
        done?.();
        return;
      }
    } while (timeLeft());
    cancel = whenIdle(turn);
  };
  cancel = whenIdle(turn);
  return () => {
    cancel();
    steps = null;
  };
}
