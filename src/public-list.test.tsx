// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkSubmission } from '../community/entry';
import { createCommunityApi, KIND_LABELS } from './collab/community';
import { createApi } from './collab/api';
import { createDocument, serializeFile, toFile } from './core';
import { desktopCsp } from './persistence/desktopContract';
import { createFile } from './persistence/files';
import { MemoryStorage } from './persistence/storage';
import { example } from './plugins/testing';
import { PluginRegistry } from './plugins/storage';
import { CommunityScreen, forgetCommunityChoices } from './ui/community/CommunityScreen';
import { browseCommunity, communityTags, createIncluded, listPlugins } from './ui/community/included';
import { LIST_URL, reportUrl, submissionUrl } from './ui/community/listFormat';
import { createPublicList, publicListAllowed, withPublicList } from './ui/community/publicList';
import { PublishDialog } from './ui/community/PublishDialog';
import { PublishToListDialog } from './ui/community/PublishToListDialog';
import { pluginsStore, refreshInstalled, setPluginRegistry } from './ui/plugins/state';

/** The public list in the app: read quietly, kept for offline, shown with the rest, turned off; and sending something in. */

const { appCsp } = (await import('../server/static' as string)) as { appCsp(host: string | undefined, frameAncestors?: string, publicList?: boolean): string };
const { readConfig } = (await import('../server/config' as string)) as { readConfig(args: string[], env: Record<string, string>): { publicList: boolean } };

const by = { id: 11, login: 'ada-l', name: 'Ada' };
const shared = { by, sha256: 'a'.repeat(64), updatedAt: '2026-12-20T00:00:00.000Z' };
const index = {
  resources: [{ id: 'list-7', kind: 'template', title: 'Trip planner', description: 'By train', tags: ['travel'], license: 'CC BY 4.0', createdAt: '2026-12-20T00:00:00.000Z', cover: 'covers/list-7.png', issue: 7, ...shared }],
  plugins: [
    { id: 'com.example.rename-layers', name: 'Tidy names', description: 'Tidies', version: '1.0.0', kind: 'plugin', license: 'MIT', author: 'Ada', file: 'plugins/list-8.evora-plugin', issue: 8, ...shared },
    { id: 'com.example.own', name: 'Taken', description: '', version: '9.0.0', kind: 'plugin', license: 'MIT', author: 'Ada', file: 'plugins/list-9.evora-plugin', issue: 9, ...shared },
  ],
};
const text = serializeFile(toFile(createDocument('Trip planner'), { createdAt: shared.updatedAt, updatedAt: shared.updatedAt }));
const renamed = { ...example('rename-layers'), manifest: { ...example('rename-layers').manifest, id: 'com.example.rename-layers', name: 'Tidy names' } };

const online = async (url: string): Promise<Response> => {
  if (url === `${LIST_URL}index.json`) return Response.json(index);
  if (url === `${LIST_URL}files/list-7.evora`) return new Response(text);
  if (url === `${LIST_URL}plugins/list-8.evora-plugin`) return Response.json(renamed);
  return new Response('Not found', { status: 404 });
};
const own = createIncluded({
  base: 'app://evora/community/',
  fetch: async () => Response.json({ resources: [], plugins: [{ id: 'com.example.own', name: 'Own', description: '', version: '1.0.0', kind: 'plugin', author: 'Evora', updatedAt: shared.updatedAt, file: 'plugins/own.evora-plugin' }] }),
});
const allowed = async (): Promise<boolean> => true;
const none = { auth: () => ({ token: null, guestToken: null }), fetch: async () => Response.json({ error: 'No server' }, { status: 503 }) };
const community = createCommunityApi(none);
const label = (kind: keyof typeof KIND_LABELS): string => KIND_LABELS[kind];

let n = 0;
beforeEach(async () => {
  localStorage.clear();
  setPluginRegistry(new PluginRegistry(new IDBFactory(), `public-${n++}`, IDBKeyRange));
  pluginsStore.setState({ installed: [], loaded: false, pendingInstall: null, toasts: [] });
  await refreshInstalled();
});
afterEach(() => {
  cleanup();
  forgetCommunityChoices();
  setPluginRegistry(null);
});

describe('reading the public list', () => {
  it('asks only when it is looked at, once, and sends nothing about the person', async () => {
    const fetch = vi.fn((url: string, _init: RequestInit) => online(url));
    const list = createPublicList({ fetch, allowed });
    const source = withPublicList(own, list);
    expect(fetch).not.toHaveBeenCalled();
    // What comes with Evora is there while the list has not answered, and even if it never does.
    const silent = withPublicList(own, createPublicList({ fetch: () => new Promise(() => undefined), allowed }));
    expect((await silent.index()).plugins).toHaveLength(1);
    await source.index();
    await list.refresh();
    await source.index();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
    const page = await browseCommunity(community, source, { q: 'ada train' }, label);
    expect(page.items).toMatchObject([{ id: 'list-7', author: { name: 'Ada' } }]);
    expect(await communityTags(community, source)).toEqual([{ tag: 'travel', count: 1 }]);
    // A plugin that comes with Evora is not replaced by one of the same ID.
    const { entries } = await listPlugins(community.pluginDirectory('', ''), source, {});
    expect(entries.map((entry) => [entry.name, entry.listed?.by.login])).toEqual([['Own', undefined], ['Tidy names', 'ada-l']]);
  });

  it('keeps what it read for when there is no internet, and says nothing about it', async () => {
    await createPublicList({ fetch: online, allowed }).refresh();
    const changed = vi.fn();
    const offline = createPublicList({ fetch: async () => Promise.reject(new TypeError('Failed to fetch')), allowed });
    offline.onChange(changed);
    await offline.refresh();
    expect(offline.current().resources).toHaveLength(1);
    expect(changed).not.toHaveBeenCalled();
    await expect(offline.file('list-7')).rejects.toThrow('online');
    for (const answer of ['<html>', '[]', '{"resources":[{"id":"evora-x"}]}']) {
      localStorage.clear();
      const odd = createPublicList({ fetch: async () => new Response(answer), allowed });
      await odd.refresh();
      expect(odd.current()).toEqual({ resources: [], plugins: [] });
    }
  });

  it('is off when turned off here, or by the owner of the server', async () => {
    const fetch = vi.fn((url: string) => online(url));
    const list = createPublicList({ fetch, allowed });
    await list.refresh();
    list.setEnabled(false);
    expect(list.current().resources).toEqual([]);
    await list.refresh();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(createPublicList({ fetch, allowed }).enabled()).toBe(false);
    list.setEnabled(true);
    await list.refresh();
    expect(list.current().resources).toHaveLength(1);

    const barred = createPublicList({ fetch, allowed: async () => false });
    await barred.refresh();
    expect(barred.current().resources).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await publicListAllowed(async () => ({ ok: true, publicList: false }))).toBe(false);
    expect(await publicListAllowed(async () => ({ ok: true }))).toBe(true);
    expect(await publicListAllowed(() => Promise.reject(new Error('none')))).toBe(true);
    expect(readConfig([], {}).publicList).toBe(true);
    expect(readConfig([], { EVORA_PUBLIC_LIST: 'off' }).publicList).toBe(false);
    expect(() => readConfig([], { EVORA_PUBLIC_LIST: 'maybe' })).toThrow('EVORA_PUBLIC_LIST');
  });

  it('is the one host more that the policies allow, for fetching and pictures', () => {
    const host = 'https://raw.githubusercontent.com';
    const names = (csp: string): string[] => csp.split('; ').filter((part) => part.includes('github')).map((part) => part.split(' ')[0]!);
    for (const csp of [desktopCsp(null), appCsp('localhost:8787')]) {
      expect(names(csp).sort()).toEqual(['connect-src', 'img-src']);
      expect(csp.match(/\S*github\S*/g)?.map((source) => source.replace(';', ''))).toEqual([host, host]);
    }
    expect(appCsp('localhost:8787', "'none'", false)).not.toContain('github');
  });
});

describe('the public list on the screen', () => {
  const show = (resourceId: string | null = null) => render(<CommunityScreen storage={new MemoryStorage()} resourceId={resourceId} onNavigate={() => undefined} community={community} api={createApi(none)} included={withPublicList(own, createPublicList({ fetch: online, allowed }))} />);

  it('shows who made an entry, that it is from the list, and how to report it', async () => {
    show();
    await screen.findByRole('button', { name: 'Open Trip planner' });
    expect(screen.getByText('Public list')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /Show the public list/ }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Open Trip planner' })).toBeNull());
    cleanup();
    localStorage.clear();
    show('list-7');
    expect(await screen.findByText('@ada-l on GitHub')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Report on GitHub…' }).getAttribute('href')).toBe(reportUrl({ title: 'Trip planner', issue: 7 }));
  });

  it('says before installing that someone else wrote the plugin', async () => {
    show();
    fireEvent.click(await screen.findByRole('tab', { name: 'Plugins & widgets' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Install Tidy names' }));
    expect((await screen.findByRole('note')).textContent).toContain('Written by someone else, not by Evora: Ada (@ada-l on GitHub)');
  });
});

describe('sending something in', () => {
  it('saves a .zip the check accepts, and opens the form, once the person agreed', async () => {
    const save = vi.fn<(name: string, bytes: Uint8Array) => void>();
    const open = vi.fn<(url: string) => void>();
    const doc = createDocument('Trip planner');
    render(<PublishToListDialog what={{ type: 'file', name: 'Trip: planner/2', load: async () => ({ doc, loadAsset: async () => null }) }} onClose={() => undefined} cover={async () => null} save={save} open={open} allowed={allowed} />);
    const send = screen.getByRole('button', { name: 'Save .zip and open GitHub' }) as HTMLButtonElement;
    fireEvent.change(screen.getByRole('textbox', { name: /Your name/ }), { target: { value: 'Ada' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Tags' }), { target: { value: 'Travel, trains' } });
    await waitFor(() => expect(send.disabled).toBe(true));
    fireEvent.click(screen.getByRole('checkbox', { name: /Anyone online can see/ }));
    await waitFor(() => expect(send.disabled).toBe(false));
    fireEvent.click(send);
    await screen.findByText(/Nothing is sent until you do/);
    expect(save.mock.calls[0]?.[0]).toBe('Trip-planner-2.zip');
    expect(open).toHaveBeenCalledWith(submissionUrl('Trip: planner/2'));
    expect(open.mock.calls[0]?.[0]).toContain('https://github.com/ShishirShastry/evora/issues/new?template=community-entry.yml');
    const checked = await checkSubmission(save.mock.calls[0]?.[1] as Uint8Array);
    expect(checked.submission).toMatchObject({ type: 'file', title: 'Trip: planner/2', name: 'Ada', tags: ['travel', 'trains'], license: 'CC BY 4.0' });
  });

  it('sends a plugin the same way', async () => {
    const save = vi.fn<(name: string, bytes: Uint8Array) => void>();
    render(<PublishToListDialog what={{ type: 'plugin', bundle: renamed }} onClose={() => undefined} save={save} open={() => undefined} allowed={allowed} />);
    expect((screen.getByRole('combobox', { name: 'License' }) as HTMLSelectElement).value).toBe('MIT');
    fireEvent.change(screen.getByRole('textbox', { name: /Your name/ }), { target: { value: 'Ada' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Save .zip and open GitHub' }));
    await screen.findByText(/Nothing is sent until you do/);
    expect(await checkSubmission(save.mock.calls[0]?.[1] as Uint8Array)).toMatchObject({ type: 'plugin', bundle: renamed });
  });

  it('is what Publish to Community… offers without a server, beside saving the file, and never where the owner turned it off', async () => {
    const storage = new MemoryStorage();
    const { id } = await createFile(storage, 'Mine');
    const source = { kind: 'local' as const, fileId: id, name: 'Mine' };
    render(<PublishDialog source={source} storage={storage} onClose={() => undefined} onNavigate={() => undefined} api={createApi(none)} community={community} cover={async () => null} />);
    expect(await screen.findByRole('button', { name: 'Save .zip and open GitHub' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save file to share…' })).toBeTruthy();
    cleanup();

    const server = (publicList: boolean) => ({ ...none, fetch: async (url: string) => Response.json(url.includes('/health') ? { ok: true, ...(publicList ? {} : { publicList: false }) } : { tags: [] }) });
    const first = render(<PublishDialog source={source} storage={storage} onClose={() => undefined} onNavigate={() => undefined} api={createApi(server(true))} community={createCommunityApi(server(true))} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Everyone, on the public list…' }));
    expect(await screen.findByRole('button', { name: 'Save .zip and open GitHub' })).toBeTruthy();
    first.unmount();
    render(<PublishDialog source={source} storage={storage} onClose={() => undefined} onNavigate={() => undefined} api={createApi(server(false))} community={createCommunityApi(server(false))} />);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('button', { name: 'Everyone, on the public list…' })).toBeNull();
  });
});
