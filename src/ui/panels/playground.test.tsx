// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { addComponentProp, addLayer, approximateMeasurer, bindProp, createComponent, createComponentSet, createDocument, createInstance, getPages, patchNode, playgroundComponent, playgroundDocument, setCodeConnect, setInstanceProp, type Document } from '../../core';
import { ImageCache } from '../../engine/images/imageCache';
import { MemoryStorage } from '../../persistence/storage';
import { createEditorStore } from '../../state/editorStore';
import { EditorContext } from '../editor/EditorContext';
import { VersionsMount } from '../versions/VersionsMount';
import { versionsActions } from '../versions/state';
import { InspectPanel } from './InspectPanel';

/** The component playground, and an instance side by side with its main component, for someone who can only view the file. */

afterEach(() => {
  cleanup();
  versionsActions.reset();
});

function button() {
  const store = createEditorStore(createDocument('Kit'), undefined, { measurer: approximateMeasurer });
  const page = getPages(store.getState().doc)[0]!.id;
  const apply = (change: (doc: Document) => Document): void => store.getState().apply('Edit', change);
  const parts: { id: string; text: string }[] = [];
  for (const [index, state] of ['Default', 'Pressed'].entries()) {
    apply((doc) => {
      const frame = addLayer(doc, 'FRAME', page, { name: `State=${state}`, x: index * 200, width: 100 + index * 20, height: 40 });
      const text = addLayer(frame.doc, 'TEXT', frame.id, { name: 'Label', characters: 'Buy' });
      parts.push({ id: frame.id, text: text.id });
      return text.doc;
    });
  }
  for (const part of parts) apply((doc) => createComponent(doc, [part.id])!.doc);
  let set = '';
  let prop = '';
  apply((doc) => {
    const made = createComponentSet(doc, parts.map((part) => part.id))!;
    set = made.id;
    return patchNode(made.doc, set, { name: 'Button', description: 'Only **one** on a screen' });
  });
  apply((doc) => {
    const made = addComponentProp(doc, set, 'TEXT', 'Label')!;
    prop = made.id;
    return parts.reduce((d, part) => bindProp(d, part.text, 'TEXT', prop), made.doc);
  });
  apply((doc) => setCodeConnect(doc, set, { component: 'Button', source: '@acme/ui', snippet: '<Button state="{State}">{Label}</Button>' }));
  let instance = '';
  apply((doc) => {
    const made = createInstance(doc, parts[0]!.id)!;
    instance = made.id;
    return made.doc;
  });
  apply((doc) => setInstanceProp(doc, [instance], prop, 'Pay now'));
  return { store, set, parts, prop, instance };
}

function mount(store: ReturnType<typeof button>['store'], children: React.ReactNode): void {
  render(<EditorContext.Provider value={{ store, app: {} as never, controller: { current: null }, storage: new MemoryStorage(), images: new ImageCache(async () => null), placeFiles: async () => undefined, pickImage: async () => null }}>{children}</EditorContext.Provider>);
}

describe('the component playground', () => {
  it('begins as the instance is, or with the default variant of a set', () => {
    const c = button();
    const { doc } = c.store.getState();
    expect(playgroundComponent(doc, c.set)?.id).toBe(c.parts[0]!.id);
    expect(playgroundComponent(doc, c.parts[1]!.text)).toBeNull();
    const made = playgroundDocument(doc, c.instance, approximateMeasurer)!;
    expect(made.doc.nodes[made.instanceId]).toMatchObject({ propValues: { [c.prop]: 'Pay now' }, componentId: c.parts[0]!.id });
    expect(getPages(doc)).toHaveLength(1);
  });

  it('tries variants and properties with the code following, and changes nothing in the file', () => {
    const c = button();
    c.store.getState().setSelection([c.instance]);
    c.store.getState().setReadOnly(true);
    const file = c.store.getState().doc;
    mount(c.store, <InspectPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Open in playground' }));
    const view = screen.getByRole('dialog', { name: 'Playground: Button' });
    const code = (): string => within(view).getByLabelText('Component code in the playground').textContent ?? '';
    expect(code()).toContain('<Button state="Default">Pay now</Button>');
    expect(within(view).getByText('one').tagName).toBe('STRONG');
    fireEvent.change(within(view).getByRole('combobox', { name: 'Variant State' }), { target: { value: 'Pressed' } });
    const label = within(view).getByRole('textbox', { name: 'Property Label' });
    fireEvent.change(label, { target: { value: 'Try me' } });
    fireEvent.blur(label);
    expect(code()).toContain('<Button state="Pressed">Try me</Button>');
    expect(within(view).getByLabelText(/code in the playground$/, { selector: 'pre:not([aria-label^="Component"])' }).textContent).toContain('Try me');
    fireEvent.click(within(view).getByRole('button', { name: 'Start again' }));
    expect(within(screen.getByRole('dialog', { name: 'Playground: Button' })).getByLabelText('Component code in the playground').textContent).toContain('Pay now');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(c.store.getState().doc).toBe(file);
  });
});

describe('an instance in Inspect', () => {
  it('lists what was changed and shows it beside the main component', async () => {
    const c = button();
    c.store.getState().setSelection([c.instance]);
    c.store.getState().setReadOnly(true);
    mount(c.store, <><InspectPanel /><VersionsMount /></>);
    const list = await screen.findByRole('list', { name: 'Changed from the main component' });
    expect(list.textContent).toBe('ButtonLabel: Buy → Pay now');
    fireEvent.click(screen.getByRole('button', { name: 'Compare with main component' }));
    const compare = await screen.findByRole('dialog', { name: /Compare/ });
    expect(within(compare).getByRole('region', { name: 'Older: Main component' })).toBeTruthy();
    expect(within(compare).getByRole('list', { name: 'Changed from the main component' }).textContent).toContain('Pay now');
    expect(within(compare).getByRole('list', { name: 'Differences' }).textContent).toContain('Label');
  });
});
