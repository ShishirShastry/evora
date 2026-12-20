// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { addFlow, addLayer, addReaction, createDocument, getLayer, getPages, newAction, newTrigger, flowsOf, type Document, type NodeId } from '../../core';
import { ImageCache } from '../../engine/images/imageCache';
import { MemoryStorage } from '../../persistence/storage';
import { createEditorStore, type EditorStore } from '../../state/editorStore';
import { EditorContext, type EditorContextValue } from '../editor/EditorContext';
import { PrototypePanel } from './PrototypePanel';

/** The Prototype panel's additions: waits on pointer triggers, springs and the curve, else if, reordering, flow descriptions. */

afterEach(cleanup);

function setup(): { store: EditorStore; pageId: NodeId; button: NodeId; home: NodeId } {
  const store = createEditorStore(createDocument('Panel'));
  const pageId = (getPages(store.getState().doc)[0] as { id: NodeId }).id;
  let home = '';
  let button = '';
  store.getState().apply('Edit', (doc: Document) => {
    const a = addLayer(doc, 'FRAME', pageId, { x: 0, y: 0, width: 200, height: 300, name: 'Home' });
    home = a.id;
    const b = addLayer(a.doc, 'RECTANGLE', a.id, { x: 20, y: 20, width: 100, height: 40, name: 'Button' });
    button = b.id;
    return addReaction(b.doc, b.id, newTrigger('MOUSE_DOWN'), [newAction('CONDITIONAL', { expression: 'true' }), newAction('BACK')])!.doc;
  });
  return { store, pageId, button, home };
}

function mount(store: EditorStore): void {
  const value: EditorContextValue = { store, app: {} as never, controller: { current: null }, storage: new MemoryStorage(), images: new ImageCache(async () => null), placeFiles: async () => undefined, pickImage: async () => null };
  render(
    <EditorContext.Provider value={value}>
      <PrototypePanel />
    </EditorContext.Provider>,
  );
}

describe('the Prototype panel', () => {
  it('sets a wait, adds else if, and moves actions', () => {
    const { store, button } = setup();
    store.getState().setSelection([button]);
    mount(store);
    expect((screen.getByLabelText('Interaction 1 trigger') as HTMLSelectElement).value).toBe('MOUSE_DOWN');
    const wait = screen.getByLabelText('Interaction 1 wait in milliseconds');
    fireEvent.focus(wait);
    fireEvent.change(wait, { target: { value: '300' } });
    fireEvent.blur(wait);
    expect(getLayer(store.getState().doc, button)?.reactions[0]?.trigger.wait).toBe(300);
    fireEvent.click(screen.getByLabelText('Add else if to Interaction 1 action 1'));
    expect(getLayer(store.getState().doc, button)?.reactions[0]?.actions[0]?.otherwise.map((action) => action.type)).toEqual(['CONDITIONAL']);
    fireEvent.click(screen.getByLabelText('Move Interaction 1 action 1 down'));
    expect(getLayer(store.getState().doc, button)?.reactions[0]?.actions.map((action) => action.type)).toEqual(['BACK', 'CONDITIONAL']);
  });

  it('chooses a spring with its own parameters, and shows the curve', () => {
    const { store, button } = setup();
    store.getState().apply('Edit', (doc) => {
      const layer = getLayer(doc, button)!;
      return { ...doc, nodes: { ...doc.nodes, [button]: { ...layer, reactions: [{ ...layer.reactions[0]!, actions: [newAction('NAVIGATE')] }] } } };
    });
    store.getState().setSelection([button]);
    mount(store);
    fireEvent.change(screen.getByLabelText('Interaction 1 action 1 easing'), { target: { value: 'CUSTOM_SPRING' } });
    expect(getLayer(store.getState().doc, button)?.reactions[0]?.actions[0]?.transition.easing).toBe('CUSTOM_SPRING');
    expect(screen.getByLabelText('Interaction 1 action 1 spring stiffness')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Interaction 1 action 1 easing curve' })).toBeTruthy();
    expect((screen.getByLabelText('Interaction 1 action 1 duration in milliseconds') as HTMLInputElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Interaction 1 action 1 easing'), { target: { value: 'CUSTOM' } });
    const css = screen.getByLabelText('Interaction 1 action 1 curve as CSS');
    fireEvent.change(css, { target: { value: 'cubic-bezier(0.1, 0.9, 0.2, 1)' } });
    fireEvent.blur(css);
    expect(getLayer(store.getState().doc, button)?.reactions[0]?.actions[0]?.transition.bezier).toEqual([0.1, 0.9, 0.2, 1]);
    fireEvent.click(screen.getByLabelText('Interaction 1 action 1 preserve scroll position'));
    expect(getLayer(store.getState().doc, button)?.reactions[0]?.actions[0]?.preserveScroll).toBe(true);
  });

  it('describes a flow', () => {
    const { store, pageId, home } = setup();
    store.getState().apply('Edit', (doc) => addFlow(doc, home, 'Onboarding')!.doc);
    store.getState().setSelection([]);
    mount(store);
    const field = screen.getByLabelText('Description of flow Onboarding');
    fireEvent.change(field, { target: { value: 'Sign up.' } });
    fireEvent.blur(field);
    expect(flowsOf(store.getState().doc, pageId)[0]?.description).toBe('Sign up.');
  });
});
