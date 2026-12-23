import { describe, expect, it } from 'vitest';
import {
  addPoll,
  addPollOption,
  addSlide,
  createDocument,
  deckForExport,
  duplicateNodes,
  getChildIds,
  getPages,
  heldResults,
  isPoll,
  patchNodes,
  pollOf,
  pollResultsOf,
  pollsOf,
  pollsOn,
  removePollOption,
  setPoll,
  setSlideTheme,
  settlePolls,
  showPolls,
  slideOf,
  slidesNotWritten,
  slidesOf,
  toFile,
  parseFile,
  type Document,
  type LayerNode,
  type NodeId,
  type PollNode,
  type RectangleNode,
  type TextNode,
} from './core';
import { createEditorStore } from './state/editorStore';
import { buildDocument, RegisterMap, registersFromDocument } from './collab/registers';
import { makeClock } from './collab/protocol';

/** Polls on slides (core/slides/polls.ts): what a poll's picture is made of, how it follows the poll and its results, and what files may say of one. */

function deck(): { doc: Document; pageId: NodeId; id: NodeId } {
  const made = createDocument('Deck', 'SLIDES');
  const pageId = getPages(made)[0]?.id as NodeId;
  const added = addPoll(made, pageId, slidesOf(made, pageId)[0]?.id ?? null);
  if (!added) throw new Error('no poll');
  return { doc: added.doc, pageId, id: added.id };
}
const poll = (doc: Document, id: NodeId): PollNode => doc.nodes[id] as PollNode;
const part = (doc: Document, id: NodeId, name: string): LayerNode => {
  const found = getChildIds(doc, id).map((child) => doc.nodes[child] as LayerNode).find((layer) => layer.pollPart === name);
  if (!found) throw new Error(`no ${name}`);
  return found;
};
const parts = (doc: Document, id: NodeId): (string | undefined)[] => getChildIds(doc, id).map((child) => (doc.nodes[child] as LayerNode).pollPart);

describe('a poll', () => {
  it('goes on a slide of its own, or on the current one when that is empty', () => {
    const { doc, pageId, id } = deck();
    expect(slidesOf(doc, pageId)).toHaveLength(2);
    expect(slideOf(doc, id)?.id).toBe(slidesOf(doc, pageId)[1]?.id);
    const blank = addSlide(doc, pageId, { layout: 'BLANK' });
    const second = addPoll(blank?.doc as Document, pageId, blank?.id as NodeId);
    expect(slidesOf(second?.doc as Document, pageId)).toHaveLength(3);
    expect(pollsOn(second?.doc as Document, blank?.id as NodeId).map((node) => node.id)).toEqual([second?.id]);
    expect(pollsOf(second?.doc as Document)).toHaveLength(2);
  });

  it('is drawn by its layers, which follow what it asks', () => {
    const { doc, id } = deck();
    expect(parts(doc, id)).toHaveLength(1 + 3 * 4);
    expect((part(doc, id, 'question') as TextNode).characters).toBe('What do you think?');
    expect(settlePolls(doc)).toBe(doc);
    const [first, second, third] = poll(doc, id).poll.options.map((option) => option.id) as [string, string, string];
    let next = setPoll(doc, id, { question: 'Ship it?' });
    expect((part(next, id, 'question') as TextNode).characters).toBe('Ship it?');
    next = addPollOption(next, id);
    expect(parts(next, id)).toHaveLength(1 + 4 * 4);
    next = removePollOption(next, id, second);
    expect(poll(next, id).poll.options.map((option) => option.id)).toEqual([first, third, expect.any(String)]);
    expect(() => part(next, id, `text:${second}`)).toThrow();
    // Never fewer than two, never more than six.
    for (let i = 0; i < 9; i++) next = addPollOption(next, id);
    expect(poll(next, id).poll.options).toHaveLength(6);
    for (const option of poll(next, id).poll.options) next = removePollOption(next, id, option.id);
    expect(poll(next, id).poll.options).toHaveLength(2);
    // Everything stays inside, with room at the foot.
    for (const child of getChildIds(next, id).map((each) => next.nodes[each] as LayerNode)) expect(child.y + child.height).toBeLessThan(poll(next, id).height);
  });

  it('puts right layers that were changed, removed or made twice', () => {
    const { doc, id } = deck();
    const option = poll(doc, id).poll.options[0]?.id as string;
    const text = part(doc, id, `text:${option}`);
    const twin = { ...text, id: 'twin' };
    const broken = { ...doc, nodes: { ...doc.nodes, twin, [text.id]: { ...text, x: 999 } as LayerNode } };
    const fixed = settlePolls(broken);
    expect(parts(fixed, id)).toHaveLength(13);
    expect(part(fixed, id, `text:${option}`).x).toBe(text.x);
  });

  it('shows results as bars, and those of its own only', () => {
    const { doc, id } = deck();
    const [a, b] = poll(doc, id).poll.options.map((option) => option.id) as [string, string];
    const results = { layer: id, voters: 4, votes: { [a]: 3, [b]: 1 } };
    expect(part(doc, id, `count:${a}`).visible).toBe(false);
    const closed = settlePolls(patchNodes(doc, { [id]: { pollResults: results } }));
    const width = poll(doc, id).width;
    expect((part(closed, id, `bar:${a}`) as RectangleNode).width).toBeCloseTo(width * 0.75);
    expect((part(closed, id, `count:${a}`) as TextNode).characters).toBe('3 (75%)');
    expect(part(closed, id, `count:${a}`).visible).toBe(true);
    // Live results over it, without a change to anything else; and none at all.
    const live = showPolls(closed, new Map([[id, { layer: id, voters: 1, votes: { [b]: 1 } }]]));
    expect((part(live, id, `bar:${b}`) as RectangleNode).width).toBeCloseTo(width);
    expect(part(live, id, `bar:${a}`).visible).toBe(false);
    expect(Object.keys(live.nodes).filter((each) => live.nodes[each] !== closed.nodes[each]).every((each) => /^(bar|count):/.test((live.nodes[each] as LayerNode).pollPart ?? ''))).toBe(true);
    expect(part(showPolls(closed, new Map([[id, null]])), id, `count:${a}`).visible).toBe(false);
    expect(showPolls(closed, new Map())).toBe(closed);
    // A copy has not been answered by anyone.
    const copy = duplicateNodes(closed, [id]);
    const copied = settlePolls(copy.doc);
    expect(heldResults(poll(copied, copy.ids[0] as NodeId))).toBeNull();
    expect(part(copied, copy.ids[0] as NodeId, `count:${a}`).visible).toBe(false);
    expect(part(copied, id, `count:${a}`).visible).toBe(true);
  });

  it('has its last results in a PDF of the deck even when nobody has edited the file since', () => {
    const { doc, pageId, id } = deck();
    const a = poll(doc, id).poll.options[0]?.id as string;
    const told = patchNodes(doc, { [id]: { pollResults: { layer: id, voters: 2, votes: { [a]: 1 } } } });
    expect((part(deckForExport(told, pageId), id, `count:${a}`) as TextNode).characters).toBe('1 (50%)');
  });

  it('follows the slide’s theme and its own size, in one undo step with them', () => {
    const { doc, id } = deck();
    const store = createEditorStore(doc);
    const slide = slideOf(doc, id)?.id as NodeId;
    const ink = (d: Document): unknown => (part(d, id, 'question') as TextNode).fills;
    store.getState().apply('Change theme', (d) => setSlideTheme(d, [slide], 'NIGHT'));
    expect(ink(store.getState().doc)).not.toEqual(ink(doc));
    store.getState().undo();
    expect(ink(store.getState().doc)).toEqual(ink(doc));
    store.getState().apply('Resize', (d) => patchNodes(d, { [id]: { width: 820, height: 400 } }));
    const small = store.getState().doc;
    expect(part(small, id, 'question').width).toBe(820);
    expect((part(small, id, 'question') as TextNode).fontSize).toBe(30);
    expect(settlePolls(small)).toBe(small);
  });

  it('comes back from a file and from shared registers as it was', () => {
    const { doc, id } = deck();
    const a = poll(doc, id).poll.options[0]?.id as string;
    const closed = settlePolls(patchNodes(setPoll(doc, id, { multiple: true }), { [id]: { pollResults: { layer: id, voters: 2, votes: { [a]: 1 } } } }));
    const opened = parseFile(JSON.parse(JSON.stringify(toFile(closed, { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' })))).file.document;
    expect(opened.nodes[id]).toEqual(closed.nodes[id]);
    const map = new RegisterMap();
    map.merge(registersFromDocument(closed, { last: makeClock(0, 0, 'test'), clientId: 'test' }));
    const shared = buildDocument(map, { id: closed.id, name: 'x' }).doc;
    expect(shared.nodes[id]).toEqual(closed.nodes[id]);
    expect(settlePolls(shared)).toBe(shared);
  });

  it('is told of when the file is saved for another application', () => {
    const { doc, id } = deck();
    expect(slidesNotWritten(doc)).toEqual([expect.stringMatching(/^Polls: /)]);
    expect(slidesNotWritten(patchNodes(doc, { [id]: { poll: undefined } }))).toEqual([]);
  });

  it('is only read from a file when it makes sense', () => {
    const options = [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }];
    expect(pollOf({ question: 'Q', options })).toEqual({ question: 'Q', options });
    for (const bad of [null, [], 'x', {}, { options: [options[0]] }, { options: [options[0], options[0]] }, { options: [...options, { id: 'a:b' }] }, { options: [null, null] }]) expect(pollOf(bad)).toBeNull();
    const long = pollOf({ question: `${'x'.repeat(500)}`, options: Array.from({ length: 20 }, (_, i) => ({ id: `o${i}`, text: 'line\nbreak '.repeat(50) })), multiple: 'yes' });
    expect(long?.question).toHaveLength(200);
    expect(long?.options).toHaveLength(6);
    expect(long?.options[0]?.text).toHaveLength(80);
    expect(long?.options[0]?.text).not.toContain('\n');
    expect(long?.multiple).toBeUndefined();
    expect(pollResultsOf({ layer: 'x', voters: -3, votes: { a: 2.7, b: 'many', 'c:d': 1 } })).toEqual({ layer: 'x', voters: 0, votes: { a: 2, b: 0 } });
    expect(pollResultsOf({ voters: 1, votes: {} })).toBeNull();
    expect(isPoll(undefined)).toBe(false);
  });
});
