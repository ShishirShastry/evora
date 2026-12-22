import { fontString, type Document } from '../../core';
import { onFontDataChange } from './fontData';

/**
 * Loading fonts. Text is measured and painted on a canvas, and a canvas uses
 * a fallback font, silently, for a face the browser has not loaded yet. So
 * the faces a file needs are loaded before the file is shown, and whenever a
 * face arrives later (text in another script, say) everything that was
 * measured is measured again.
 */

/** The font family that ships with the application, so that text looks the same on every machine. */
export const BUNDLED_FONT_FAMILY = 'Inter';

const WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900];

/** A font, as a CSS font string, and characters that are set in it: together they say which faces are needed. */
export interface FontRequest {
  font: string;
  text: string;
}

/** Every face of the bundled font, for the Latin letters most text is made of. */
export function bundledFonts(): FontRequest[] {
  const requests: FontRequest[] = [];
  for (const italic of [false, true]) {
    for (const fontWeight of WEIGHTS) requests.push({ font: fontString({ fontFamily: BUNDLED_FONT_FAMILY, fontSize: 16, fontWeight, italic }), text: 'Hg' });
  }
  return requests;
}

/** The fonts a document's text is set in, each with the characters set in it. */
export function fontsUsedBy(doc: Document): FontRequest[] {
  const wanted = new Map<string, Set<string>>();
  const add = (fontFamily: string, fontWeight: number, italic: boolean, text: string): void => {
    const font = fontString({ fontFamily, fontSize: 16, fontWeight, italic });
    let characters = wanted.get(font);
    if (!characters) {
      characters = new Set();
      wanted.set(font, characters);
    }
    // The case setting can show capitals for small letters and the other way round.
    for (const char of text + text.toUpperCase() + text.toLowerCase()) if (char !== '\n') characters.add(char);
  };
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (!node || node.type !== 'TEXT') continue;
    add(node.fontFamily, node.fontWeight, node.italic, node.characters);
    for (const range of node.styleRanges) {
      add(range.fontFamily ?? node.fontFamily, range.fontWeight ?? node.fontWeight, range.italic ?? node.italic, node.characters.slice(range.start, range.end));
    }
  }
  return [...wanted].map(([font, characters]) => ({ font, text: [...characters].join('') }));
}

/**
 * Asks the browser to load the faces these fonts need. Resolves once they are
 * loaded or have failed, or after `timeoutMs`, whichever is first; it never
 * rejects. Where there is no browser it resolves at once.
 */
export async function loadFonts(fonts: readonly FontRequest[], timeoutMs = 4000): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  const loading = Promise.allSettled(fonts.map((request) => document.fonts.load(request.font, request.text || 'Hg')));
  await Promise.race([loading, new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
}

/**
 * Calls back whenever the browser has finished loading font faces: text that
 * was measured before may measure differently now. Returns a function that
 * stops it.
 */
export function onFontsLoaded(callback: () => void): () => void {
  // Font files read for shaping (OpenType features, variable axes) count as loaded faces too.
  const stopData = onFontDataChange(callback);
  if (typeof document === 'undefined' || !document.fonts) return stopData;
  const handler = (event: Event): void => {
    const faces = (event as FontFaceSetLoadEvent).fontfaces;
    if (!faces || faces.length > 0) callback();
  };
  document.fonts.addEventListener('loadingdone', handler);
  return () => {
    stopData();
    document.fonts.removeEventListener('loadingdone', handler);
  };
}

/** What a callback of `onFontsSettled` may take, in milliseconds, before the fonts after it are waited for. */
const QUICK = 50;
/** How long no font may have arrived before they count as settled, and how long is waited at most while they keep coming. */
const QUIET = 300;
const LONGEST_WAIT = 3000;

/**
 * Like `onFontsLoaded`, for work that can take long: in a large file, laying
 * out all text again. While the callback is quick it is called for each font
 * at once. Once it took longer, fonts that arrive together are taken together,
 * so that a file with thirty of them is not laid out thirty times, and are
 * left waiting while `busy` says that something is going on. With `slow` the
 * callback is known to take long from the start.
 */
export function onFontsSettled(callback: () => void, { busy = () => false, slow = false }: { busy?: () => boolean; slow?: boolean } = {}): () => void {
  let took = slow ? QUICK : 0;
  let since = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const run = (): void => {
    if (took >= QUICK && busy()) {
      timer = setTimeout(run, QUIET);
      return;
    }
    timer = null;
    const start = performance.now();
    callback();
    took = performance.now() - start;
  };
  const stop = onFontsLoaded(() => {
    if (timer === null) {
      if (took < QUICK) return run();
      since = performance.now();
    } else clearTimeout(timer);
    timer = setTimeout(run, Math.max(0, Math.min(QUIET, since + LONGEST_WAIT - performance.now())));
  });
  return () => {
    stop();
    if (timer !== null) clearTimeout(timer);
  };
}

/** Waits for something that is worth waiting for, but not for longer than `timeoutMs`, and not to fail with it. */
export async function soon(work: Promise<unknown>, timeoutMs = 10_000): Promise<void> {
  await Promise.race([work.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
}
