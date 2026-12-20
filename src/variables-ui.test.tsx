// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { addLayer, addMode, createCollection, createDocument, createVariable, getPages, type Document } from './core';
import { ImageCache } from './engine/images/imageCache';
import { MemoryStorage } from './persistence/storage';
import { createEditorStore, type EditorStore } from './state/editorStore';
import { EditorContext, type EditorContextValue } from './ui/editor/EditorContext';
import { VariablesDialog, VariablesSection } from './ui/panels/TokenSections';
import { modeFromFileName } from './ui/panels/VariableTools';

/** The variables dialog and section, rendered: search and filters, modes, duplicating, and the selection tools. */

afterEach(cleanup);

function editor(store: EditorStore): EditorContextValue {
  return { store, app: {} as never, controller: { current: null }, storage: new MemoryStorage(), images: new ImageCache(async () => null), placeFiles: async () => undefined, pickImage: async () => null };
}

function setup(): { store: EditorStore; collection: string; rect: string } {
  let doc: Document = createDocument('UI');
  const page = getPages(doc)[0]!.id;
  const made = addLayer(doc, 'RECTANGLE', page, { width: 10, height: 10 });
  doc = made.doc;
  const c = createCollection(doc, 'Theme');
  doc = c.doc;
  doc = createVariable(doc, c.id, 'COLOR', 'color/brand', { r: 1, g: 0, b: 0 })!.doc;
  doc = createVariable(doc, c.id, 'FLOAT', 'space/md', 8)!.doc;
  return { store: createEditorStore(doc), collection: c.id, rect: made.id };
}

describe('variables UI', () => {
  it('searches, filters by type, duplicates variables and modes and changes the default mode', () => {
    const { store, collection } = setup();
    render(
      <EditorContext.Provider value={editor(store)}>
        <VariablesDialog onClose={() => undefined} />
      </EditorContext.Provider>,
    );
    const names = () => screen.getAllByLabelText(/^Name of variable /).map((input) => (input as HTMLInputElement).value);
    expect(names()).toEqual(['color/brand', 'space/md']);
    fireEvent.change(screen.getByLabelText('Search variables'), { target: { value: 'space' } });
    expect(names()).toEqual(['space/md']);
    fireEvent.change(screen.getByLabelText('Search variables'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Filter by type'), { target: { value: 'COLOR' } });
    expect(names()).toEqual(['color/brand']);
    fireEvent.change(screen.getByLabelText('Filter by type'), { target: { value: '' } });
    fireEvent.click(screen.getByLabelText('Duplicate variable space/md'));
    expect(names()).toEqual(['color/brand', 'space/md', 'space/md copy']);
    fireEvent.click(screen.getByLabelText('Duplicate mode Mode 1'));
    const modes = () => store.getState().doc.variableCollections[collection]!.modes.map((mode) => mode.name);
    expect(modes()).toEqual(['Mode 1', 'Mode 1 copy']);
    fireEvent.click(screen.getByLabelText('Make Mode 1 copy the default mode'));
    expect(modes()).toEqual(['Mode 1 copy', 'Mode 1']);
    fireEvent.click(screen.getByLabelText('Hide collection from publishing'));
    expect(store.getState().doc.variableCollections[collection]!.hiddenFromPublishing).toBe(true);
    expect(screen.getByLabelText('Export tokens')).toBeTruthy();
  });

  it('offers a mode on any layer, not only frames, and the selection tools', () => {
    const { store, collection, rect } = setup();
    store.getState().apply('Mode', (doc) => addMode(doc, collection, 'Dark')!.doc);
    render(
      <EditorContext.Provider value={editor(store)}>
        <VariablesSection layers={[store.getState().doc.nodes[rect] as never]} />
      </EditorContext.Provider>,
    );
    const dark = store.getState().doc.variableCollections[collection]!.modes[1]!.id;
    fireEvent.change(screen.getByLabelText('Theme mode'), { target: { value: dark } });
    expect(store.getState().doc.nodes[rect]!.variableModes).toEqual({ [collection]: dark });
    expect(screen.getByText('Create variables from selection')).toBeTruthy();
  });

  it('reads the mode of a token file from its name', () => {
    expect(modeFromFileName('Theme.Dark.tokens.json')).toBe('Dark');
    expect(modeFromFileName('light.json')).toBe('light');
  });
});
