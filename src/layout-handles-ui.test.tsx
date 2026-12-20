// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { addLayer, createDocument, getLayer, getPages, type Document, type FrameNode, type LayerNode, type NodeId } from './core';
import { ImageCache } from './engine/images/imageCache';
import { MemoryStorage } from './persistence/storage';
import { createEditorStore, type EditorStore } from './state/editorStore';
import { EditorContext, type EditorContextValue } from './ui/editor/EditorContext';
import { SpacingValueEditor } from './ui/editor/SpacingValueEditor';
import { DesignPanel } from './ui/panels/DesignPanel';

/** The aspect-ratio lock, the frame presets and the padding field, rendered. */

afterEach(cleanup);

function editor(store: EditorStore): EditorContextValue {
  return { store, app: {} as never, controller: { current: null }, storage: new MemoryStorage(), images: new ImageCache(async () => null), placeFiles: async () => undefined, pickImage: async () => null };
}

function setup(type: 'RECTANGLE' | 'FRAME' = 'RECTANGLE', props = {}): { store: EditorStore; id: NodeId; pageId: NodeId } {
  const doc: Document = createDocument('UI');
  const pageId = getPages(doc)[0]!.id;
  const made = addLayer(doc, type, pageId, { x: 0, y: 0, width: 200, height: 100, ...props });
  const store = createEditorStore(made.doc);
  store.getState().setCanvasSize({ width: 800, height: 600 });
  store.getState().setSelection([made.id]);
  return { store, id: made.id, pageId };
}

const mount = (store: EditorStore) =>
  render(
    <EditorContext.Provider value={editor(store)}>
      <DesignPanel />
    </EditorContext.Provider>,
  );

const layer = (store: EditorStore, id: NodeId): LayerNode => getLayer(store.getState().doc, id) as LayerNode;

describe('aspect-ratio lock in the design panel', () => {
  it('locks proportions, so a typed width changes the height to match', () => {
    const { store, id } = setup();
    mount(store);
    const lock = screen.getByRole('button', { name: 'Constrain proportions' });
    expect(lock.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(lock);
    expect(layer(store, id).constrainProportions).toBe(true);
    expect(screen.getByRole('button', { name: 'Constrain proportions' }).getAttribute('aria-pressed')).toBe('true');
    const width = screen.getByLabelText('Width') as HTMLInputElement;
    fireEvent.focus(width);
    fireEvent.change(width, { target: { value: '300' } });
    fireEvent.keyDown(width, { key: 'Enter' });
    expect([layer(store, id).width, layer(store, id).height]).toEqual([300, 150]);
    const height = screen.getByLabelText('Height') as HTMLInputElement;
    fireEvent.focus(height);
    fireEvent.change(height, { target: { value: '50' } });
    fireEvent.keyDown(height, { key: 'Enter' });
    expect([layer(store, id).width, layer(store, id).height]).toEqual([100, 50]);
    fireEvent.click(screen.getByRole('button', { name: 'Constrain proportions' }));
    expect(layer(store, id).constrainProportions).toBeUndefined();
  });
});

describe('frame presets', () => {
  it('lists presets while the Frame tool is active and adds the one clicked', () => {
    const { store, pageId } = setup();
    store.getState().setSelection([]);
    store.getState().setTool('frame');
    mount(store);
    expect(screen.getByRole('region', { name: 'Frame presets' })).toBeTruthy();
    // Phone is open; the other groups open on a click.
    fireEvent.click(screen.getByRole('button', { name: 'Paper' }));
    fireEvent.click(screen.getByRole('button', { name: /^A4/ }));
    const state = store.getState();
    const made = getLayer(state.doc, state.selection[0] as NodeId) as FrameNode;
    expect(made).toMatchObject({ type: 'FRAME', name: 'A4', width: 595, height: 842, parentId: pageId });
    expect(state.tool).toBe('move');
  });

  it('resizes a frame to a preset and turns it to landscape', () => {
    const { store, id } = setup('FRAME', { width: 100, height: 300 });
    mount(store);
    const select = screen.getByLabelText('Resize to preset') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'iPhone 16' } });
    expect([layer(store, id).width, layer(store, id).height]).toEqual([393, 852]);
    expect((screen.getByLabelText('Resize to preset') as HTMLSelectElement).value).toBe('iPhone 16');
    fireEvent.click(screen.getByRole('button', { name: 'Landscape' }));
    expect([layer(store, id).width, layer(store, id).height]).toEqual([852, 393]);
    expect(screen.getByRole('button', { name: 'Landscape' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Portrait' }));
    expect([layer(store, id).width, layer(store, id).height]).toEqual([393, 852]);
  });
});

describe('typing a padding in on the canvas', () => {
  it('sets the padding on Enter, both opposite sides with Alt, and nothing on Escape', () => {
    const { store, id } = setup('FRAME', { layoutMode: 'HORIZONTAL', paddingTop: 10, paddingBottom: 10 });
    let done = 0;
    const view = render(<SpacingValueEditor store={store} request={{ id, zone: { kind: 'padding', side: 'top' }, value: 10, screen: { x: 50, y: 5 } }} onDone={() => done++} />);
    const field = screen.getByLabelText('Padding top') as HTMLInputElement;
    expect(field.value).toBe('10');
    fireEvent.change(field, { target: { value: '+14' } });
    fireEvent.keyDown(field, { key: 'Enter', altKey: true });
    expect(layer(store, id)).toMatchObject({ paddingTop: 24, paddingBottom: 24 });
    expect(done).toBe(1);
    view.unmount();
    render(<SpacingValueEditor store={store} request={{ id, zone: { kind: 'gap', index: 0 }, value: 0, screen: { x: 50, y: 5 } }} onDone={() => done++} />);
    const gap = screen.getByLabelText('Gap between items') as HTMLInputElement;
    fireEvent.change(gap, { target: { value: '99' } });
    fireEvent.keyDown(gap, { key: 'Escape' });
    fireEvent.blur(gap);
    expect((layer(store, id) as FrameNode).itemSpacing).toBe(0);
  });
});
