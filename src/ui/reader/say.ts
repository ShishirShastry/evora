/**
 * What is said through the polite live region (LiveRegion.tsx). Things said on
 * the same subject within a moment replace each other, so that ten presses of
 * an arrow key are one sentence. With no live region in the page, nothing
 * happens.
 */
type Listener = (text: string, subject: string) => void;

const listeners = new Set<Listener>();

export function say(text: string, subject = text): void {
  for (const listener of listeners) listener(text, subject);
}

/** Takes back what is waiting to be said on a subject, as something else says it. */
export function hush(subject: string): void {
  for (const listener of listeners) listener('', subject);
}

export function onSay(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** How long nothing new must have come before what is waiting is said, and the longest it waits, in milliseconds. */
export const SETTLE_MS = 450;
export const LONGEST_MS = 2000;

/** Collects what is to be said and hands it over in one go when things have settled. */
export class SpeechQueue {
  private readonly waiting = new Map<string, string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private since = 0;

  constructor(private readonly speak: (text: string) => void) {}

  /** An empty text takes back what is waiting on its subject. */
  add(text: string, subject: string): void {
    if (text === '') {
      this.waiting.delete(subject);
      return;
    }
    if (this.waiting.size === 0) this.since = Date.now();
    this.waiting.delete(subject);
    this.waiting.set(subject, text);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), Math.min(SETTLE_MS, Math.max(0, this.since + LONGEST_MS - Date.now())));
  }

  flush(): void {
    clearTimeout(this.timer);
    const text = [...this.waiting.values()].join('. ');
    this.waiting.clear();
    if (text !== '') this.speak(text);
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.waiting.clear();
  }
}
