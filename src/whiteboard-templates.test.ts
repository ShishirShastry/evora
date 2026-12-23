import { describe, expect, it } from 'vitest';
import {
  addTemplate,
  approximateMeasurer,
  BOARD_TEMPLATES,
  connectorLabelOf,
  createDocument,
  createPage,
  getChildIds,
  getDescendantIds,
  getPages,
  getWorldBounds,
  isConnector,
  isConnectorLabel,
  isFrame,
  isNote,
  isText,
  parseFile,
  rectsIntersect,
  restoreLayout,
  serializeFile,
  setNodes,
  toFile,
  validateDocument,
  type Document,
  type NodeId,
} from './core';
import { makeClock, type Register } from './collab/protocol';
import { diffForSync, documentFromRegisters, opsFromPatch, RegisterMap, registersFromDocument } from './collab/registers';
import { putTemplate } from './state/boardTemplates';
import { createEditorStore, type EditorStore } from './state/editorStore';

function blank(): { store: EditorStore; page: NodeId } {
  const doc = createDocument('Board', 'WHITEBOARD');
  const store = createEditorStore(doc);
  store.getState().setCanvasSize({ width: 1200, height: 800 });
  return { store, page: getPages(doc)[0]!.id };
}
const contentOf = (doc: Document, page: NodeId) => getDescendantIds(doc, page).map((id) => doc.nodes[id]!);

describe.each(BOARD_TEMPLATES)('the template %s', (template) => {
  it('is made of ordinary layers that lie as they should, in one step', () => {
    const { store, page } = blank();
    putTemplate(store, template);
    const { doc, undoStack, viewport, selection } = store.getState();
    expect(validateDocument(doc)).toEqual([]);
    expect(undoStack).toHaveLength(1);
    expect(selection).toEqual([]);
    expect(viewport.zoom).toBeLessThan(1.5);
    const notes = contentOf(doc, page).filter(isNote);
    expect(notes.length).toBeGreaterThan(5);
    // No two notes or shapes lie on each other, and those in a section are inside it.
    notes.forEach((note, i) => {
      const box = getWorldBounds(doc, note.id);
      for (const other of notes.slice(i + 1)) expect(rectsIntersect(box, getWorldBounds(doc, other.id)), `${note.name} and ${other.name}`).toBe(false);
      const parent = doc.nodes[note.parentId];
      if (!isFrame(parent)) return;
      const around = getWorldBounds(doc, parent.id);
      expect(box.x >= around.x && box.y >= around.y && box.x + box.width <= around.x + around.width && box.y + box.height <= around.y + around.height, note.name).toBe(true);
    });
    // Each connector joins two things that are there.
    for (const wire of contentOf(doc, page).filter(isConnector)) {
      expect(isNote(doc.nodes[wire.connector.start!.nodeId])).toBe(true);
      expect(isNote(doc.nodes[wire.connector.end!.nodeId])).toBe(true);
    }
    // It is at rest: nothing moves at the next edit, nor when the file is opened again.
    expect(restoreLayout({ ...doc, nodes: {} }, doc, approximateMeasurer).nodes).toEqual(doc.nodes);
    const meta = { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
    expect(parseFile(JSON.parse(serializeFile(toFile(doc, meta)))).file.document.nodes).toEqual(doc.nodes);
    store.getState().undo();
    expect(getChildIds(store.getState().doc, page)).toEqual([]);
  });

  it('goes beside what is there already, on the page that is shown', () => {
    const { store, page } = blank();
    putTemplate(store, 'KANBAN');
    const before = new Set(getChildIds(store.getState().doc, page));
    putTemplate(store, template);
    const { doc } = store.getState();
    const right = Math.max(...[...before].map((id) => getWorldBounds(doc, id)).map((box) => box.x + box.width));
    for (const id of getChildIds(doc, page)) if (!before.has(id)) expect(getWorldBounds(doc, id).x).toBeGreaterThan(right);

    const second = { ...createPage('Second', 'z'), pageKind: 'WHITEBOARD' as const };
    store.getState().apply('Page', (now) => setNodes(now, { [second.id]: second }));
    store.getState().setPage(second.id);
    putTemplate(store, template);
    expect(getChildIds(store.getState().doc, second.id).length).toBeGreaterThan(3);
  });
});

describe('templates', () => {
  it('writes yes and no on the flowchart’s connectors', () => {
    const { store, page } = blank();
    putTemplate(store, 'FLOWCHART');
    const { doc } = store.getState();
    const labels = contentOf(doc, page).filter(isConnectorLabel);
    expect(labels.map((label) => label.name).sort()).toEqual(['No', 'Yes']);
    for (const label of labels) expect(connectorLabelOf(doc, label.board.of)).toBe(label.id);
    expect(contentOf(doc, page).filter(isText).every((text) => !/lorem/i.test(text.characters))).toBe(true);
  });

  it('is not put into a file that may only be looked at', () => {
    const { store, page } = blank();
    store.getState().setReadOnly(true);
    putTemplate(store, 'KANBAN');
    expect(getChildIds(store.getState().doc, page)).toEqual([]);
  });

  it('keeps both when two people each start with one at the same moment', () => {
    const start = createDocument('Board', 'WHITEBOARD');
    const page = getPages(start)[0]!.id;
    const map = new RegisterMap();
    map.merge(registersFromDocument(start, { last: makeClock(0, 0, 'server'), clientId: 'server' }, 1));
    for (const [name, template] of [['ada', 'FLOWCHART'], ['ben', 'MIND_MAP']] as const) {
      const store = createEditorStore(start);
      store.getState().apply('Template', (doc) => addTemplate(doc, page, template, { x: 0, y: 0 }).doc);
      map.merge(opsFromPatch(diffForSync(start, store.getState().doc)!, store.getState().doc, { last: makeClock(1000, 0, name), clientId: name }, 1000) as Register[]);
    }
    const merged = createEditorStore(documentFromRegisters(map, { id: start.id, name: start.name }));
    expect(validateDocument(merged.getState().doc)).toEqual([]);
    expect(contentOf(merged.getState().doc, page).filter(isConnector)).toHaveLength(7 + 12);
    merged.getState().apply('Rename', (doc) => setNodes(doc, { [page]: { ...doc.nodes[page]!, name: 'Ours' } as never }));
    expect(validateDocument(merged.getState().doc)).toEqual([]);
  });
});
