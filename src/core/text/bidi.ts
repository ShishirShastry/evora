/**
 * Mixed-direction text: the Unicode Bidirectional Algorithm (UAX #9). Every
 * character of a paragraph gets an embedding level, even for left to right
 * and odd for right to left; a line's stretches are then put in the order
 * they are seen in. Written here, rather than taken from a package, because
 * the core runs as it is on the server and in the MCP server. The classes of
 * characters come from the script and category JavaScript knows them by, with
 * the exceptions listed; symbols it cannot tell apart count as neutral.
 */

export type Direction = 'ltr' | 'rtl';

type BidiClass = 'L' | 'R' | 'AL' | 'EN' | 'AN' | 'ES' | 'ET' | 'CS' | 'NSM' | 'BN' | 'B' | 'S' | 'WS' | 'ON' | 'LRE' | 'RLE' | 'LRO' | 'RLO' | 'PDF' | 'LRI' | 'RLI' | 'FSI' | 'PDI';

const CONTROLS: Record<number, BidiClass> = {
  0x200e: 'L', 0x200f: 'R', 0x061c: 'AL', 0x202a: 'LRE', 0x202b: 'RLE', 0x202c: 'PDF', 0x202d: 'LRO', 0x202e: 'RLO', 0x2066: 'LRI', 0x2067: 'RLI', 0x2068: 'FSI', 0x2069: 'PDI',
  0x09: 'S', 0x0b: 'S', 0x1f: 'S', 0x0c: 'WS', 0x2028: 'WS', 0x0a: 'B', 0x0d: 'B', 0x1c: 'B', 0x1d: 'B', 0x1e: 'B', 0x85: 'B', 0x2029: 'B',
};
/** Strong right-to-left scripts whose digits and punctuation follow Arabic's rules, and the others. */
const ARABIC_LETTER = /[\p{Script_Extensions=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/u;
const RIGHT_TO_LEFT = /[\u0590-\u05ff\u07c0-\u085f\ufb1d-\ufb4f\u{10800}-\u{10cff}\u{10d40}-\u{10eff}\u{10f00}-\u{10f2f}\u{10f70}-\u{10fff}\u{1e800}-\u{1ec6f}\u{1ecc0}-\u{1ecff}\u{1ed50}-\u{1edff}\u{1ef00}-\u{1efff}]/u;
const EUROPEAN_NUMBER = /[0-9\u00b2\u00b3\u00b9\u06f0-\u06f9\u2070\u2074-\u2079\u2080-\u2089\u2488-\u249b\uff10-\uff19\u{1d7ce}-\u{1d7ff}\u{1f100}-\u{1f10a}\u{1fbf0}-\u{1fbf9}]/u;
const ARABIC_NUMBER = /[\u0600-\u0605\u0660-\u0669\u066b\u066c\u06dd\u0890\u0891\u08e2\u{10d30}-\u{10d39}\u{10e60}-\u{10e7e}]/u;
const NUMBER_SIGN = /[+\-\u207a\u207b\u208a\u208b\u2212\ufb29\ufe62\ufe63\uff0b\uff0d]/u;
const NUMBER_TERMINATOR = /[#%\u00b0\u00b1\u0609\u060a\u066a\u2030-\u2034\u212e\u2213\ufe5f\ufe6a\uff03\uff05\p{Sc}]/u;
const NUMBER_SEPARATOR = /[,./:\u00a0\u060c\u202f\u2044\ufe50\ufe52\ufe55\uff0c\uff0e\uff0f\uff1a]/u;
/** Letters and numbers in circles, squares and brackets, and the letters flags are made of: symbols that read left to right. */
const LETTER_SYMBOL = /[\u214f\u2336-\u237a\u2395\u249c-\u24e9\u26ac\u3190-\u319f\u3200-\u321c\u3220-\u324f\u3260-\u327b\u327f-\u32b0\u32c0-\u32cb\u32d0-\u3376\u337b-\u33dd\u33e0-\u33fe\u{1d000}-\u{1d1e8}\u{1f110}-\u{1f12e}\u{1f130}-\u{1f169}\u{1f170}-\u{1f1ac}\u{1f1e6}-\u{1f202}\u{1f210}-\u{1f23b}\u{1f240}-\u{1f248}\u{1f250}\u{1f251}]/u;
/** Letters that are only modifiers or accents on their own, which take the direction around them. */
const LETTER_NEUTRAL = /[\u02b9\u02ba\u02c6-\u02cf\u02ec\u0374\ua717-\ua71f\ua788]/u;
const ARABIC_NEUTRAL = /[\u0606\u0607\u060e\u060f\u06de\u06e9\ufd3e-\ufd4f\ufdcf\ufdfd-\ufdff]/u;

const classes = new Map<number, BidiClass>();

function classify(code: number): BidiClass {
  const control = CONTROLS[code];
  if (control) return control;
  const char = String.fromCodePoint(code);
  if (NUMBER_SEPARATOR.test(char)) return 'CS';
  if (/\p{Zs}/u.test(char)) return 'WS';
  if (ARABIC_NUMBER.test(char)) return 'AN';
  if (/[\p{Mn}\p{Me}]/u.test(char)) return 'NSM';
  if (EUROPEAN_NUMBER.test(char)) return 'EN';
  if (NUMBER_SIGN.test(char)) return 'ES';
  if (NUMBER_TERMINATOR.test(char) && !/[\u07fe\u07ff\u060b\ufdfc]/.test(char)) return 'ET';
  if (/[\p{Cc}\p{Default_Ignorable_Code_Point}\ufeff]/u.test(char)) return 'BN';
  if (ARABIC_NEUTRAL.test(char) || LETTER_NEUTRAL.test(char)) return 'ON';
  if (LETTER_SYMBOL.test(char)) return 'L';
  if (RIGHT_TO_LEFT.test(char)) return 'R';
  if (ARABIC_LETTER.test(char) && !/\p{Script=Common}/u.test(char)) return 'AL';
  if (code === 0x060b || code === 0xfdfc || code === 0x061b || code === 0x061f || code === 0x0640) return 'AL';
  if (/[\p{P}\p{S}\p{No}]/u.test(char)) return /[\p{Script=Common}\p{Script=Han}\p{Script=Greek}]/u.test(char) ? 'ON' : 'L';
  return 'L';
}

/** The bidirectional class of a character. */
export function bidiClass(code: number): BidiClass {
  let known = classes.get(code);
  if (!known) classes.set(code, (known = classify(code)));
  return known;
}

/** Pairs of brackets that a line keeps facing each other; the opening one first. */
const BRACKETS = '()[]{}\u0f3a\u0f3b\u0f3c\u0f3d\u169b\u169c\u2045\u2046\u207d\u207e\u208d\u208e\u2308\u2309\u230a\u230b\u2329\u232a\u2768\u2769\u276a\u276b\u276c\u276d\u276e\u276f\u2770\u2771\u2772\u2773\u2774\u2775\u27c5\u27c6\u27e6\u27e7\u27e8\u27e9\u27ea\u27eb\u27ec\u27ed\u27ee\u27ef\u2983\u2984\u2985\u2986\u2987\u2988\u2989\u298a\u298b\u298c\u298d\u2990\u298f\u298e\u2991\u2992\u2993\u2994\u2995\u2996\u2997\u2998\u29d8\u29d9\u29da\u29db\u29fc\u29fd\u2e22\u2e23\u2e24\u2e25\u2e26\u2e27\u2e28\u2e29\u2e55\u2e56\u2e57\u2e58\u2e59\u2e5a\u2e5b\u2e5c\u3008\u3009\u300a\u300b\u300c\u300d\u300e\u300f\u3010\u3011\u3014\u3015\u3016\u3017\u3018\u3019\u301a\u301b\ufe59\ufe5a\ufe5b\ufe5c\ufe5d\ufe5e\uff08\uff09\uff3b\uff3d\uff5b\uff5d\uff5f\uff60\uff62\uff63';
const closingOf = new Map<string, string>();
const closings = new Set<string>();
for (let i = 0; i < BRACKETS.length; i += 2) {
  closingOf.set(BRACKETS.charAt(i), BRACKETS.charAt(i + 1));
  closings.add(BRACKETS.charAt(i + 1));
}
/** 〈 and 〉 are written with two sets of code points that stand for the same brackets. */
const sameBracket = (char: string): string => (char === '\u232a' ? '\u3009' : char);

/** Characters drawn as their mirror image where text runs right to left. */
const mirrors = new Map<string, string>();
for (const pairs of [BRACKETS, '<>«»‹›≤≥≪≫≺≻⊂⊃⊆⊇∈∋']) {
  for (let i = 0; i < pairs.length; i += 2) {
    mirrors.set(pairs.charAt(i), pairs.charAt(i + 1));
    mirrors.set(pairs.charAt(i + 1), pairs.charAt(i));
  }
}

/** The character that shows the mirror image of `char` (")" for "("), or `char` itself. */
export const mirrored = (char: string): string => mirrors.get(char) ?? char;

/** The direction of the first strong character between two places, leaving out what is isolated; null without one. */
function firstStrong(types: readonly BidiClass[], from: number, to: number, stopAtPdi: boolean): 0 | 1 | null {
  let depth = 0;
  for (let i = from; i < to; i++) {
    const type = types[i] as BidiClass;
    if (type === 'LRI' || type === 'RLI' || type === 'FSI') depth++;
    else if (type === 'PDI') {
      if (depth > 0) depth--;
      else if (stopAtPdi) return null;
    } else if (depth === 0) {
      if (type === 'L') return 0;
      if (type === 'R' || type === 'AL') return 1;
    }
  }
  return null;
}

/** The direction of a paragraph from its first strong character, left to right when it has none. */
export function detectDirection(text: string): Direction {
  const types: BidiClass[] = [];
  for (const char of text) types.push(bidiClass(char.codePointAt(0) as number));
  return firstStrong(types, 0, types.length, false) === 1 ? 'rtl' : 'ltr';
}

/** Whether a text can have anything in it that is not simply left to right: if not, it needs none of the work below. */
export function hasRightToLeft(text: string): boolean {
  if (!/[\u0590-\u08ff\u200f\u202b\u202e\u2067\ufb1d-\ufdff\ufe70-\ufeff\ud802\ud803\ud83a\ud83b]/.test(text)) return false;
  for (const char of text) {
    const type = bidiClass(char.codePointAt(0) as number);
    if (type === 'R' || type === 'AL' || type === 'AN' || type === 'RLE' || type === 'RLO' || type === 'RLI') return true;
  }
  return false;
}

const MAX_DEPTH = 125;
const isIsolateStart = (type: BidiClass | undefined): boolean => type === 'LRI' || type === 'RLI' || type === 'FSI';
/** What rule X9 takes out of the text: it has no say in what is around it. */
const isRemoved = (type: BidiClass | undefined): boolean => type === 'BN' || type === 'LRE' || type === 'RLE' || type === 'LRO' || type === 'RLO' || type === 'PDF';
const isNeutral = (type: BidiClass | undefined): boolean => type === 'WS' || type === 'ON' || type === 'S' || type === 'B' || type === 'PDI' || isIsolateStart(type);
const directionOf = (level: number): BidiClass => (level % 2 === 1 ? 'R' : 'L');

/**
 * The embedding level of every UTF-16 code unit of one paragraph set in
 * `direction` (rules X1 to I2). Spaces at the end of a line still have to be
 * brought back to the paragraph's level: see `lineLevels`.
 */
export function embeddingLevels(text: string, direction: Direction): Uint8Array {
  const base = direction === 'rtl' ? 1 : 0;
  const chars = Array.from(text);
  const original = chars.map((char) => bidiClass(char.codePointAt(0) as number));
  const types = [...original];
  const count = chars.length;
  const levels = new Uint8Array(count).fill(base);

  // Which PDI ends which isolate.
  const endOf = new Map<number, number>();
  const startOf = new Map<number, number>();
  const open: number[] = [];
  for (let i = 0; i < count; i++) {
    if (isIsolateStart(original[i])) open.push(i);
    else if (original[i] === 'PDI' && open.length > 0) {
      const start = open.pop() as number;
      endOf.set(start, i);
      startOf.set(i, start);
    }
  }

  // X1 to X8: explicit embeddings, overrides and isolates.
  interface Status { level: number; override: BidiClass | null; isolate: boolean }
  const stack: Status[] = [{ level: base, override: null, isolate: false }];
  const top = (): Status => stack[stack.length - 1] as Status;
  let overflowIsolates = 0;
  let overflowEmbeddings = 0;
  let validIsolates = 0;
  const push = (rtl: boolean, override: BidiClass | null, isolate: boolean): void => {
    const level = rtl ? (top().level + 1) | 1 : (top().level + 2) & ~1;
    if (level <= MAX_DEPTH && overflowIsolates === 0 && overflowEmbeddings === 0) {
      if (isolate) validIsolates++;
      stack.push({ level, override, isolate });
    } else if (isolate) overflowIsolates++;
    else if (overflowIsolates === 0) overflowEmbeddings++;
  };
  for (let i = 0; i < count; i++) {
    const type = original[i] as BidiClass;
    if (type === 'LRE' || type === 'RLE' || type === 'LRO' || type === 'RLO') {
      levels[i] = top().level;
      push(type === 'RLE' || type === 'RLO', type === 'LRO' ? 'L' : type === 'RLO' ? 'R' : null, false);
    } else if (isIsolateStart(type)) {
      const { level, override } = top();
      levels[i] = level;
      if (override) types[i] = override;
      push(type === 'RLI' || (type === 'FSI' && firstStrong(original, i + 1, endOf.get(i) ?? count, true) === 1), null, true);
    } else if (type === 'PDI') {
      if (overflowIsolates > 0) overflowIsolates--;
      else if (validIsolates > 0) {
        overflowEmbeddings = 0;
        while (!top().isolate) stack.pop();
        stack.pop();
        validIsolates--;
      }
      const { level, override } = top();
      levels[i] = level;
      if (override) types[i] = override;
    } else if (type === 'PDF') {
      if (overflowIsolates === 0) {
        if (overflowEmbeddings > 0) overflowEmbeddings--;
        else if (!top().isolate && stack.length >= 2) stack.pop();
      }
      levels[i] = top().level;
    } else if (type !== 'B') {
      const { level, override } = top();
      levels[i] = level;
      if (override && type !== 'BN') types[i] = override;
    }
  }

  // X10: stretches of one level, joined across the isolates inside them.
  const kept: number[] = [];
  for (let i = 0; i < count; i++) if (!isRemoved(original[i])) kept.push(i);
  const levelRuns: number[][] = [];
  for (const i of kept) {
    const last = levelRuns[levelRuns.length - 1];
    if (last && levels[last[0] as number] === levels[i]) last.push(i);
    else levelRuns.push([i]);
  }
  const runAt = new Map<number, number[]>();
  for (const run of levelRuns) runAt.set(run[0] as number, run);
  const orderIn = new Map<number, number>();
  kept.forEach((index, order) => orderIn.set(index, order));
  const explicit = Uint8Array.from(levels);
  for (const run of levelRuns) {
    if (startOf.has(run[0] as number)) continue;
    const sequence = [...run];
    for (;;) {
      const last = sequence[sequence.length - 1] as number;
      const end = isIsolateStart(original[last]) ? endOf.get(last) : undefined;
      const more = end === undefined ? undefined : runAt.get(end);
      if (!more) break;
      for (const index of more) sequence.push(index);
    }
    resolveSequence(sequence);
  }

  function resolveSequence(sequence: readonly number[]): void {
    const first = sequence[0] as number;
    const last = sequence[sequence.length - 1] as number;
    const level = explicit[first] as number;
    const before = kept[(orderIn.get(first) as number) - 1];
    const after = isIsolateStart(original[last]) ? undefined : kept[(orderIn.get(last) as number) + 1];
    const start = directionOf(Math.max(level, before === undefined ? base : (explicit[before] as number)));
    const end = directionOf(Math.max(level, after === undefined ? base : (explicit[after] as number)));
    const length = sequence.length;
    const t = sequence.map((index) => types[index] as BidiClass);

    // W1 to W7: marks, digits and what goes with digits.
    let strong: BidiClass = start;
    for (let k = 0; k < length; k++) {
      const previous = k === 0 ? start : (t[k - 1] as BidiClass);
      // W1. An isolate's own marks are neutral to what follows.
      if (t[k] === 'NSM') t[k] = isIsolateStart(previous) || previous === 'PDI' ? 'ON' : previous;
      const type = t[k];
      if (type === 'R' || type === 'L' || type === 'AL') strong = type;
      else if (type === 'EN' && strong === 'AL') t[k] = 'AN';
    }
    for (let k = 0; k < length; k++) if (t[k] === 'AL') t[k] = 'R';
    for (let k = 1; k < length - 1; k++) {
      const previous = t[k - 1];
      if (previous !== t[k + 1]) continue;
      if ((t[k] === 'ES' || t[k] === 'CS') && previous === 'EN') t[k] = 'EN';
      else if (t[k] === 'CS' && previous === 'AN') t[k] = 'AN';
    }
    for (let k = 0; k < length; k++) {
      if (t[k] !== 'ET') continue;
      let to = k;
      while (to < length && t[to] === 'ET') to++;
      const number = (k > 0 && t[k - 1] === 'EN') || t[to] === 'EN';
      for (let j = k; j < to; j++) t[j] = number ? 'EN' : 'ON';
      k = to - 1;
    }
    strong = start;
    for (let k = 0; k < length; k++) {
      const type = t[k];
      if (type === 'ES' || type === 'CS') t[k] = 'ON';
      else if (type === 'R' || type === 'L') strong = type;
      else if (type === 'EN' && strong === 'L') t[k] = 'L';
    }

    // N0: brackets that belong together go one way.
    const embedding = directionOf(level);
    /** Numbers count as right to left for what is neutral next to them. */
    const strongOf = (type: BidiClass | undefined): BidiClass | null => (type === 'L' ? 'L' : type === 'R' || type === 'EN' || type === 'AN' ? 'R' : null);
    const pairs: [number, number][] = [];
    const waiting: { close: string; at: number }[] = [];
    for (let k = 0; k < length; k++) {
      if (t[k] !== 'ON') continue;
      const char = chars[sequence[k] as number] as string;
      const close = closingOf.get(char);
      if (close) {
        if (waiting.length >= 63) break;
        waiting.push({ close: sameBracket(close), at: k });
      } else if (closings.has(char)) {
        for (let w = waiting.length - 1; w >= 0; w--) {
          const candidate = waiting[w] as { close: string; at: number };
          if (candidate.close !== sameBracket(char)) continue;
          pairs.push([candidate.at, k]);
          waiting.length = w;
          break;
        }
      }
    }
    pairs.sort((a, b) => a[0] - b[0]);
    for (const [from, to] of pairs) {
      let opposite = false;
      let found: BidiClass | null = null;
      for (let k = from + 1; k < to; k++) {
        const type = strongOf(t[k]);
        if (type === embedding) {
          found = embedding;
          break;
        }
        if (type) opposite = true;
      }
      if (!found && opposite) {
        let context: BidiClass = start;
        for (let k = from - 1; k >= 0; k--) {
          const type = strongOf(t[k]);
          if (type) {
            context = type;
            break;
          }
        }
        found = context !== embedding ? context : embedding;
      }
      if (!found) continue;
      for (const at of [from, to]) {
        t[at] = found;
        // Marks on a bracket go with it.
        for (let k = at + 1; k < length && original[sequence[k] as number] === 'NSM'; k++) t[k] = found;
      }
    }

    // N1, N2: what is left takes the direction around it where both sides agree, or the embedding's.
    for (let k = 0; k < length; k++) {
      if (!isNeutral(t[k])) continue;
      let to = k;
      while (to < length && isNeutral(t[to])) to++;
      const left = k === 0 ? start : (strongOf(t[k - 1]) as BidiClass);
      const right = to === length ? end : (strongOf(t[to]) as BidiClass);
      for (let j = k; j < to; j++) t[j] = left === right ? left : embedding;
      k = to - 1;
    }

    // I1, I2.
    for (let k = 0; k < length; k++) {
      const type = t[k];
      const index = sequence[k] as number;
      if (level % 2 === 0) levels[index] = type === 'R' ? level + 1 : type === 'AN' || type === 'EN' ? level + 2 : level;
      else levels[index] = type === 'R' ? level : level + 1;
    }
  }

  // Characters that show nothing go with the one before them, so they do not cut a stretch in two.
  for (let i = 0; i < count; i++) if (isRemoved(original[i])) levels[i] = i === 0 ? base : (levels[i - 1] as number);
  // L1, the part that does not depend on lines: tabs, and the spaces before them.
  resetSpaces(original, levels, base, false);

  const out = new Uint8Array(text.length);
  let unit = 0;
  chars.forEach((char, i) => {
    for (let k = 0; k < char.length; k++) out[unit++] = levels[i] as number;
  });
  return out;
}

/** Rule L1: tabs, the spaces before them and (with `atEnd`) those at the end go the paragraph's way. */
function resetSpaces(types: readonly BidiClass[], levels: Uint8Array, base: number, atEnd: boolean): void {
  let reset = atEnd;
  for (let i = types.length - 1; i >= 0; i--) {
    const type = types[i] as BidiClass;
    if (type === 'S' || type === 'B') {
      reset = true;
      levels[i] = base;
    } else if (type === 'WS' || isIsolateStart(type) || type === 'PDI' || isRemoved(type)) {
      if (reset) levels[i] = base;
    } else reset = false;
  }
}

/** The levels of one line, cut from its paragraph's: spaces at its end go the paragraph's way. */
export function lineLevels(text: string, levels: Uint8Array, direction: Direction): Uint8Array {
  const out = Uint8Array.from(levels);
  const types = Array.from({ length: text.length }, (_, i) => bidiClass(text.charCodeAt(i)));
  resetSpaces(types, out, direction === 'rtl' ? 1 : 0, true);
  return out;
}

/** Rule L2: the order in which stretches with these levels are seen, left to right, as indices into `levels`. */
export function visualOrder(levels: readonly number[]): number[] {
  const order = levels.map((_, i) => i);
  const highest = Math.max(0, ...levels);
  for (let level = highest; level > 0; level--) {
    for (let i = 0; i < order.length; i++) {
      if ((levels[order[i] as number] as number) < level) continue;
      let to = i;
      while (to < order.length && (levels[order[to] as number] as number) >= level) to++;
      order.splice(i, to - i, ...order.slice(i, to).reverse());
      i = to;
    }
  }
  return order;
}
