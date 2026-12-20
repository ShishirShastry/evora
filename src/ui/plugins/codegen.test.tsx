// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { addLayer, createDocument, getPages, type PageNode } from '../../core';
import { ImageCache } from '../../engine/images/imageCache';
import { MemoryStorage } from '../../persistence/storage';
import { createEditorStore, type EditorStore } from '../../state/editorStore';
import { example } from '../../plugins/testing';
import { EditorContext, type EditorContextValue } from '../editor/EditorContext';
import { InspectPanel } from '../panels/InspectPanel';
import { codegenStore, setCodegenChoice } from './codegenState';
import { pluginsStore, type PluginActions } from './state';

/** Codegen plugins in Inspect: their languages beside the built-in ones, their code sections, their preferences. */

afterEach(() => {
  cleanup();
  setCodegenChoice(null);
  pluginsStore.setState({ installed: [], actions: null });
  localStorage.clear();
});

const sample = example('jsx-codegen');
const record = { id: sample.manifest.id, bundle: sample, enabled: true, source: { kind: 'file' } as never, installedAt: '', updatedAt: '' };

function setup(calls: unknown[][]) {
  const store = createEditorStore(createDocument('Dev'));
  const pageId = (getPages(store.getState().doc)[0] as PageNode).id;
  let frame = '';
  store.getState().apply('Edit', (doc) => {
    const f = addLayer(doc, 'FRAME', pageId, { name: 'Card', x: 0, y: 0, width: 200, height: 100 });
    frame = f.id;
    return f.doc;
  });
  store.getState().setSelection([frame]);
  store.getState().setRightTab('inspect');
  const actions: PluginActions = {
    run() {},
    placeWidget() {},
    stop() {},
    codegen: async (pluginId, layerId, language) => {
      calls.push(['codegen', pluginId, layerId, language]);
      return [
        { title: 'Component', language: 'TYPESCRIPT', code: `<Card /> in ${language}` },
        { title: 'Styles', language: 'CSS', code: '.card {}' },
      ];
    },
    codegenAction: async (...args) => void calls.push(['action', ...args]),
  };
  pluginsStore.setState({ installed: [record], actions });
  return { store, frame };
}

function mount(store: EditorStore): void {
  const value: EditorContextValue = { store, app: {} as never, controller: { current: null }, storage: new MemoryStorage(), images: new ImageCache(async () => null), placeFiles: async () => undefined, pickImage: async () => null };
  render(
    <EditorContext.Provider value={value}>
      <InspectPanel />
    </EditorContext.Provider>,
  );
}

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

describe('codegen plugins in Inspect', () => {
  it('list their languages under Plugins, show the sections they write, and go back to a built-in language', async () => {
    const calls: unknown[][] = [];
    const { store, frame } = setup(calls);
    mount(store);
    const menu = screen.getByLabelText('Code language') as HTMLSelectElement;
    const group = menu.querySelector('optgroup[label="Plugins"]')!;
    expect([...group.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['React (JSX, sample plugin)', 'HTML (sample plugin)']);
    // A built-in language is shown first.
    expect(screen.getByLabelText(/^(CSS|HTML) code/)).toBeTruthy();

    fireEvent.change(menu, { target: { value: 'plugin:org.evora.jsx-codegen:html' } });
    expect(codegenStore.getState().choice).toEqual({ pluginId: 'org.evora.jsx-codegen', value: 'html' });
    await wait(200);
    expect(calls).toContainEqual(['codegen', 'org.evora.jsx-codegen', frame, 'html']);
    expect(screen.getByLabelText('Component (HTML (sample plugin))').textContent).toBe('<Card /> in html');
    expect(screen.getByLabelText('Styles (HTML (sample plugin))').textContent).toBe('.card {}');
    expect(screen.queryByLabelText(/^(CSS|HTML) code/)).toBeNull();
    // The sample plugin's unit preference applies to HTML; its "Styles" choice only to React.
    const prefs = screen.getByRole('group', { name: 'Plugin code settings' });
    expect(within(prefs).getByLabelText('Plugin code unit')).toBeTruthy();
    expect(within(prefs).queryByLabelText('Styles')).toBeNull();

    // Changing a preference keeps it and asks again.
    const before = calls.length;
    fireEvent.change(within(prefs).getByLabelText('Plugin code unit'), { target: { value: 'SCALED' } });
    await wait(200);
    expect(calls.length).toBeGreaterThan(before);
    expect(JSON.parse(localStorage.getItem('evora.codegen.preferences.org.evora.jsx-codegen')!)).toEqual({ units: { html: { unit: 'SCALED', scaleFactor: 16 } } });
    expect(screen.getByLabelText('Pixels per rem')).toBeTruthy();

    fireEvent.change(menu, { target: { value: 'SWIFT' } });
    expect(codegenStore.getState().choice).toBeNull();
    expect(screen.getByLabelText(/SwiftUI/)).toBeTruthy();
  });

  it('show a plugin’s error, and fall back to built-in languages when the plugin is turned off', async () => {
    const calls: unknown[][] = [];
    const { store } = setup(calls);
    pluginsStore.setState((s) => ({ actions: { ...s.actions!, codegen: async () => Promise.reject(new Error('did not answer in time.')) } }));
    setCodegenChoice({ pluginId: 'org.evora.jsx-codegen', value: 'react' });
    mount(store);
    await wait(200);
    expect(screen.getByRole('alert').textContent).toContain('did not answer in time.');
    act(() => pluginsStore.setState({ installed: [{ ...record, enabled: false }] }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect((screen.getByLabelText('Code language') as HTMLSelectElement).querySelector('optgroup')).toBeNull();
  });
});
