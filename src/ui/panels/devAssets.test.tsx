// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addLayer, createDocument, getPages, imagePaint, patchNode } from '../../core';
import { ImageCache } from '../../engine/images/imageCache';
import { MemoryStorage } from '../../persistence/storage';
import { createEditorStore } from '../../state/editorStore';
import { EditorContext } from '../editor/EditorContext';
import { InspectPanel } from './InspectPanel';

/** The icons and source files Inspect offers, saved and copied by someone who can only view the file. */

const saved: { name: string; type: string; blob: Blob }[] = [];

afterEach(() => {
  cleanup();
  saved.length = 0;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function catchDownloads(): void {
  let last: Blob | null = null;
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (blob: Blob) => ((last = blob), 'blob:x'), revokeObjectURL: () => undefined }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ name: this.download, type: last?.type ?? '', blob: last as Blob });
  });
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

describe('assets in Inspect', () => {
  it('copies and saves icons, one or all in a ZIP, and downloads the file of an image fill as it is', async () => {
    catchDownloads();
    const copied: string[] = [];
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText: async (text: string) => void copied.push(text) } }));
    const hash = 'a'.repeat(64);
    let doc = createDocument('Assets');
    const frame = addLayer(doc, 'FRAME', getPages(doc)[0]!.id, { name: 'Screen', width: 400, height: 300 });
    const line = { tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } };
    const up = addLayer(frame.doc, 'VECTOR', frame.id, { name: 'up', width: 20, height: 20, network: { vertices: [{ x: 0, y: 20 }, { x: 10, y: 0 }, { x: 20, y: 20 }], segments: [{ start: 0, end: 1, ...line }, { start: 1, end: 2, ...line }] } });
    const down = addLayer(up.doc, 'VECTOR', frame.id, { name: 'down', x: 50, width: 20, height: 20, network: { vertices: [{ x: 0, y: 0 }, { x: 10, y: 20 }, { x: 20, y: 0 }], segments: [{ start: 0, end: 1, ...line }, { start: 1, end: 2, ...line }] } });
    doc = patchNode({ ...down.doc, assets: { [hash]: { mimeType: 'image/jpeg', width: 1200, height: 800, name: 'beach.jpeg' } } }, frame.id, { fills: [imagePaint(hash)] });
    const store = createEditorStore(doc);
    store.getState().setSelection([frame.id]);
    store.getState().setReadOnly(true);
    const storage = new MemoryStorage();
    await storage.saveAsset(hash, { mimeType: 'image/jpeg', bytes: PNG.buffer.slice(0) as ArrayBuffer });
    render(
      <EditorContext.Provider value={{ store, app: {} as never, controller: { current: null }, storage, images: new ImageCache(async () => null), placeFiles: async () => undefined, pickImage: async () => null }}>
        <InspectPanel />
      </EditorContext.Provider>,
    );
    const list = await screen.findByRole('list', { name: 'Icons in this layer' });
    expect(within(list).getAllByRole('button', { name: /^Select icon/ }).map((button) => button.getAttribute('aria-label'))).toEqual(['Select icon down', 'Select icon up']);

    fireEvent.click(within(list).getByRole('button', { name: 'Copy icon up as SVG' }));
    await waitFor(() => expect(copied).toHaveLength(1));
    expect(copied[0]).toContain('<svg');
    fireEvent.click(within(list).getByRole('button', { name: 'Save icon down as SVG' }));
    await waitFor(() => expect(saved.map((file) => file.name)).toEqual(['down.svg']));
    fireEvent.click(screen.getByRole('button', { name: 'All icons as SVG' }));
    await waitFor(() => expect(saved.map((file) => file.name)).toEqual(['down.svg', 'Screen icons.zip']));

    // The bytes are the ones that were put in; the name says what they are.
    fireEvent.click(screen.getByRole('button', { name: 'Download beach.jpeg' }));
    await waitFor(() => expect(saved).toHaveLength(3));
    expect(saved[2]).toMatchObject({ name: 'beach.png', type: 'image/png' });
    expect(saved[2]!.blob.size).toBe(PNG.length);
    expect(store.getState().doc).toBe(doc);
    await act(async () => undefined);
  });
});
