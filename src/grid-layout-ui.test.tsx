// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { addLayer, createDocument, getPages, type Document, type FrameNode, type LayerNode, type NodeId } from './core';
import { ImageCache } from './engine/images/imageCache';
import { drawGridTracks, gridFrameForSelection, trackEdges } from './engine/render/gridOverlay';
import { MemoryStorage } from './persistence/storage';
import { createEditorStore, type EditorStore } from './state/editorStore';
import { EditorContext, type EditorContextValue } from './ui/editor/EditorContext';
import { AutoLayoutSection } from './ui/panels/AutoLayoutSection';
import { allInGrid, GridChildSection } from './ui/panels/GridLayoutFields';

/** Grid Auto Layout in the properties panel and on the canvas overlay. */

afterEach(cleanup);

const now = (store: EditorStore): Document => store.getState().doc;

function editor(store: EditorStore): EditorContextValue {
  return { store, app: {} as never, controller: { current: null }, storage: new MemoryStorage(), images: new ImageCache(async () => null), placeFiles: async () => undefined, pickImage: async () => null };
}

function setup(): { store: EditorStore; frame: NodeId; kids: NodeId[] } {
  let doc = createDocument('Grid UI');
  const page = (getPages(doc)[0] as { id: NodeId }).id;
  const frame = addLayer(doc, 'FRAME', page, { width: 300, height: 200, layoutMode: 'HORIZONTAL' });
  doc = frame.doc;
  const kids: NodeId[] = [];
  for (let i = 0; i < 3; i++) {
    const kid = addLayer(doc, 'RECTANGLE', frame.id, { width: 20, height: 20 });
    doc = kid.doc;
    kids.push(kid.id);
  }
  return { store: createEditorStore(doc), frame: frame.id, kids };
}

const frameOf = (store: EditorStore, id: NodeId): FrameNode => now(store).nodes[id] as FrameNode;

describe('the grid fields of the Auto Layout section', () => {
  it('switches to Grid, edits tracks, counts and gaps', () => {
    const s = setup();
    const view = () => (
      <EditorContext.Provider value={editor(s.store)}>
        <AutoLayoutSection frames={[frameOf(s.store, s.frame)]} />
      </EditorContext.Provider>
    );
    const { rerender } = render(view());
    fireEvent.change(screen.getByLabelText('Layout direction'), { target: { value: 'GRID' } });
    expect(frameOf(s.store, s.frame).layoutMode).toBe('GRID');
    expect(frameOf(s.store, s.frame).gridColumnSizes).toHaveLength(3);
    rerender(view());
    expect(screen.queryByLabelText('Wrap')).toBeNull();
    expect(screen.queryByLabelText('Alignment along the layout')).toBeNull();
    const first = screen.getByLabelText('Column 1 size') as HTMLInputElement;
    fireEvent.focus(first);
    fireEvent.change(first, { target: { value: '120' } });
    fireEvent.keyDown(first, { key: 'Enter' });
    expect(frameOf(s.store, s.frame).gridColumnSizes?.[0]).toEqual({ type: 'FIXED', value: 120 });
    expect((now(s.store).nodes[s.kids[1] as NodeId] as LayerNode).x).toBe(120);
    rerender(view());
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    expect(frameOf(s.store, s.frame).gridRowSizes).toHaveLength(2);
    rerender(view());
    fireEvent.click(screen.getByRole('button', { name: 'Remove column 3' }));
    expect(frameOf(s.store, s.frame).gridColumnSizes).toHaveLength(2);
    // The third child now starts the second row.
    expect((now(s.store).nodes[s.kids[2] as NodeId] as LayerNode).y).toBe(20);
    rerender(view());
    const gap = screen.getByLabelText('Gap between rows') as HTMLInputElement;
    fireEvent.focus(gap);
    fireEvent.change(gap, { target: { value: '10' } });
    fireEvent.keyDown(gap, { key: 'Enter' });
    expect(frameOf(s.store, s.frame).counterAxisSpacing).toBe(10);
    s.store.getState().undo();
    expect(frameOf(s.store, s.frame).counterAxisSpacing).toBe(0);
  });
});

describe('the grid cell section', () => {
  it('moves, spans, aligns and puts a child back in order', () => {
    const s = setup();
    s.store.getState().apply('Grid', (doc) => ({ ...doc, nodes: { ...doc.nodes, [s.frame]: { ...(doc.nodes[s.frame] as FrameNode), layoutMode: 'GRID', gridColumnSizes: [{ type: 'FIXED', value: 50 }, { type: 'FIXED', value: 50 }], gridRowSizes: [{ type: 'FIXED', value: 50 }, { type: 'FIXED', value: 50 }] } } }));
    const kid = s.kids[0] as NodeId;
    expect(allInGrid(now(s.store), [now(s.store).nodes[kid] as LayerNode])).toBe(true);
    const view = () => (
      <EditorContext.Provider value={editor(s.store)}>
        <GridChildSection layers={[now(s.store).nodes[kid] as LayerNode]} />
      </EditorContext.Provider>
    );
    const { rerender } = render(view());
    const row = screen.getByLabelText('Grid row') as HTMLInputElement;
    expect(row.value).toBe('1');
    fireEvent.focus(row);
    fireEvent.change(row, { target: { value: '2' } });
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(now(s.store).nodes[kid]).toMatchObject({ gridRowAnchorIndex: 1, gridColumnAnchorIndex: 0, y: 50 });
    rerender(view());
    fireEvent.change(screen.getByLabelText('Horizontal alignment in cell'), { target: { value: 'CENTER' } });
    expect(now(s.store).nodes[kid]).toMatchObject({ x: 15 });
    rerender(view());
    fireEvent.click(screen.getByRole('button', { name: 'Place in order' }));
    expect((now(s.store).nodes[kid] as LayerNode).gridRowAnchorIndex).toBeUndefined();
    expect(now(s.store).nodes[kid]).toMatchObject({ y: 0 });
  });
});

describe('track limits in the panel', () => {
  it('sets a minimum and maximum for a track that is not fixed, and keeps them when its size is typed', () => {
    const s = setup();
    s.store.getState().apply('Grid', (doc) => ({ ...doc, nodes: { ...doc.nodes, [s.frame]: { ...(doc.nodes[s.frame] as FrameNode), layoutMode: 'GRID', gridColumnSizes: [{ type: 'FLEX', value: 1 }, { type: 'FIXED', value: 50 }] } } }));
    const view = () => (
      <EditorContext.Provider value={editor(s.store)}>
        <AutoLayoutSection frames={[frameOf(s.store, s.frame)]} />
      </EditorContext.Provider>
    );
    const { rerender } = render(view());
    // A fixed track has no limits to set.
    expect(screen.queryByLabelText('Column 2 minimum size')).toBeNull();
    const min = screen.getByLabelText('Column 1 minimum size') as HTMLInputElement;
    fireEvent.focus(min);
    fireEvent.change(min, { target: { value: '80' } });
    fireEvent.keyDown(min, { key: 'Enter' });
    expect(frameOf(s.store, s.frame).gridColumnSizes?.[0]).toEqual({ type: 'FLEX', value: 1, min: 80 });
    rerender(view());
    const max = screen.getByLabelText('Column 1 maximum size') as HTMLInputElement;
    fireEvent.focus(max);
    fireEvent.change(max, { target: { value: '200' } });
    fireEvent.keyDown(max, { key: 'Enter' });
    expect(frameOf(s.store, s.frame).gridColumnSizes?.[0]).toEqual({ type: 'FLEX', value: 1, min: 80, max: 200 });
    rerender(view());
    const size = screen.getByLabelText('Column 1 size') as HTMLInputElement;
    fireEvent.focus(size);
    fireEvent.change(size, { target: { value: '2fr' } });
    fireEvent.keyDown(size, { key: 'Enter' });
    expect(frameOf(s.store, s.frame).gridColumnSizes?.[0]).toEqual({ type: 'FLEX', value: 2, min: 80, max: 200 });
    rerender(view());
    fireEvent.focus(screen.getByLabelText('Column 1 size'));
    fireEvent.change(screen.getByLabelText('Column 1 size'), { target: { value: 'minmax(40px, 1fr)' } });
    fireEvent.keyDown(screen.getByLabelText('Column 1 size'), { key: 'Enter' });
    expect(frameOf(s.store, s.frame).gridColumnSizes?.[0]).toEqual({ type: 'FLEX', value: 1, min: 40 });
    rerender(view());
    const cleared = screen.getByLabelText('Column 1 minimum size') as HTMLInputElement;
    fireEvent.focus(cleared);
    fireEvent.change(cleared, { target: { value: '' } });
    fireEvent.keyDown(cleared, { key: 'Enter' });
    expect(frameOf(s.store, s.frame).gridColumnSizes?.[0]).toEqual({ type: 'FLEX', value: 1 });
  });
});

describe('the grid on the canvas', () => {
  it('shows the tracks of a selected grid or of the grid round a selected child', () => {
    const s = setup();
    s.store.getState().apply('Grid', (doc) => ({ ...doc, nodes: { ...doc.nodes, [s.frame]: { ...(doc.nodes[s.frame] as FrameNode), layoutMode: 'GRID', paddingLeft: 10 } } }));
    expect(gridFrameForSelection(now(s.store), [s.frame])).toBe(s.frame);
    expect(gridFrameForSelection(now(s.store), [s.kids[0] as NodeId])).toBe(s.frame);
    expect(gridFrameForSelection(now(s.store), [s.frame, s.kids[0] as NodeId])).toBeNull();
    expect(trackEdges([10, 20], 5, 2)).toEqual([
      [2, 12],
      [17, 37],
    ]);
    const calls: string[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (target, key) => (key in target ? target[key as string] : key === 'measureText' ? () => ({ width: 20 }) : (...args: unknown[]) => { calls.push(`${String(key)}${key === 'fillText' ? `:${String(args[0])}` : ''}`); }),
      set: (target, key, value) => { target[key as string] = value; return true; },
    }) as unknown as CanvasRenderingContext2D;
    drawGridTracks(ctx, now(s.store), s.frame, { x: 0, y: 0, zoom: 1 });
    expect(calls).toContain('fillText:1fr');
    expect(calls).toContain('fillText:auto');
    expect(calls.filter((call) => call === 'moveTo').length).toBe(8);
  });
});
