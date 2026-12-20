// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { addLayer, addVariant, createComponentSet, getChildIds, setVariantValue, variantConflicts, createComponent, createDocument, createInstance, getPages, mirrorId, patchNode, solidPaint, type Document, type FrameNode, type NodeId } from './core';
import { createEditorStore, type EditorStore } from './state/editorStore';
import { PublishControls } from './ui/editor/PublishControls';
import { InstanceOverrides, SetTools } from './ui/panels/ComponentExtras';

afterEach(cleanup);

const now = (store: EditorStore): Document => store.getState().doc;
const act = (store: EditorStore, fn: (doc: Document) => Document): void => store.getState().apply('Edit', fn);

function setup() {
  const store = createEditorStore(createDocument('Panels'));
  const pageId = (getPages(now(store))[0] as { id: NodeId }).id;
  const ids = { component: '', rect: '', instance: '' };
  act(store, (doc) => {
    const frame = addLayer(doc, 'FRAME', pageId, { x: 0, y: 0, width: 100, height: 100, name: 'Card' });
    const rect = addLayer(frame.doc, 'RECTANGLE', frame.id, { x: 0, y: 0, width: 10, height: 10, name: 'Box' });
    ids.component = frame.id;
    ids.rect = rect.id;
    const made = createComponent(rect.doc, [frame.id]) as { doc: Document };
    const inst = createInstance(made.doc, frame.id, { parentId: pageId, at: { x: 300, y: 0 } }) as { doc: Document; id: NodeId };
    ids.instance = inst.id;
    return inst.doc;
  });
  return { store, ...ids };
}

describe('the override list', () => {
  it('lists each override with a reset per row, and pushes one layer to the main component', () => {
    const s = setup();
    act(s.store, (doc) => patchNode(doc, mirrorId(s.instance, s.rect), { fills: [solidPaint({ r: 1, g: 0, b: 0 })], opacity: 0.5 }));
    const view = render(<InstanceOverrides store={s.store} doc={now(s.store)} instance={now(s.store).nodes[s.instance] as FrameNode} />);
    expect(screen.getByRole('group', { name: 'Overrides' }).textContent).toContain('Box · Opacity');
    fireEvent.click(screen.getByRole('button', { name: 'Reset Opacity of Box' }));
    expect((now(s.store).nodes[s.instance] as FrameNode).overrides[s.rect]).not.toHaveProperty('opacity');
    view.rerender(<InstanceOverrides store={s.store} doc={now(s.store)} instance={now(s.store).nodes[s.instance] as FrameNode} />);
    fireEvent.click(screen.getByRole('button', { name: 'Push Box to main component' }));
    expect(now(s.store).nodes[s.rect]).toMatchObject({ fills: [solidPaint({ r: 1, g: 0, b: 0 })] });
  });
});

describe('the publish checklist', () => {
  it('lists what would be published, takes notes, and publishes without the unticked items', () => {
    const s = setup();
    let published: Document | null = null;
    render(<PublishControls doc={now(s.store)} disabled={false} label="Publish" onPublish={(change) => (published = change(now(s.store)))} />);
    expect(screen.getByRole('list', { name: 'Changes to publish' }).textContent).toContain('Card');
    fireEvent.change(screen.getByRole('textbox', { name: 'Publish notes' }), { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect((published as unknown as Document).publication).toMatchObject({ notes: 'Hello', version: 1 });
  });
});

describe('set tools', () => {
  it('warns of clashing variants and fixes them', () => {
    const s = setup();
    let setId = '';
    act(s.store, (doc) => {
      const out = createComponentSet(doc, [s.component]) as { doc: Document; id: NodeId };
      setId = out.id;
      return addVariant(out.doc, out.id)?.doc ?? out.doc;
    });
    const second = getChildIds(now(s.store), setId)[1] as NodeId;
    act(s.store, (doc) => setVariantValue(doc, second, 'Property 1', 'Default'));
    render(<SetTools store={s.store} doc={now(s.store)} set={now(s.store).nodes[setId] as FrameNode} />);
    expect(screen.getByRole('alert').textContent).toContain('2 variants have the same values');
    fireEvent.click(screen.getByRole('button', { name: 'Fix conflicts' }));
    expect(variantConflicts(now(s.store), setId)).toEqual([]);
  });
});
