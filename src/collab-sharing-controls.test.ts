import { afterEach, describe, expect, it } from 'vitest';
import { createDocument, getPages, type NodeId } from './core';
import { embedCode, embedUrl, fromLocalInput, parseEmbedPath, parseOrigins, toLocalInput } from './collab/sharing';
import { getCommand, runCommand, type AppActions } from './state/commands';
import { createEditorStore } from './state/editorStore';
import { commandRestricted, copyRestricted, RESTRICTED_COMMANDS, setCopyRestricted, subscribeCopyRestricted } from './state/shareRestrictions';
import { commandItem } from './ui/editor/menus';

/** The app's half of the sharing controls: embeds, allowed sites, and viewers kept from copying, exporting and Dev Mode. */

afterEach(() => setCopyRestricted(false));

describe('embeds', () => {
  it('makes the embed address and code, and reads the address back', () => {
    expect(embedUrl('https://evora.example/', 'abc', 'file')).toBe('https://evora.example/embed/abc?mode=file');
    expect(embedCode('https://evora.example', 'abc', 'prototype')).toBe(
      '<iframe style="border: 1px solid rgba(0, 0, 0, 0.1);" width="800" height="450" src="https://evora.example/embed/abc?mode=prototype" allowfullscreen></iframe>',
    );
    expect(parseEmbedPath('/embed/abc', '?mode=file')).toEqual({ docId: 'abc', mode: 'file' });
    expect(parseEmbedPath('/embed/abc/', '')).toEqual({ docId: 'abc', mode: 'prototype' });
    expect(parseEmbedPath('/embed/../x', '')).toBeNull();
    expect(parseEmbedPath('/', '')).toBeNull();
  });

  it('reads allowed sites as the server takes them', () => {
    expect(parseOrigins('https://A.example/ , http://localhost:3000\nhttps://a.example')).toEqual({ origins: ['https://a.example', 'http://localhost:3000'], invalid: [] });
    expect(parseOrigins('https://a.example/page ftp://x.example').invalid).toEqual(['https://a.example/page', 'ftp://x.example']);
  });

  it('turns an expiry into the date field’s value and back', () => {
    const iso = fromLocalInput('2030-05-06T07:08') as string;
    expect(toLocalInput(iso)).toBe('2030-05-06T07:08');
    expect(fromLocalInput('')).toBeNull();
    expect(toLocalInput(null)).toBe('');
  });
});

describe('viewers who may not copy, export or use Dev Mode', () => {
  const app: AppActions = { cancelInteraction: () => false, openShortcuts: () => undefined, saveNow: () => undefined, saveAs: () => undefined, placeImage: () => undefined, goHome: () => undefined };

  it('turns copying, exporting, saving a copy and Dev Mode off while the file restricts the person, and on again after', () => {
    const doc = createDocument('Restricted');
    const store = createEditorStore(doc);
    const pageId = (getPages(doc)[0] as { id: NodeId }).id;
    expect(store.getState().pageId).toBe(pageId);
    let exported = 0;
    const env = { store, app: { ...app, openExport: () => (exported += 1) } };
    let told = 0;
    const stop = subscribeCopyRestricted(() => (told += 1));

    setCopyRestricted(true);
    expect(copyRestricted()).toBe(true);
    expect(told).toBe(1);
    for (const id of ['edit.copy', 'edit.copyAsPng', 'file.export', 'file.exportAnimation', 'file.exportDesign', 'file.saveAs', 'file.saveSketch', 'view.inspectTab']) expect(RESTRICTED_COMMANDS.has(id), id).toBe(true);
    expect(runCommand(getCommand('file.export')!, env)).toBe(false);
    expect(exported).toBe(0);
    expect(runCommand(getCommand('view.inspectTab')!, env)).toBe(false);
    expect(store.getState().rightTab).not.toBe('inspect');
    expect((commandItem('file.export', env, store.getState()) as { disabled?: boolean }).disabled).toBe(true);
    // Viewing goes on.
    expect(commandRestricted('view.zoomIn')).toBe(false);

    setCopyRestricted(false);
    expect(runCommand(getCommand('file.export')!, env)).toBe(true);
    expect(exported).toBe(1);
    expect(runCommand(getCommand('view.inspectTab')!, env)).toBe(true);
    expect(store.getState().rightTab).toBe('inspect');
    expect((commandItem('file.export', env, store.getState()) as { disabled?: boolean }).disabled).toBe(false);
    stop();
    expect(told).toBe(2);
  });
});
