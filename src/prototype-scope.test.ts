import { describe, expect, it } from 'vitest';
import { prototypeChanges, prototypeScope, watch } from '../server/prototype-scope.ts';
import { makeClock, parseKey, type Register, type StoredRegister } from './collab/protocol';
import { documentFromRegisters, registersFromDocument } from './collab/registers';
import {
  addFlow,
  addLayer,
  addPage,
  addReaction,
  approximateMeasurer,
  createComponent,
  createComponentSet,
  createDocument,
  createInstance,
  getDescendantIds,
  getPages,
  isLayer,
  newAction,
  newTrigger,
  patchNode,
  Player,
  repairDocument,
  validateDocument,
  type Document,
  type NodeId,
} from './core';

/** What a prototype-only link gives (server/prototype-scope.ts), checked on documents made with the app's own code, and by playing them. */

const HASH = (letter: string): string => letter.repeat(64);

function must<T>(value: T | null): T {
  if (value === null) throw new Error('Not made');
  return value;
}

/**
 * Page 1: a flow from Home, which goes to Detail on page 2, and holds an instance of a button whose set is on the page
 * Components (a click changes its state). Page Private is in nobody's reach. Icons holds a component Home could swap in.
 */
function sample() {
  let doc: Document = createDocument('Shop');
  const step = <R extends { doc: Document }>(made: R | null): R => {
    const got = must(made);
    doc = got.doc;
    return got;
  };
  const frame = (page: NodeId, name: string): NodeId => step(addLayer(doc, 'FRAME', page, { name, width: 300, height: 200 })).id;
  const page = (name: string): NodeId => {
    const before = new Set(getPages(doc).map((entry) => entry.id));
    const made = addPage(doc, name) as unknown as { doc: Document };
    doc = made.doc;
    return getPages(doc).find((entry) => !before.has(entry.id))!.id;
  };
  const page1 = getPages(doc)[0]!.id;
  const page2 = page('Two');
  const parts = page('Components');
  const icons = page('Icons');
  const hidden = page('Private');

  const off = frame(parts, 'Off');
  const on = frame(parts, 'On');
  const lonely = frame(parts, 'Unused component');
  for (const id of [off, on, lonely]) step(createComponent(doc, [id]));
  const set = step(createComponentSet(doc, [off, on])).id;
  step(addReaction(doc, off, newTrigger('ON_CLICK'), [newAction('CHANGE_TO', { destinationId: on })]));
  const icon = frame(icons, 'Icon');
  const otherIcon = frame(icons, 'Other icon');
  for (const id of [icon, otherIcon]) step(createComponent(doc, [id]));

  const home = frame(page1, 'Home');
  const link = step(addLayer(doc, 'RECTANGLE', home, { name: 'Link', x: 0, y: 0, width: 50, height: 50 })).id;
  const detail = frame(page2, 'Detail');
  const next = frame(page2, 'Next to detail');
  step(addReaction(doc, link, newTrigger('ON_CLICK'), [newAction('CONDITIONAL', { expression: 'true', then: [newAction('NAVIGATE', { destinationId: detail })] })]));
  const button = step(createInstance(doc, off, { parentId: home, at: { x: 100, y: 100 } })).id;
  step(addFlow(doc, home, 'Main'));
  const secret = frame(hidden, 'Secret plans');
  const image = (hash: string) => [{ type: 'IMAGE', visible: true, opacity: 1, imageHash: hash, scaleMode: 'FILL' }];
  doc = patchNode(doc, link, { fills: image(HASH('a')) } as never);
  doc = patchNode(doc, secret, { fills: image(HASH('b')) } as never);
  doc = patchNode(doc, home, { slideNotes: 'Say hello', annotations: [{ id: 'note1', text: 'For developers' }] } as never);
  // What a component could be swapped for, which only a property of the component names.
  doc = patchNode(doc, set, { componentProps: [{ id: 'swap', name: 'Icon', type: 'INSTANCE_SWAP', default: icon, preferred: [icon] }] } as never);
  const info = { mimeType: 'image/png', width: 1, height: 1, name: 'dot.png' };
  doc = { ...doc, assets: { [HASH('a')]: info, [HASH('b')]: info, [HASH('f')]: { ...info, mimeType: 'font/woff2', font: { family: 'Lobster', weight: 400, italic: false } } } };
  // The values above are written short: made whole as the app does when it opens a file.
  doc = repairDocument(doc).doc;
  expect(validateDocument(doc)).toEqual([]);
  return { doc, page1, page2, parts, icons, hidden, home, link, detail, next, button, set, off, on, lonely, icon, otherIcon, secret };
}

const registersOf = (doc: Document): Register[] => registersFromDocument(doc, { last: makeClock(0, 0, 'x'), clientId: 'x' }, 1000);
const given = (registers: Register[], start?: string): Register[] => {
  const scope = prototypeScope(registers, start);
  return registers.filter((register) => scope.has(register.k));
};
const build = (doc: Document, registers: Register[]): Document => documentFromRegisters(registers, { id: doc.id, name: 'x' });

describe('what a prototype can reach', () => {
  it('is the pages with a flow and those they go to, and of the others only the components they need', () => {
    const s = sample();
    const all = registersOf(s.doc);
    const scope = prototypeScope(all);
    expect([...scope.pages].sort()).toEqual([s.page1, s.page2].sort());
    for (const id of [s.home, s.link, s.button, s.detail, s.next, s.parts, s.set, s.off, s.on, s.icons, s.icon]) expect(scope.nodes.has(id), s.doc.nodes[id]?.name).toBe(true);
    for (const id of [s.hidden, s.secret, s.lonely, s.otherIcon]) expect(scope.nodes.has(id), s.doc.nodes[id]?.name).toBe(false);

    const text = JSON.stringify(given(all));
    for (const secret of ['Secret plans', 'Private', 'Unused component', 'Say hello', 'For developers', HASH('b')]) expect(text).not.toContain(secret);
    expect(text).toContain(HASH('a'));
    expect(text).toContain(HASH('f'));
  });

  it('makes a document whose layers are as they are in the whole file', () => {
    const s = sample();
    const all = registersOf(s.doc);
    const part = build(s.doc, given(all));
    expect(validateDocument(part)).toEqual([]);
    const whole = build(s.doc, all);
    const shown = getDescendantIds(whole, s.page1).concat(getDescendantIds(whole, s.page2), getDescendantIds(whole, s.set));
    expect(shown.length).toBeGreaterThan(5);
    for (const id of shown) expect({ ...part.nodes[id], slideNotes: undefined, annotations: [] }).toEqual({ ...whole.nodes[id], slideNotes: undefined, annotations: [] });
    expect(part.variables).toEqual(whole.variables);
    expect(part.styles).toEqual(whole.styles);
  });

  it('plays the same: to a frame on another page, and a component to its other state', () => {
    const s = sample();
    const part = build(s.doc, given(registersOf(s.doc)));
    const click = (player: Player, x: number, y: number): void => {
      player.pointerMove({ x, y });
      player.pointerDown({ x, y });
      player.pointerUp({ x, y });
      player.advance(performance.now() + 5000);
    };
    const player = new Player({ doc: part, startId: s.home, measurer: approximateMeasurer, viewport: null });
    player.advance(performance.now());
    player.restart();
    click(player, 150, 150);
    expect((player.doc.nodes[s.button] as { componentId?: string }).componentId).toBe(s.on);
    click(player, 20, 20);
    expect(player.screenId).toBe(s.detail);
  });

  it('includes the page of the frame a link starts on, and without a flow the first page with a frame', () => {
    const s = sample();
    const all = registersOf(s.doc);
    expect(prototypeScope(all, s.secret).pages.has(s.hidden)).toBe(true);
    // Only a frame can be started on: naming a page, or nothing there is, gives nothing more.
    for (const start of [s.hidden, 'nothing', '__proto__']) expect(prototypeScope(all, start).pages.has(s.hidden)).toBe(false);

    // A component's ID is given to everyone; its page is not.
    for (const start of [s.on, s.set]) expect([...prototypeScope(all, start).nodes].sort()).toEqual([...prototypeScope(all).nodes].sort());

    const noFlow = { ...s.doc, nodes: { ...s.doc.nodes, [s.page1]: { ...s.doc.nodes[s.page1], flows: [] } } } as Document;
    expect(prototypeScope(registersOf(noFlow)).pages.has(s.page1)).toBe(true);
    expect(prototypeScope(registersOf(noFlow)).pages.has(s.hidden)).toBe(false);
  });

  it('survives anything in the registers: circles, missing parents, values of any kind', () => {
    const c = '1';
    const node = (id: string, values: Record<string, unknown>): Register[] => Object.entries({ '@': true, ...values }).map(([prop, v]) => ({ k: `n:${id}:${prop}`, v, c }));
    const odd = [
      ...node('p', { type: 'PAGE', flows: [null, 5, { startId: 7 }, { startId: 'a' }] }),
      ...node('a', { type: 'FRAME', parentId: 'b', reactions: { x: [null, { type: 'NAVIGATE', destinationId: 'a' }] } }),
      ...node('b', { type: 'FRAME', parentId: 'a' }),
      ...node('lost', { type: 'FRAME', parentId: 'nowhere' }),
      ...node('gone', { '@': false, type: 'FRAME', parentId: 'p', name: 'Deleted' }),
      ...node('under', { type: 'FRAME', parentId: 'gone' }),
      { k: 'nonsense', v: 1, c },
    ];
    const scope = prototypeScope(odd);
    expect([...scope.nodes].sort()).toEqual(['p']);
    expect(scope.has('nonsense')).toBe(false);
  });
});

describe('live changes to what a prototype can reach', () => {
  it('sends what changed, all of what comes within reach, and the leaving of what goes', () => {
    const s = sample();
    let seq = 0;
    let stored: StoredRegister[] = registersOf(s.doc).map((register) => ({ ...register, s: ++seq }));
    const set = (k: string, v: unknown): void => {
      stored = [...stored.filter((register) => register.k !== k), { k, v, c: makeClock(2000 + seq, 0, 'x'), s: ++seq }];
    };
    const viewer = stored.filter((register) => prototypeScope(stored).has(register.k));
    let before = watch(prototypeScope(stored), seq);
    const tell = (): string[] => {
      const scope = prototypeScope(stored);
      const ops = prototypeChanges(stored, before, scope);
      before = watch(scope, seq, before);
      viewer.push(...ops);
      return ops.map((register) => register.k);
    };
    const same = (): void => {
      // The viewer's copy, merged as the app merges it, has the same pages as someone who opens the prototype now.
      const latest = new Map<string, Register>();
      for (const register of viewer) if (!latest.has(register.k) || register.c >= latest.get(register.k)!.c) latest.set(register.k, register);
      const theirs = build(s.doc, [...latest.values()]);
      const fresh = build(s.doc, stored.filter((register) => before.scope.has(register.k)));
      for (const page of before.scope.pages) expect(getDescendantIds(theirs, page).map((id) => theirs.nodes[id])).toEqual(getDescendantIds(fresh, page).map((id) => fresh.nodes[id]));
    };

    set(`n:${s.secret}:name`, 'More secrets');
    set(`n:${s.home}:slideNotes`, 'Whisper');
    expect(tell()).toEqual([]);
    set(`n:${s.home}:name`, 'Start');
    expect(tell()).toEqual([`n:${s.home}:name`]);

    // A connection into the private page: all of it comes, though it did not change now.
    set(`n:${s.link}:reactions`, [{ id: 'r', trigger: newTrigger('ON_CLICK'), actions: [newAction('NAVIGATE', { destinationId: s.secret })] }]);
    const came = tell();
    expect(came).toContain(`n:${s.secret}:name`);
    expect(came).toContain(`n:${s.hidden}:@`);
    expect(came).toContain(`a:${HASH('b')}`);
    same();

    // A layer deleted, and brought back: its properties, set long ago, come with it.
    set(`n:${s.button}:@`, false);
    const left = tell();
    expect(left).toContain(`n:${s.button}:@`);
    expect(left.every((key) => ['@', 'parentId'].includes((parseKey(key) as { prop: string }).prop))).toBe(true);
    same();
    set(`n:${s.button}:@`, true);
    expect(tell()).toContain(`n:${s.button}:x`);
    same();

    // A layer moved into a frame out of reach leaves, and where it went is not told; brought back, it is where it is.
    set(`n:${s.next}:parentId`, s.otherIcon);
    const told = viewer.length;
    expect(tell()).toEqual([`n:${s.next}:parentId`]);
    expect(JSON.stringify(viewer.slice(told))).not.toContain(s.otherIcon);
    same();
    set(`n:${s.next}:name`, 'Hidden now');
    expect(tell()).toEqual([]);
    set(`n:${s.link}:reactions`, [{ id: 'r', trigger: newTrigger('ON_CLICK'), actions: [newAction('NAVIGATE', { destinationId: s.otherIcon })] }]);
    expect(tell()).toContain(`n:${s.next}:parentId`);
    same();

    // What was given and is out of reach by now is still told of when it is deleted, so that it is not there when it comes back.
    expect(before.scope.nodes.has(s.secret)).toBe(false);
    set(`n:${s.secret}:@`, false);
    expect(tell()).toEqual([`n:${s.secret}:@`]);
    set(`n:${s.lonely}:@`, false);
    expect(tell()).toEqual([]);
    expect(isLayer(build(s.doc, viewer).nodes[s.home])).toBe(true);
  });
});
