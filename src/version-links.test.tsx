// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addLayer, createComponent, createDocument, createInstance, deleteNodes, getChildIds, getPages, type Document } from './core';
import { ImageCache } from './engine/images/imageCache';
import type { LocalVersionStore } from './persistence/versions';
import { MemoryStorage } from './persistence/storage';
import { clipboardText, copyLayersOf, paste } from './state/commands';
import { createEditorStore } from './state/editorStore';
import { parseVersionLink, versionLink } from './state/fileLinks';
import { setCopyRestricted } from './state/shareRestrictions';
import { parseRoute } from './ui/App';
import { EditorContext } from './ui/editor/EditorContext';
import { VersionsMount } from './ui/versions/VersionsMount';
import { findVersion, type VersionEntry, type VersionSource } from './ui/versions/source';
import { versionsActions } from './ui/versions/state';

/** Links to a version of a file, and copying layers out of an old version into the file as it is now. */

beforeEach(() => vi.stubGlobal('open', () => null));
afterEach(() => {
  cleanup();
  versionsActions.reset();
  setCopyRestricted(false);
  window.history.replaceState(null, '', '#/');
  vi.unstubAllGlobals();
});

describe('links to a version', () => {
  it('name the file and the version, and open the file', () => {
    expect(versionLink('v_1-A', 'https://e.example/', '#/doc/abc/node/x')).toBe('https://e.example/#/doc/abc/version/v_1-A');
    expect(versionLink('v1', 'https://e.example/', '#/')).toBeNull();
    expect(versionLink('../x', 'https://e.example/', '#/doc/abc')).toBeNull();
    expect(parseVersionLink('#/doc/abc/version/v1')).toEqual({ kind: 'doc', id: 'abc', versionId: 'v1' });
    for (const bad of ['#/doc/abc/version/', '#/doc/abc/version/a/b', '#/doc/abc/version/%2e%2e', '#/x/abc/version/v1']) expect(parseVersionLink(bad)).toBeNull();
    expect(parseRoute('#/doc/abc/version/v1')).toEqual({ screen: 'doc', id: 'abc' });
    expect(parseRoute('#/file/abc/version/v1')).toEqual({ screen: 'file', id: 'abc' });
  });

  it('are found however far back the version is, and not for ever', async () => {
    const all: VersionEntry[] = Array.from({ length: 250 }, (_, i) => ({ id: `v${i}`, kind: 'auto', name: '', description: '', createdAt: new Date(1e12 - i * 1000).toISOString(), author: null }));
    const source = { list: async () => all.slice(0, 100), older: async (oldest: VersionEntry) => { const at = all.indexOf(oldest) + 1; return all.slice(at, at + 100); } } as unknown as VersionSource;
    expect((await findVersion(source, 'v230'))?.id).toBe('v230');
    expect(await findVersion(source, 'gone')).toBeNull();
    let reads = 0;
    const stuck = { list: async () => all.slice(0, 100), older: async () => (reads++, all.slice(0, 100)) } as unknown as VersionSource;
    expect(await findVersion(stuck, 'gone')).toBeNull();
    expect(reads).toBeLessThanOrEqual(200);
  });
});

function setup() {
  let doc: Document = createDocument('Now');
  const page = getPages(doc)[0]!.id;
  const old = addLayer(doc, 'RECTANGLE', page, { name: 'Lost', x: 10, y: 10, width: 100, height: 100 });
  const store = createEditorStore(doc);
  doc = store.getState().doc;
  const entry = { id: 'v1', fileId: doc.id, kind: 'named' as const, name: 'Before', description: '', createdAt: new Date().toISOString() };
  const local = { available: true, list: async () => [entry], content: async () => old.doc, checkpoint: async () => null } as unknown as LocalVersionStore;
  const toClipboard = vi.fn();
  const mount = (): void => {
    render(
      <EditorContext.Provider value={{ store, app: { copyToSystemClipboard: toClipboard } as never, controller: { current: null }, storage: new MemoryStorage(), images: new ImageCache(async () => null), placeFiles: async () => undefined, pickImage: async () => null }}>
        <VersionsMount local={local} />
      </EditorContext.Provider>,
    );
  };
  return { store, page, old, mount, toClipboard, fileId: doc.id };
}

describe('an old version', () => {
  it('opens from its link, once, and says so when it is gone', async () => {
    const s = setup();
    window.history.replaceState(null, '', `#/file/${s.fileId}/version/v1`);
    s.mount();
    expect(await screen.findByRole('dialog', { name: 'Viewing Before' })).toBeTruthy();
    expect(window.location.hash).toBe(`#/file/${s.fileId}`);
    fireEvent.click(screen.getByRole('button', { name: 'Back to current' }));
    window.location.hash = `#/file/${s.fileId}/version/v2`;
    expect(await screen.findByText('The version this link is to is no longer kept.')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: /Viewing/ })).toBeNull();
  });

  it('gives the address of a version from its menu', async () => {
    const s = setup();
    const copied: string[] = [];
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText: async (text: string) => void copied.push(text) } }));
    window.history.replaceState(null, '', `#/file/${s.fileId}`);
    s.mount();
    versionsActions.openPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'More actions for Before' }));
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Copy link to this version' }));
    await waitFor(() => expect(copied).toHaveLength(1));
    expect(copied[0]).toMatch(new RegExp(`#/file/${s.fileId}/version/v1$`));
  });

  it('gives its layers to the file as it is now, unless copying is off', () => {
    const s = setup();
    expect(copyLayersOf(s.old.doc, [s.old.id])).toBe(true);
    expect(clipboardText()?.names).toBe('Lost');
    paste(s.store);
    const { doc } = s.store.getState();
    expect(getChildIds(doc, s.page).map((id) => doc.nodes[id]!.name)).toEqual(['Lost']);
    setCopyRestricted(true);
    expect(copyLayersOf(s.old.doc, [s.old.id])).toBe(false);
  });

  it('gives an instance whose component is gone now as an ordinary frame', () => {
    const store = createEditorStore(createDocument('Kit'));
    const page = getPages(store.getState().doc)[0]!.id;
    let main = '';
    let instance = '';
    store.getState().apply('Edit', (doc) => {
      const frame = addLayer(doc, 'FRAME', page, { name: 'Button', width: 80, height: 30 });
      main = frame.id;
      return createComponent(addLayer(frame.doc, 'RECTANGLE', main, { name: 'Shape' }).doc, [main])!.doc;
    });
    store.getState().apply('Edit', (doc) => {
      const made = createInstance(doc, main)!;
      instance = made.id;
      return made.doc;
    });
    const version = store.getState().doc;
    store.getState().apply('Delete', (doc) => deleteNodes(doc, [instance, main]));
    copyLayersOf(version, [instance]);
    paste(store);
    const { doc } = store.getState();
    const [pasted] = getChildIds(doc, page);
    expect(doc.nodes[pasted!]).toMatchObject({ name: 'Button', kind: 'FRAME', componentId: null });
    expect(getChildIds(doc, pasted!).map((id) => doc.nodes[id]!.name)).toEqual(['Shape']);
  });
});
