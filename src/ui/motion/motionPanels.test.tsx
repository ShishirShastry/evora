// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addLayer, createDocument, getPages, setKeyframe, type Document, type FrameNode, type NodeId, type PageNode } from '../../core';
import { ImageCache } from '../../engine/images/imageCache';
import { MemoryStorage } from '../../persistence/storage';
import { createEditorStore, type EditorStore } from '../../state/editorStore';
import { COMMANDS } from '../../state/commands';
import { getTimeline, setTimeline } from '../../state/timeline';
import { EditorContext, type EditorContextValue } from '../editor/EditorContext';
import { InspectPanel } from '../panels/InspectPanel';
import { PrototypePanel } from '../panels/PrototypePanel';
import { TimelineMount, timelineFrameOf } from './TimelinePanel';

/** 1.1: Prototype settings > Device, the Timeline panel, and Dev Mode's motion CSS. */

afterEach(cleanup);
beforeEach(() => setTimeline({ open: false, time: 0, playing: false }));

function setup(): { store: EditorStore; pageId: NodeId; frame: NodeId; box: NodeId } {
  const store = createEditorStore(createDocument('Motion'));
  const pageId = (getPages(store.getState().doc)[0] as { id: NodeId }).id;
  let frame = '';
  let box = '';
  store.getState().apply('Edit', (doc: Document) => {
    const a = addLayer(doc, 'FRAME', pageId, { x: 0, y: 0, width: 200, height: 300, name: 'Home' });
    frame = a.id;
    const b = addLayer(a.doc, 'RECTANGLE', a.id, { x: 20, y: 20, width: 100, height: 40, name: 'Card' });
    box = b.id;
    return b.doc;
  });
  return { store, pageId, frame, box };
}

function mount(store: EditorStore, children: React.ReactNode): void {
  const value: EditorContextValue = { store, app: {} as never, controller: { current: null }, storage: new MemoryStorage(), images: new ImageCache(async () => null), placeFiles: async () => undefined, pickImage: async () => null };
  render(<EditorContext.Provider value={value}>{children}</EditorContext.Provider>);
}

const page = (store: EditorStore, pageId: NodeId): PageNode => store.getState().doc.nodes[pageId] as PageNode;
const frameOf = (store: EditorStore, id: NodeId): FrameNode => store.getState().doc.nodes[id] as FrameNode;

describe('Prototype settings', () => {
  it('chooses a device model, orientation, colour, scaling and background, with undo', () => {
    const { store, pageId } = setup();
    mount(store, <PrototypePanel />);
    fireEvent.change(screen.getByLabelText('Device model'), { target: { value: 'IPHONE_17_PRO' } });
    expect(page(store, pageId).prototypeSettings).toMatchObject({ device: 'IPHONE_17_PRO', model: 'silver' });
    // The older one-word device menu gives way to the settings.
    expect(screen.queryByLabelText('Prototype device')).toBeNull();
    fireEvent.change(screen.getByLabelText('Device orientation'), { target: { value: 'LANDSCAPE' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Cosmic orange' }));
    fireEvent.change(screen.getByLabelText('Device scaling'), { target: { value: 'FILL' } });
    fireEvent.click(screen.getByText('Set background colour'));
    expect(page(store, pageId).prototypeSettings).toEqual({ device: 'IPHONE_17_PRO', orientation: 'LANDSCAPE', model: 'orange', scaling: 'FILL', background: { r: 0.12, g: 0.12, b: 0.13 } });
    fireEvent.change(screen.getByLabelText('Device model'), { target: { value: 'CUSTOM' } });
    expect(page(store, pageId).prototypeSettings).toMatchObject({ device: 'CUSTOM', width: 390, height: 844 });
    expect(screen.getByLabelText('Custom device width')).toBeTruthy();
    store.getState().undo();
    expect(page(store, pageId).prototypeSettings?.device).toBe('IPHONE_17_PRO');
  });
});

describe('the Timeline panel', () => {
  it('opens from the View command and the Prototype panel', () => {
    const { store, frame } = setup();
    store.getState().setSelection([frame]);
    mount(store, <PrototypePanel />);
    fireEvent.click(screen.getByText('Open timeline'));
    expect(getTimeline().open).toBe(true);
    const command = COMMANDS.find((entry) => entry.id === 'view.timeline')!;
    command.run({ store } as never);
    expect(getTimeline().open).toBe(false);
    expect(command.checked?.(store.getState())).toBe(false);
  });

  it('adds keyframes at the playhead, sets easing, moves the playhead, deletes, and sets duration, loop and trigger', () => {
    const { store, frame, box } = setup();
    store.getState().setSelection([box]);
    setTimeline({ open: true });
    mount(store, <TimelineMount />);
    expect(screen.getByRole('region', { name: 'Timeline' })).toBeTruthy();
    fireEvent.click(screen.getByText('Add keyframe'));
    act(() => setTimeline({ time: 600 }));
    act(() => store.getState().apply('Move', (doc) => ({ ...doc, nodes: { ...doc.nodes, [box]: { ...doc.nodes[box]!, x: 120 } as never } })));
    fireEvent.click(screen.getByText('Add keyframe'));
    const motion = frameOf(store, frame).motion!;
    expect(motion.tracks).toEqual([{ nodeId: box, property: 'x', keyframes: [expect.objectContaining({ time: 0, value: 20 }), expect.objectContaining({ time: 600, value: 120 })] }]);
    expect(screen.getAllByLabelText(/Keyframe at/)).toHaveLength(2);
    fireEvent.pointerDown(screen.getByLabelText('Keyframe at 0 ms'));
    expect(getTimeline().time).toBe(0);
    fireEvent.change(screen.getByLabelText('Segment easing'), { target: { value: 'BOUNCY' } });
    expect(frameOf(store, frame).motion!.tracks[0]!.keyframes[0]!.easing).toBe('BOUNCY');
    fireEvent.click(screen.getByText('Delete keyframe'));
    expect(frameOf(store, frame).motion!.tracks[0]!.keyframes.map((k) => k.time)).toEqual([600]);
    fireEvent.click(screen.getByLabelText('Loop animation'));
    fireEvent.change(screen.getByLabelText('Animation starts'), { target: { value: 'AFTER_DELAY' } });
    expect(frameOf(store, frame).motion).toMatchObject({ loop: true, trigger: 'AFTER_DELAY' });
    fireEvent.change(screen.getByLabelText('Playhead'), { target: { value: '250' } });
    expect(getTimeline().time).toBe(250);
    fireEvent.click(screen.getByText('Remove animation'));
    expect(frameOf(store, frame).motion).toBeUndefined();
  });

  it('finds the outermost frame of the selection', () => {
    const { store, frame, box } = setup();
    expect(timelineFrameOf(store.getState().doc, [box])?.id).toBe(frame);
    expect(timelineFrameOf(store.getState().doc, [])).toBeNull();
  });
});

describe("Dev Mode's motion", () => {
  it('shows the frame animation as CSS @keyframes', () => {
    const { store, frame, box } = setup();
    let motion = setKeyframe(undefined, box, 'opacity', 0, 0, 'LINEAR');
    motion = setKeyframe(motion, box, 'opacity', 1000, 1, 'LINEAR');
    store.getState().apply('Animate', (doc) => ({ ...doc, nodes: { ...doc.nodes, [frame]: { ...doc.nodes[frame]!, motion } as never } }));
    store.getState().setSelection([box]);
    mount(store, <InspectPanel />);
    const code = screen.getByLabelText('CSS animation of Home');
    expect(code.textContent).toContain('@keyframes home-card');
    expect(code.textContent).toContain('opacity: 0;');
  });
});
