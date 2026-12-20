// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { addLayer, createDocument, getPages, type Document, type NodeId } from '../../core';
import { openBatchRename } from '../../state/batchRename';
import { createEditorStore, type EditorStore } from '../../state/editorStore';
import { openLayerSearch } from '../../state/layerSearch';
import { BatchRenameMount } from '../editor/BatchRenameDialog';
import { EditorContext, type EditorContextValue } from '../editor/EditorContext';
import { LayerSearch } from './LayerSearch';

/** The layers panel's search and the batch rename dialog, driven as a user would. */

afterEach(cleanup);

function setup(): { store: EditorStore; ids: NodeId[] } {
  let doc: Document = createDocument('T');
  const page = getPages(doc)[0]!.id;
  const ids: NodeId[] = [];
  for (const name of ['Icon A', 'Icon B', 'Card']) {
    const r = addLayer(doc, 'RECTANGLE', page, { name });
    doc = r.doc;
    ids.push(r.id);
  }
  return { store: createEditorStore(doc), ids };
}

function mount(store: EditorStore, children: React.ReactNode) {
  const value = { store, app: {}, controller: { current: null } } as unknown as EditorContextValue;
  return render(<EditorContext.Provider value={value}>{children}</EditorContext.Provider>);
}

describe('LayerSearch', () => {
  it('opens on the find-layers event, lists matches, and selects with the keyboard', async () => {
    const { store, ids } = setup();
    mount(store, <LayerSearch />);
    expect(screen.getByRole('button', { name: 'Search layers' })).toBeTruthy();
    act(() => openLayerSearch());
    const field = screen.getByRole('textbox', { name: 'Find layers' });
    // The field has the keyboard as soon as the search is drawn (Ctrl+Alt+F), not one animation frame later.
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: 'icon' } });
    const options = within(screen.getByRole('listbox')).getAllByRole('option');
    // Top-most layer first, as in the layers panel.
    expect(options.map((o) => o.textContent)).toEqual(['Icon B', 'Icon A'].map((n) => expect.stringContaining(n)) as never);
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(store.getState().selection).toEqual([ids[0]]);
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    expect(new Set(store.getState().selection)).toEqual(new Set([ids[0], ids[1]]));
    fireEvent.click(screen.getByRole('button', { name: 'Close search' }));
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});

describe('BatchRenameDialog', () => {
  it('previews and renames the selection as one undo step', () => {
    const { store, ids } = setup();
    store.getState().setSelection(ids);
    mount(store, <BatchRenameMount />);
    act(() => openBatchRename());
    const dialog = screen.getByRole('dialog', { name: 'Rename 3 layers' });
    // The field marked to take the focus has it, not the Close button before it.
    expect(document.activeElement).toBe(within(dialog).getByLabelText('Rename to'));
    fireEvent.change(within(dialog).getByLabelText('Rename to'), { target: { value: 'Layer $nn of $N' } });
    expect(within(dialog).getByRole('list', { name: 'Preview' }).textContent).toContain('Layer 01 of 3');
    const before = store.getState().undoStack.length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    const names = ids.map((id) => store.getState().doc.nodes[id]!.name);
    expect(names).toEqual(['Layer 03 of 3', 'Layer 02 of 3', 'Layer 01 of 3']);
    expect(store.getState().undoStack.length).toBe(before + 1);
  });
});
