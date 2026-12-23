/**
 * What of a file someone gets who may open only its prototype (a
 * prototype-only link, server/sharing.ts): what playing it can reach, and
 * nothing else.
 *
 * **Which layers.** Kept whole are the pages a prototype can show: every page
 * with a flow, the page of the frame a link starts on, the page an
 * interaction on something kept goes to or opens as an overlay, and, without
 * any flow, the first page with a frame, where the player starts then. From
 * the other pages only what those need is kept: whatever a kept layer, style
 * or variable names by its ID (an instance's component, a variant to change
 * to, a component to swap in, the layer a pattern fill draws) with the layer
 * at the top of its page and all in it, so a component comes with its set.
 *
 * What is named is found by looking for IDs in every value, not by a list of
 * the properties that hold one, so that a property added later is not
 * forgotten here: what is kept can be too much, but nothing a kept layer
 * refers to is ever missing. A layer whose parent has not arrived is not kept:
 * the app does not show it either, and all of it comes once its place is known.
 *
 * **The frame a link starts on** is named by whoever asks, and brings its whole
 * page. So it counts only when what the prototype reaches does not hold that
 * frame already: otherwise a component used in the prototype, whose ID everyone
 * is given, would open the page it was designed on.
 *
 * **Not sent at all:** speaker notes and what is written for developers on
 * layers and pages, plugins' data, the published library's contents, images nothing kept
 * uses, and layers that were deleted. Styles and variables are all kept:
 * expressions find variables by name.
 *
 * Live updates of it are in server/hub.ts.
 */
import { parseKey, type Register, type StoredRegister } from '../src/collab/protocol.ts';

/** Properties of layers and pages that a prototype never shows. */
const PRIVATE_PROPS: ReadonlySet<string> = new Set(['slideNotes', 'annotations', 'annotationCategories', 'measurements', 'devHandoff', 'devResources', 'codeConnect', 'docLinks', 'pluginData']);
/** The actions that show another screen: its whole page is then one the prototype can show (the arrow keys go on from there). */
const GOES_TO: ReadonlySet<unknown> = new Set(['NAVIGATE', 'OPEN_OVERLAY', 'SWAP_OVERLAY']);

type Values = Map<string, unknown>;

export interface PrototypeScope {
  /** The layers and pages kept. */
  nodes: ReadonlySet<string>;
  /** The pages kept whole. */
  pages: ReadonlySet<string>;
  /** Whether a register is part of the prototype. */
  has(key: string): boolean;
}

/** Calls `found` with every string in a value (keys of objects too), and with the words of those that are more than one. */
function eachWord(value: unknown, found: (word: string) => void): void {
  if (typeof value === 'string') {
    found(value);
    if (/[^\w-]/.test(value)) for (const word of value.split(/[^\w-]+/)) if (word) found(word);
  } else if (Array.isArray(value)) {
    for (const entry of value) eachWord(entry, found);
  } else if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      eachWord(key, found);
      eachWord(entry, found);
    }
  }
}

/** The frames the actions in a value go to or open, however deep (the branches of a condition). */
function eachDestination(value: unknown, found: (id: string) => void): void {
  if (Array.isArray(value)) for (const entry of value) eachDestination(entry, found);
  else if (value && typeof value === 'object') {
    const action = value as Record<string, unknown>;
    if (GOES_TO.has(action.type) && typeof action.destinationId === 'string') found(action.destinationId);
    for (const entry of Object.values(action)) eachDestination(entry, found);
  }
}

/** Works out what the prototype in these registers (all of a document's) can reach. `start`: the frame a link names. */
export function prototypeScope(registers: readonly Register[], start?: string): PrototypeScope {
  const nodes = new Map<string, Values>();
  const assets = new Map<string, unknown>();
  const tables: unknown[] = [];
  for (const { k, v } of registers) {
    const key = parseKey(k);
    if (key.kind === 'node') {
      let values = nodes.get(key.nodeId);
      if (!values) nodes.set(key.nodeId, (values = new Map()));
      values.set(key.prop, v);
    } else if (key.kind === 'asset') assets.set(key.hash, v);
    else if (key.kind === 'table') tables.push(v);
  }

  const live = (id: string): boolean => nodes.get(id)?.get('@') === true;
  const isPage = (id: string): boolean => nodes.get(id)?.get('type') === 'PAGE';
  const children = new Map<string, string[]>();
  for (const [id, values] of nodes) {
    const parent = values.get('parentId');
    if (typeof parent !== 'string' || !live(id)) continue;
    const held = children.get(parent);
    if (held) held.push(id);
    else children.set(parent, [id]);
  }

  /** The page a layer is on and the layer at the top of it that it is in (for a page, itself); 'unknown' when its place cannot be told; null when it is not shown. */
  const placeOf = (id: string): { page: string; top: string } | 'unknown' | null => {
    const seen = new Set<string>();
    let top = id;
    for (let at = id; ; ) {
      if (!live(at)) return nodes.has(at) ? null : 'unknown';
      if (isPage(at)) return { page: at, top };
      if (seen.has(at)) return 'unknown';
      seen.add(at);
      top = at;
      const parent = nodes.get(at)?.get('parentId');
      if (typeof parent !== 'string') return 'unknown';
      at = parent;
    }
  };

  const kept = new Set<string>();
  const pages = new Set<string>();
  const images = new Set<string>();
  /** Kept, and not yet looked through for what they name. */
  const queue: string[] = [];
  const keep = (id: string): void => {
    if (kept.has(id)) return;
    kept.add(id);
    queue.push(id);
  };
  const keepTree = (root: string): void => {
    const stack = [root];
    for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
      keep(id);
      for (const child of children.get(id) ?? []) stack.push(child);
    }
  };
  const keepPage = (id: string): void => {
    if (pages.has(id)) return;
    pages.add(id);
    keepTree(id);
  };
  const keepPageOf = (id: string): void => {
    const place = placeOf(id);
    if (place && place !== 'unknown') keepPage(place.page);
  };
  const named = (word: string): void => {
    if (assets.has(word)) images.add(word);
    // A page is named only as a place to go, which `eachDestination` and the flows say: a mention of it brings nothing more.
    if (!nodes.has(word) || kept.has(word) || isPage(word)) return;
    const place = placeOf(word);
    if (!place || place === 'unknown') return;
    keep(place.page);
    keepTree(place.top);
  };

  const order = (id: string): string => String(nodes.get(id)?.get('order') ?? '');
  const livePages = [...nodes.keys()].filter((id) => live(id) && isPage(id)).sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : a < b ? -1 : 1));
  const hasFrame = (page: string): boolean => (children.get(page) ?? []).some((id) => nodes.get(id)?.get('type') === 'FRAME');
  const flowsOf = (page: string): { startId?: unknown }[] => {
    const flows = nodes.get(page)?.get('flows');
    return Array.isArray(flows) ? (flows.filter((flow) => flow && typeof flow === 'object') as { startId?: unknown }[]) : [];
  };
  /** Made here, not imported from a library: only those can be a slide show. */
  const own = (page: string): boolean => (nodes.get(page)?.get('library') ?? null) === null;
  let plays = false;
  for (const page of livePages) {
    for (const { startId } of flowsOf(page)) {
      const place = typeof startId === 'string' ? placeOf(startId) : null;
      if (place && place !== 'unknown' && place.page === page && own(page)) plays = true;
      keepPage(page);
    }
  }
  if (!plays) {
    // Where the player starts without a flow: the first page with a frame, or for a slide show the first such page of the file's own.
    const first = livePages.find(hasFrame);
    const firstOwn = livePages.find((page) => own(page) && hasFrame(page));
    for (const page of [first, firstOwn]) if (page) keepPage(page);
    if (pages.size === 0 && livePages[0]) keepPage(livePages[0]);
  }
  // Something of which nothing but its own values is known (not even a type) cannot be told to be private.
  for (const [id, values] of nodes) if (live(id) && !values.has('type') && placeOf(id) === 'unknown') keep(id);

  for (const value of tables) eachWord(value, named);
  /** Keeps what the layers kept so far name, and what those name in turn. */
  const follow = (): void => {
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      for (const [prop, value] of nodes.get(id) ?? []) {
        if (PRIVATE_PROPS.has(prop) || prop === 'parentId') continue;
        if (prop === 'reactions') eachDestination(value, keepPageOf);
        eachWord(value, named);
      }
    }
  };
  follow();
  if (start !== undefined && !kept.has(start) && nodes.get(start)?.get('type') === 'FRAME') {
    keepPageOf(start);
    follow();
  }
  // A font is found by its family, not by its asset: the fonts in the file are all kept.
  for (const [hash, value] of assets) if (value && typeof value === 'object' && 'font' in value) images.add(hash);

  return {
    nodes: kept,
    pages,
    has(k) {
      const key = parseKey(k);
      if (key.kind === 'node') return kept.has(key.nodeId) && !PRIVATE_PROPS.has(key.prop);
      if (key.kind === 'asset') return images.has(key.hash);
      return key.kind === 'table' || (key.kind === 'doc' && key.field === 'name');
    },
  };
}

/** What someone watching the prototype live has been given: every layer they ever were, what they have now, and the document's sequence number that was as of. */
export interface Watched {
  scope: PrototypeScope;
  given: ReadonlySet<string>;
  seq: number;
}

/** `before` (null at first) brought up to `scope`. */
export function watch(scope: PrototypeScope, seq: number, before: Watched | null = null): Watched {
  if (!before) return { scope, seq, given: scope.nodes };
  const fresh = [...scope.nodes].filter((id) => !before.given.has(id));
  return { scope, seq, given: fresh.length === 0 ? before.given : new Set([...before.given, ...fresh]) };
}

/** A clock just before this one, and after every earlier one: without the name of whoever made it. */
const justBefore = (clock: string): string => clock.slice(0, clock.indexOf('.', clock.indexOf('.') + 1) + 1);

/**
 * The registers that bring someone who has `before` up to `now`: what changed
 * of what they have, and all of what has come within reach since (its changes
 * may be old). Of a layer they were given that is out of reach now they are
 * told only that it was deleted, or that it is somewhere else: not where, since
 * its new parent's ID could be used to ask for that parent. That is told with
 * a clock just before the real one, so that the real place is taken when it
 * comes within reach.
 */
export function prototypeChanges(registers: readonly StoredRegister[], before: Watched, now: PrototypeScope): StoredRegister[] {
  const out: StoredRegister[] = [];
  for (const register of registers) {
    const changed = register.s > before.seq;
    if (now.has(register.k)) {
      if (changed || !before.scope.has(register.k)) out.push(register);
      continue;
    }
    if (!changed) continue;
    const key = parseKey(register.k);
    if (key.kind !== 'node' || !before.given.has(key.nodeId) || now.nodes.has(key.nodeId)) continue;
    if (key.prop === '@') out.push(register);
    else if (key.prop === 'parentId') out.push({ ...register, v: '', c: justBefore(register.c) });
  }
  return out;
}
