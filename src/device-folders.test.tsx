// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccount, setAccount } from './collab/account';
import { ApiError } from './collab/api';
import { serverGone, serverStatus } from './collab/serverStatus';
import { createDocument, toFile } from './core';
import { createFolder, daysLeft, deleteFolder, DEVICE_FOLDERS_KEY, moveToFolder, moveToTrash, readDeviceFolders, restoreFromTrash, trashDue } from './persistence/deviceFolders';
import { createFile, deleteFile, listFiles } from './persistence/files';
import { IndexedDbStorage } from './persistence/indexedDbStorage';
import { MemoryStorage, type DocumentStorage } from './persistence/storage';
import type { HomeView } from './ui/collab/HomeCollab';
import { HomeScreen } from './ui/home/HomeScreen';

const DAY = 86_400_000;

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  clearAccount();
  vi.unstubAllGlobals();
});

describe('folders and the trash of this device', () => {
  it('keeps files in folders; a deleted folder leaves its files in none', () => {
    const folder = createFolder('  Client work ');
    moveToFolder(['a', 'b'], folder.id);
    moveToFolder(['b'], null);
    expect(readDeviceFolders()).toMatchObject({ folders: [{ name: 'Client work' }], places: { a: folder.id } });
    deleteFolder(folder.id);
    expect(readDeviceFolders()).toMatchObject({ folders: [], places: {} });
  });

  it('gives a file back to its folder when it is restored', () => {
    const folder = createFolder('Work');
    moveToFolder(['a'], folder.id);
    moveToTrash(['a']);
    restoreFromTrash(['a']);
    expect(readDeviceFolders()).toMatchObject({ places: { a: folder.id }, trash: {} });
  });

  it('counts the days left, and lets go only files nobody changed since', () => {
    const now = Date.parse('2026-12-22T12:00:00.000Z');
    const at = (days: number): string => new Date(now - days * DAY).toISOString();
    expect([daysLeft(at(0), now), daysLeft(at(29.5), now), daysLeft(at(40), now)]).toEqual([30, 1, 0]);
    const files = [
      { id: 'old', updatedAt: at(50) },
      { id: 'used', updatedAt: at(2) },
      { id: 'recent', updatedAt: at(50) },
      { id: 'never', updatedAt: at(400) },
    ];
    expect(trashDue(files, { old: at(31), used: at(31), recent: at(29) }, now)).toEqual({ expired: ['old'], inUse: ['used'] });
  });

  it('lists every file when what is kept is damaged, and says so when nothing can be kept', async () => {
    const storage = new MemoryStorage();
    await createFile(storage, 'One');
    for (const text of ['{broken', '[]', '{"trash":{"x":"no date"},"places":{"x":"no such folder"},"folders":[1]}']) {
      localStorage.setItem(DEVICE_FOLDERS_KEY, text);
      expect(readDeviceFolders()).toEqual({ folders: [], places: {}, trash: {} });
      expect(await listFiles(storage)).toHaveLength(1);
    }
    expect(() => moveToTrash(['a'], null)).toThrow('does not let Evora');
  });

  it('lists files made before there were folders, unchanged, and keeps images a file in the trash needs', async () => {
    const storage = new IndexedDbStorage(indexedDB, `upgrade-${Math.random()}`);
    const asset = { mimeType: 'image/png', width: 1, height: 1, name: 'dot' };
    const make = (name: string) => {
      const doc = createDocument(name);
      return toFile({ ...doc, assets: { abc: asset } } as unknown as typeof doc, { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' });
    };
    const [one, two] = [make('One'), make('Two')];
    await storage.save(one);
    await storage.save(two);
    await storage.saveAsset('abc', { mimeType: 'image/png', bytes: new ArrayBuffer(4) });
    expect((await listFiles(storage)).map((file) => file.name).sort()).toEqual(['One', 'Two']);
    expect(await storage.load(one.document.id)).toEqual(one);

    moveToTrash([one.document.id]);
    expect((await listFiles(storage)).map((file) => file.name)).toEqual(['Two']);
    expect((await listFiles(storage, { trashed: true })).map((file) => file.name)).toEqual(['One']);
    // The other file that uses the image is deleted for good: the one in the trash still has it.
    await deleteFile(storage, two.document.id);
    restoreFromTrash([one.document.id]);
    expect(await storage.load(one.document.id)).toEqual(one);
    expect(await storage.loadAsset('abc')).not.toBeNull();
    await storage.close();
  });
});

describe('whether there is a team server', () => {
  const answers = (status: number, body: string) => () => Promise.resolve(new Response(body, { status }));
  it('tells one that answers, none set, and one that is out of reach', async () => {
    expect(await serverStatus(true, answers(200, '{"ok":true}'))).toBe('ready');
    expect(await serverStatus(true, answers(503, '{"error":"No collaboration server is set."}'))).toBe('none');
    expect(await serverStatus(true, answers(502, '{"error":"no"}'))).toBe('unreachable');
    expect(await serverStatus(false, answers(200, '<!doctype html>'))).toBe('none');
    expect(await serverStatus(false, () => Promise.reject(new Error('offline')))).toBe('none');
    expect([serverGone(new ApiError('', 502)), serverGone(new ApiError('', 0)), serverGone(new ApiError('', 403)), serverGone(new Error())]).toEqual([true, true, false, false]);
  });
});

describe('the file browser', () => {
  function show(storage: DocumentStorage, view: HomeView = { kind: 'local' }) {
    const opened: string[] = [];
    const went: string[] = [];
    const screenOf = (at: HomeView) => <HomeScreen storage={storage} onOpen={(id) => opened.push(id)} view={at} onNavigate={(hash) => went.push(hash)} />;
    const { rerender } = render(screenOf(view));
    return { opened, went, go: (at: HomeView) => rerender(screenOf(at)) };
  }
  const rail = () => screen.getByRole('navigation', { name: 'Files' });

  it('has its rail without an account, and says what working together needs when there is no server', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('not found', { status: 404 })));
    const { went } = show(new MemoryStorage());
    await screen.findByText('No design files yet');
    for (const name of ['Recents', 'Favorites', 'Files on this device', 'Trash', 'Community']) expect(within(rail()).getByRole('button', { name })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start from a template' }));
    expect(went).toEqual(['#/community']);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    const dialog = await screen.findByRole('dialog', { name: 'Work with your team' });
    expect(within(dialog).getByRole('link', { name: 'How to run a team server' })).toBeTruthy();
    expect(screen.queryByLabelText('Password')).toBeNull();
  });

  it('asks to sign in when a server answers', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ ok: true })));
    show(new MemoryStorage());
    fireEvent.click(await screen.findByRole('button', { name: 'Get started' }));
    expect(await screen.findByRole('dialog', { name: 'Sign in' })).toBeTruthy();
  });

  it('explains a server that does not answer to someone signed in, and still shows this device’s files', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ error: 'raw words' }, { status: 502 })));
    setAccount({ token: 't', user: { id: 'u', name: 'Ada', email: 'ada@example.com', color: '#0d99ff' } } as Parameters<typeof setAccount>[0]);
    const storage = new MemoryStorage();
    await createFile(storage, 'Mine');
    const { go } = show(storage);
    expect((await screen.findByText(/Your team server does not answer/)).textContent).toContain('work without it');
    expect(await screen.findByRole('button', { name: 'Open Mine' })).toBeTruthy();
    go({ kind: 'shared' });
    expect(await screen.findByText(/They appear again when it does/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('raw words');
  });

  it('moves chosen files to the trash, with a way back, and deletes for good only after asking', async () => {
    const storage = new MemoryStorage();
    for (const name of ['One', 'Two', 'Three']) await createFile(storage, name);
    const { opened, go } = show(storage);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select One' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Two' }), { ctrlKey: true });
    expect(opened).toEqual([]);
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Selected files' })).getByRole('button', { name: 'Move to trash' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Open One' })).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('button', { name: 'Open One' })).toBeTruthy();

    // Everything, from the keyboard.
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'Delete' });
    await screen.findByText('No design files yet');
    go({ kind: 'device-trash' });
    fireEvent.click(await screen.findByRole('button', { name: 'Restore Three' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Restore Three' })).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Delete One forever' }));
    expect(await storage.list()).toHaveLength(3);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete forever' }));
    await waitFor(async () => expect((await storage.list()).map((file) => file.name).sort()).toEqual(['Three', 'Two']));
  });

  it('keeps files in folders: a new file made in one is in it, and all are listed under this device', async () => {
    const storage = new MemoryStorage();
    await createFile(storage, 'Loose');
    const folder = createFolder('Work');
    const { opened, go } = show(storage, { kind: 'local', folderId: folder.id });
    expect(await screen.findByText(/Nothing in this folder yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New design file' }));
    await waitFor(() => expect(opened).toHaveLength(1));
    expect(readDeviceFolders().places).toEqual({ [opened[0] as string]: folder.id });
    go({ kind: 'local' });
    fireEvent.click(await screen.findByRole('button', { name: 'More actions for Loose' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to folder…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(Object.keys(readDeviceFolders().places)).toHaveLength(2));
    go({ kind: 'local', folderId: 'gone' });
    expect(screen.getByText('This folder no longer exists.')).toBeTruthy();
  });

  it('empties the trash of files that have been there for 30 days when it opens', async () => {
    const storage = new MemoryStorage();
    const old = await createFile(storage, 'Old');
    await createFile(storage, 'Kept');
    // Changed before it went to the trash.
    const file = await storage.load(old.id);
    if (file) await storage.save({ ...file, meta: { ...file.meta, updatedAt: new Date(Date.now() - 60 * DAY).toISOString() } });
    moveToTrash([old.id], undefined, new Date(Date.now() - 31 * DAY));
    show(storage);
    await waitFor(async () => expect((await storage.list()).map((entry) => entry.name)).toEqual(['Kept']));
    expect(readDeviceFolders().trash).toEqual({});
  });
});
