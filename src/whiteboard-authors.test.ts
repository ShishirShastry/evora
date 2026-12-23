import { describe, expect, it } from 'vitest';
import {
  addBoardItem,
  addNextItem,
  authorName,
  BOARD_COLORS,
  boardTextOf,
  createDocument,
  duplicateNodes,
  getChildIds,
  getPages,
  getWorldBounds,
  isBoardItem,
  isText,
  parseFile,
  patchNode,
  serializeFile,
  setAuthor,
  showAuthors,
  STICKY_SIZE,
  toFile,
  validateDocument,
  type Document,
  type FrameNode,
  type NodeId,
  type TextNode,
} from './core';
import { makeClock, type Register } from './collab/protocol';
import { diffForSync, documentFromRegisters, opsFromPatch, RegisterMap, registersFromDocument } from './collab/registers';
import { InteractionController, type PointerInput } from './engine/input/controller';
import { boardSettings } from './state/boardSettings';
import { createEditorStore, type EditorStore } from './state/editorStore';

/** Who wrote a sticky note. */

function note(author?: string): { store: EditorStore; page: NodeId; id: NodeId } {
  const empty = createDocument('Board', 'WHITEBOARD');
  const page = getPages(empty)[0]!.id;
  const store = createEditorStore(empty);
  let id = '';
  store.getState().apply('Note', (doc) => {
    const made = addBoardItem(doc, page, { type: 'STICKY', ...(author ? { author } : {}) }, { x: 0, y: 0, width: STICKY_SIZE, height: STICKY_SIZE }, BOARD_COLORS[0]!);
    id = made.id;
    return made.doc;
  });
  return { store, page, id };
}
const docOf = (it: { store: EditorStore }): Document => it.store.getState().doc;
const nameOn = (doc: Document, id: NodeId): TextNode | undefined => getChildIds(doc, id).map((child) => doc.nodes[child]).filter(isText).find((text) => text.name === 'Author');
const boardOf = (doc: Document, id: NodeId): unknown => (doc.nodes[id] as FrameNode).board;

describe('the name on a sticky note', () => {
  it('is a display name on one line, and never an e-mail address', () => {
    expect(authorName('  Ada   Lovelace ')).toBe('Ada Lovelace');
    expect(authorName('Ada\n\u202eLovelace\u0000')).toBe('Ada Lovelace');
    expect(authorName('x'.repeat(500))).toHaveLength(60);
    for (const none of ['', '  ', '\u200b', null, undefined, 5, { name: 'Ada' }, 'ada@example.com', 'Ada <ada@example.com>', 'ada@localhost']) expect(authorName(none), String(none)).toBeNull();
    // Someone whose account is called after their address signs nothing.
    const it = note('ada@example.com');
    expect(JSON.stringify(docOf(it))).not.toContain('example.com');
    expect(boardOf(docOf(it), it.id)).toEqual({ type: 'STICKY' });
  });

  it('stands at the foot of the note, also when that grows, and is not what is written on it', () => {
    const it = note('Ada');
    expect(boardOf(docOf(it), it.id)).toEqual({ type: 'STICKY', author: 'Ada' });
    expect(boardTextOf(docOf(it), it.id)?.characters).toBe('');
    expect(getWorldBounds(docOf(it), it.id).height).toBe(STICKY_SIZE);
    const foot = (): number => {
      const [box, name] = [getWorldBounds(docOf(it), it.id), getWorldBounds(docOf(it), nameOn(docOf(it), it.id)!.id)];
      return box.y + box.height - name.y - name.height;
    };
    expect(foot()).toBe(12);
    it.store.getState().apply('Type', (doc) => patchNode(doc, boardTextOf(doc, it.id)!.id, { characters: 'word '.repeat(150) }));
    expect(getWorldBounds(docOf(it), it.id).height).toBeGreaterThan(STICKY_SIZE * 1.5);
    expect(foot()).toBeCloseTo(12, 5);
    const [text, name] = [getWorldBounds(docOf(it), boardTextOf(docOf(it), it.id)!.id), getWorldBounds(docOf(it), nameOn(docOf(it), it.id)!.id)];
    expect(text.y + text.height).toBeLessThanOrEqual(name.y);
    expect(validateDocument(docOf(it))).toEqual([]);
  });

  it('is hidden for one note and shown again', () => {
    const it = note('Ada');
    const before = docOf(it).nodes[it.id];
    it.store.getState().apply('Hide', (doc) => showAuthors(doc, [it.id], false));
    expect(boardOf(docOf(it), it.id)).toEqual({ type: 'STICKY', author: 'Ada', authorHidden: true });
    expect(nameOn(docOf(it), it.id)?.visible).toBe(false);
    expect((docOf(it).nodes[it.id] as FrameNode).paddingBottom).toBe(20);
    expect(showAuthors(docOf(it), [it.id], false)).toBe(docOf(it));
    it.store.getState().apply('Show', (doc) => showAuthors(doc, [it.id], true));
    expect(docOf(it).nodes[it.id]).toEqual(before);
    expect(nameOn(docOf(it), it.id)?.visible).toBe(true);
  });

  it('is kept in files and copies, and what a file says is checked', () => {
    const it = note('Ada');
    const copy = duplicateNodes(docOf(it), [it.id]);
    expect(boardOf(copy.doc, copy.ids[0]!)).toEqual({ type: 'STICKY', author: 'Ada' });
    const meta = { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
    const raw = JSON.parse(serializeFile(toFile(docOf(it), meta))) as { document: { nodes: Record<string, Record<string, unknown>> } };
    const read = (board: unknown): unknown => {
      raw.document.nodes[it.id]!.board = board;
      return boardOf(parseFile(raw).file.document, it.id);
    };
    expect(read({ type: 'STICKY', author: 'Ada', authorHidden: true })).toEqual({ type: 'STICKY', author: 'Ada', authorHidden: true });
    expect(read({ type: 'STICKY', author: 'ada@example.com', authorHidden: true })).toEqual({ type: 'STICKY' });
    expect(read({ type: 'STICKY', author: ['x'], authorHidden: 'yes' })).toEqual({ type: 'STICKY' });
  });

  it('is of whoever makes the note, also the next one from another’s', () => {
    const it = note('Ada');
    const next = addNextItem(docOf(it), it.page, it.id, 'RIGHT', 'ELBOW', 'Ben')!;
    expect(boardOf(next.doc, next.id)).toEqual({ type: 'STICKY', author: 'Ben' });
    expect(nameOn(next.doc, next.id)?.characters).toBe('Ben');
    const unsigned = addNextItem(docOf(it), it.page, it.id, 'RIGHT', 'ELBOW')!;
    expect(boardOf(unsigned.doc, unsigned.id)).toEqual({ type: 'STICKY' });
    expect(nameOn(unsigned.doc, unsigned.id)).toBeUndefined();

    it.store.getState().setViewport({ x: 0, y: 0, zoom: 1 });
    const controller = new InteractionController(it.store, { requestRender: () => undefined, setCursor: () => undefined });
    boardSettings.setState({ author: 'Cy' });
    it.store.getState().setTool('sticky');
    const at: PointerInput = { x: 600, y: 600, button: 0, shiftKey: false, altKey: false, ctrlKey: false, detail: 1 };
    controller.pointerDown(at);
    controller.pointerUp(at);
    boardSettings.setState({ author: null });
    expect(boardOf(docOf(it), it.store.getState().selection[0]!)).toEqual({ type: 'STICKY', author: 'Cy' });
    expect(it.store.getState().editingTextId).toBe(boardTextOf(docOf(it), it.store.getState().selection[0]!)!.id);
  });

  it('holds when one hides it while another writes, and another signs', () => {
    const it = note('Ada');
    const start = docOf(it);
    const [ada, ben] = [createEditorStore(start), createEditorStore(start)];
    ada.getState().apply('Hide', (doc) => showAuthors(doc, [it.id], false));
    ben.getState().apply('Type', (doc) => patchNode(doc, boardTextOf(doc, it.id)!.id, { characters: 'word '.repeat(150) }));
    ben.getState().apply('Add', (doc) => {
      const made = addBoardItem(doc, it.page, { type: 'STICKY' }, { x: 500, y: 0, width: 200, height: 200 }, BOARD_COLORS[1]!);
      return setAuthor(made.doc, made.id, 'Ben');
    });
    const sent = (from: EditorStore, clientId: string): Register[] =>
      opsFromPatch(diffForSync(start, from.getState().doc)!, from.getState().doc, { last: makeClock(1000, 0, clientId), clientId }, 1000);
    const map = new RegisterMap();
    map.merge([...registersFromDocument(start, { last: makeClock(0, 0, 'server'), clientId: 'server' }, 1), ...sent(ben, 'ben'), ...sent(ada, 'ada')]);
    const merged = createEditorStore(documentFromRegisters(map, { id: start.id, name: start.name }));
    merged.getState().apply('Rename', (doc) => patchNode(doc, it.id, { name: 'x' }));
    const doc = merged.getState().doc;
    expect(validateDocument(doc)).toEqual([]);
    expect(boardOf(doc, it.id)).toEqual({ type: 'STICKY', author: 'Ada', authorHidden: true });
    expect(nameOn(doc, it.id)?.visible).toBe(false);
    expect(boardTextOf(doc, it.id)?.characters.length).toBe(750);
    const others = Object.values(doc.nodes).filter((node) => isBoardItem(node) && node.id !== it.id);
    expect(others).toHaveLength(1);
    expect(nameOn(doc, others[0]!.id)?.characters).toBe('Ben');
  });
});
