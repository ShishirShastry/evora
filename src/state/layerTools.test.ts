import { describe, expect, it, vi } from 'vitest';
import { addLayer, addPage, createDocument, getPages, type Document, type NodeId } from '../core';
import { batchRename, batchRenameNames, expandRenamePattern, panelOrder, previewBatchRename, DEFAULT_BATCH_RENAME, type BatchRenameOptions } from './batchRename';
import { COMMANDS, commandForKey, getCommand, runCommand } from './commands';
import { createEditorStore } from './editorStore';
import { layerKinds, searchLayers, selectResults } from './layerSearch';

function fixture(): { doc: Document; page1: NodeId; page2: NodeId; ids: Record<string, NodeId> } {
  let doc = createDocument('T');
  const page1 = getPages(doc)[0]!.id;
  const ids: Record<string, NodeId> = {};
  const add = (key: string, type: Parameters<typeof addLayer>[1], parent: NodeId, props: Parameters<typeof addLayer>[3] = {}): NodeId => {
    const r = addLayer(doc, type, parent, props);
    doc = r.doc;
    ids[key] = r.id;
    return r.id;
  };
  const card = add('card', 'FRAME', page1, { name: 'Card' });
  add('title', 'TEXT', card, { name: 'Title', characters: 'Hello world' } as never);
  add('button', 'RECTANGLE', card, { name: 'Button bg' });
  add('comp', 'FRAME', page1, { name: 'Button', kind: 'COMPONENT' } as never);
  add('photo', 'RECTANGLE', page1, { name: 'Photo', fills: [{ type: 'IMAGE', assetId: 'a', scaleMode: 'FILL', visible: true, opacity: 1 }] } as never);
  const p2 = addPage(doc, 'Second');
  doc = p2.doc;
  add('other', 'ELLIPSE', p2.id, { name: 'Other button' });
  return { doc, page1, page2: p2.id, ids };
}

describe('layer search', () => {
  it('finds by name in the page, case-insensitively, with the path', () => {
    const { doc, page1, ids } = fixture();
    const results = searchLayers(doc, 'button', { scope: 'PAGE', pageId: page1 });
    expect(results.map((r) => r.id)).toEqual([ids.comp, ids.button]);
    expect(results[1]!.path).toEqual(['Card']);
    expect(results[1]!.pageName).toBe('Page 1');
  });

  it('searches all pages and matches case when asked', () => {
    const { doc, page1, page2, ids } = fixture();
    const all = searchLayers(doc, 'button', { scope: 'FILE', pageId: page1 });
    expect(all.map((r) => r.id)).toContain(ids.other);
    expect(all.find((r) => r.id === ids.other)!.pageId).toBe(page2);
    expect(searchLayers(doc, 'Button', { scope: 'FILE', pageId: page1, matchCase: true }).map((r) => r.id)).toEqual([ids.comp, ids.button]);
  });

  it('filters by type, and lists every layer of a type for an empty query', () => {
    const { doc, page1, ids } = fixture();
    expect(searchLayers(doc, '', { scope: 'PAGE', pageId: page1 })).toEqual([]);
    expect(searchLayers(doc, '', { scope: 'PAGE', pageId: page1, kinds: ['COMPONENT'] }).map((r) => r.id)).toEqual([ids.comp]);
    expect(searchLayers(doc, '', { scope: 'PAGE', pageId: page1, kinds: ['IMAGE'] }).map((r) => r.id)).toEqual([ids.photo]);
    expect(searchLayers(doc, 'button', { scope: 'PAGE', pageId: page1, kinds: ['SHAPE'] }).map((r) => r.id)).toEqual([ids.button]);
    expect(layerKinds(doc.nodes[ids.photo!] as never)).toEqual(['SHAPE', 'IMAGE']);
  });

  it('finds text content only when asked', () => {
    const { doc, page1, ids } = fixture();
    expect(searchLayers(doc, 'world', { scope: 'PAGE', pageId: page1 })).toEqual([]);
    const found = searchLayers(doc, 'world', { scope: 'PAGE', pageId: page1, textContent: true });
    expect(found.map((r) => [r.id, r.matchedIn])).toEqual([[ids.title, 'text']]);
  });

  it('selects results, going to their page', () => {
    const { doc, page1, ids } = fixture();
    const store = createEditorStore(doc);
    const results = searchLayers(doc, 'other', { scope: 'FILE', pageId: page1 });
    selectResults(store, results);
    expect(store.getState().pageId).toBe(results[0]!.pageId);
    expect(store.getState().selection).toEqual([ids.other]);
  });
});

describe('batch rename', () => {
  const opts = (patch: Partial<BatchRenameOptions>): BatchRenameOptions => ({ ...DEFAULT_BATCH_RENAME, ...patch });

  it('expands $&, $n, $nn, $N and $$', () => {
    expect(expandRenamePattern('$& $n/$N $nn $nnn $$', 'Box', 7, 12)).toBe('Box 7/12 07 007 $');
  });

  it('numbers ascending and descending from the start number', () => {
    expect(batchRenameNames(['a', 'b', 'c'], opts({ renameTo: 'Item $n', start: 1 })).names).toEqual(['Item 1', 'Item 2', 'Item 3']);
    expect(batchRenameNames(['a', 'b', 'c'], opts({ renameTo: 'Item $nn', start: 8, order: 'descending' })).names).toEqual(['Item 10', 'Item 09', 'Item 08']);
  });

  it('finds and replaces, plain or with a regular expression', () => {
    expect(batchRenameNames(['Button bg', 'button.x'], opts({ match: 'button', replace: 'Btn' })).names).toEqual(['Btn bg', 'Btn.x']);
    expect(batchRenameNames(['a.b'], opts({ match: '.', replace: '$&-' })).names).toEqual(['a$&-b']);
    expect(batchRenameNames(['Icon 12', 'Icon 3'], opts({ match: '(\\w+) (\\d+)', replace: '$2-$1', regex: true })).names).toEqual(['12-Icon', '3-Icon']);
    expect(batchRenameNames(['x'], opts({ match: '(', regex: true })).error).toBeTruthy();
    // A name that would be empty is kept.
    expect(batchRenameNames(['x'], opts({ renameTo: '', match: 'x', replace: '' })).names).toEqual(['x']);
  });

  it('renames the selection in panel order as one undo step', () => {
    const { doc, ids } = fixture();
    const store = createEditorStore(doc);
    const chosen = [ids.photo!, ids.card!, ids.comp!];
    expect(panelOrder(doc, chosen)).toEqual([ids.photo, ids.comp, ids.card]);
    expect(previewBatchRename(doc, chosen, opts({ renameTo: 'L$n' })).rows.map((r) => r.to)).toEqual(['L1', 'L2', 'L3']);
    const before = store.getState().undoStack.length;
    expect(batchRename(store, chosen, opts({ renameTo: '$& $n' }))).toBe(3);
    expect(store.getState().undoStack.length).toBe(before + 1);
    expect(store.getState().doc.nodes[ids.card!]!.name).toBe('Card 3');
    store.getState().undo();
    expect(store.getState().doc.nodes[ids.card!]!.name).toBe('Card');
  });
});

describe('layer shortcuts', () => {
  const key = (code: string, mods: { ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean } = {}) =>
    commandForKey({ code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods })?.id;

  it('binds Ctrl+R to rename and Ctrl+Alt+F to find layers, leaving Ctrl+F to find text', () => {
    expect(key('KeyR', { ctrlKey: true })).toBe('object.rename');
    expect(key('KeyR', { ctrlKey: true, altKey: true })).toBe('object.rename');
    expect(key('KeyF', { ctrlKey: true, altKey: true })).toBe('edit.findLayers');
    expect(key('KeyF', { ctrlKey: true })).toBe('edit.find');
  });

  it('has no key bound to two commands', () => {
    const seen = new Map<string, string>();
    const clashes: string[] = [];
    for (const command of COMMANDS) {
      for (const k of command.keys ?? []) {
        const id = `${k.ctrl ? 'C' : ''}${k.shift ? 'S' : ''}${k.alt ? 'A' : ''}+${k.code}`;
        const other = seen.get(id);
        if (other && other !== command.id) clashes.push(`${id}: ${other} / ${command.id}`);
        seen.set(id, command.id);
      }
    }
    expect(clashes).toEqual([]);
  });

  it('renames one layer inline and asks for the dialog for several', () => {
    const { doc, ids } = fixture();
    const store = createEditorStore(doc);
    const rename = getCommand('object.rename')!;
    const app = {} as never;
    store.getState().setSelection([ids.card!]);
    runCommand(rename, { store, app });
    expect(store.getState().renamingId).toBe(ids.card);
    store.getState().setRenaming(null);
    let asked = 0;
    const listener = (): void => void asked++;
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    target.addEventListener('evora:batch-rename', listener);
    store.getState().setSelection([ids.card!, ids.comp!]);
    runCommand(rename, { store, app });
    vi.unstubAllGlobals();
    expect(asked).toBe(1);
    expect(store.getState().renamingId).toBeNull();
  });
});
