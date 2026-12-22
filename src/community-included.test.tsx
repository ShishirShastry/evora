// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildIndex } from '../community/build-index';
import { createApi } from './collab/api';
import { createCommunityApi, KIND_LABELS } from './collab/community';
import { createFilesApi } from './collab/files';
import { browseCommunity, communityTags, createIncluded, listPlugins, type Included, type IncludedIndex, type IncludedResource } from './ui/community/included';
import { createDocument, parseFile, serializeFile, toFile } from './core';
import { createFile, openFile } from './persistence/files';
import { MemoryStorage } from './persistence/storage';
import { example } from './plugins/testing';
import { PluginRegistry } from './plugins/storage';
import { CommunityScreen, forgetCommunityChoices } from './ui/community/CommunityScreen';
import { PublishDialog } from './ui/community/PublishDialog';
import { pluginsStore, refreshInstalled, setPluginRegistry } from './ui/plugins/state';

/**
 * The Community without a server: the files, plugins and widgets that come
 * with Evora are found, filtered, sorted, opened and installed, and follow
 * what a server has when there is one. And the ones in `public/community/`
 * are what the list says they are.
 */

const made = (slug: string, fields: Partial<IncludedResource> = {}): IncludedResource => ({
  id: `evora-${slug}`,
  kind: 'template',
  title: slug,
  description: '',
  tags: [],
  license: 'MIT',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...fields,
});

const index: IncludedIndex = {
  resources: [
    made('mobile-app', { title: 'Mobile app', description: 'Screens for travel', tags: ['mobile'] }),
    made('line-icons', { title: 'Line icons', kind: 'icons', tags: ['icons'], updatedAt: '2026-12-05T00:00:00.000Z' }),
    made('wireframes', { title: 'Wireframes', kind: 'ui-kit', tags: ['mobile', 'web'], updatedAt: '2026-12-03T00:00:00.000Z' }),
  ],
  plugins: [
    { id: 'org.evora.rename-layers', name: 'Rename layers', description: 'Renames', version: '1.0.0', kind: 'plugin', author: 'Evora', updatedAt: '2026-12-01T00:00:00.000Z', file: 'plugins/rename-layers.evora-plugin' },
    { id: 'org.evora.vote-counter', name: 'Vote counter', description: 'Counts', version: '1.0.0', kind: 'widget', author: 'Evora', updatedAt: '2026-12-02T00:00:00.000Z', file: 'plugins/vote-counter.evora-plugin' },
  ],
};

const text = serializeFile(toFile(createDocument('Mobile app'), { createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' }));
const included: Included = createIncluded({
  base: 'app://evora/community/',
  fetch: async (url) => {
    if (url === 'app://evora/community/index.json') return Response.json(index);
    if (url === 'app://evora/community/files/evora-mobile-app.evora') return new Response(text);
    if (url === 'app://evora/community/plugins/rename-layers.evora-plugin') return Response.json(example('rename-layers'));
    return new Response('Not found', { status: 404 });
  },
});

const auth = () => ({ token: null, guestToken: null });
type Answer = (url: string) => Response;
const none: Answer = () => Response.json({ error: 'No collaboration server is set.' }, { status: 503 });
const clients = (answer: Answer) => {
  const options = { auth, fetch: async (url: string) => answer(url) };
  return { community: createCommunityApi(options), api: createApi(options), files: createFilesApi(options) };
};
const label = (kind: keyof typeof KIND_LABELS): string => KIND_LABELS[kind];
const titles = (answer: { items: { title: string }[] }): string[] => answer.items.map((item) => item.title);

let n = 0;
beforeEach(async () => {
  setPluginRegistry(new PluginRegistry(new IDBFactory(), `included-${n++}`, IDBKeyRange));
  pluginsStore.setState({ installed: [], loaded: false, pendingInstall: null, toasts: [] });
  await refreshInstalled();
});
afterEach(() => {
  cleanup();
  forgetCommunityChoices();
  setPluginRegistry(null);
});

describe('browsing with and without a server', () => {
  it('finds what comes with Evora without a server, and says there is none', async () => {
    const { community } = clients(none);
    const all = await browseCommunity(community, included, {}, label);
    expect(all).toMatchObject({ total: 3, server: 'none' });
    // Nothing chosen: in the order they are recommended in.
    expect(titles(all)).toEqual(['Mobile app', 'Line icons', 'Wireframes']);
    expect(titles(await browseCommunity(community, included, { sort: 'newest' }, label))).toEqual(['Line icons', 'Wireframes', 'Mobile app']);
    expect(titles(await browseCommunity(community, included, { sort: 'popular' }, label))).toEqual(['Mobile app', 'Line icons', 'Wireframes']);
    expect(titles(await browseCommunity(community, included, { q: 'TRAVEL mobile' }, label))).toEqual(['Mobile app']);
    expect(titles(await browseCommunity(community, included, { q: 'icon library' }, label))).toEqual(['Line icons']);
    expect(titles(await browseCommunity(community, included, { kind: 'ui-kit', tag: 'mobile' }, label))).toEqual(['Wireframes']);
    expect(await communityTags(community, included)).toEqual([
      { tag: 'mobile', count: 2 },
      { tag: 'icons', count: 1 },
      { tag: 'web', count: 1 },
    ]);
  });

  it('puts what the server has first, page by page, each item once', async () => {
    const served = Array.from({ length: 5 }, (_, i) => ({ ...made(`x${i}`), id: `r${i}`, title: `Served ${i}` }));
    const { community } = clients((url) => {
      const query = new URL(url, 'http://x').searchParams;
      const offset = Number(query.get('offset') ?? 0);
      return Response.json({ items: served.slice(offset, offset + Number(query.get('limit'))), total: 5 });
    });
    const seen: string[] = [];
    for (let offset = 0; offset < 8; offset += 3) {
      const page = await browseCommunity(community, included, { limit: 3, offset }, label);
      expect(page).toMatchObject({ total: 8, server: 'ok' });
      seen.push(...titles(page));
    }
    expect(seen).toEqual(['Served 0', 'Served 1', 'Served 2', 'Served 3', 'Served 4', 'Line icons', 'Wireframes', 'Mobile app']);
  });

  it('tells a server that fails from having none', async () => {
    const broken = clients(() => Response.json({ error: 'The disk is full' }, { status: 500 }));
    const answer = await browseCommunity(broken.community, included, {}, label);
    expect(answer.server).toBe('failed');
    expect((answer.error as Error).message).toBe('The disk is full');
    expect(answer.items).toHaveLength(3);
  });

  it('lists a plugin that is also in the server’s directory once, as the server has it', async () => {
    const entry = { id: 'org.evora.rename-layers', name: 'Rename layers', description: '', version: '2.0.0', kind: 'plugin' as const, author: { id: 'u', name: 'Ana' }, installs: 4, updatedAt: '2026-12-09T00:00:00.000Z' };
    const { entries } = await listPlugins(Promise.resolve([entry]), included);
    expect(entries.map((item) => [item.id, item.version, item.included ?? false])).toEqual([
      ['org.evora.rename-layers', '2.0.0', false],
      ['org.evora.vote-counter', '1.0.0', true],
    ]);
  });
});

describe('the Community page without a server', () => {
  const show = (answer: Answer, resourceId: string | null = null) => {
    const went: string[] = [];
    const storage = new MemoryStorage();
    render(<CommunityScreen storage={storage} resourceId={resourceId} onNavigate={(hash) => went.push(hash)} {...clients(answer)} included={included} />);
    return { went, storage };
  };

  it('shows the files with no error, and what a server would add', async () => {
    const { went } = show(none);
    const list = await screen.findByRole('list', { name: 'Resources' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(list.textContent).toContain('Included with Evora');
    expect(list.textContent).not.toContain('duplicate');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/needs a team server/)).toBeTruthy();
    fireEvent.click(within(list).getByRole('button', { name: 'Open Mobile app' }));
    expect(went).toEqual(['#/community/evora-mobile-app']);
  });

  it('says what a server that fails said, above the files that come with Evora', async () => {
    show(() => Response.json({ error: 'The disk is full' }, { status: 500 }));
    expect((await screen.findByRole('alert')).textContent).toBe('The disk is full');
    expect(screen.getByRole('button', { name: 'Open Mobile app' })).toBeTruthy();
  });

  it('opens one copy on this device, however often the button is pressed', async () => {
    const { went, storage } = show(none, 'evora-mobile-app');
    const button = await screen.findByRole('button', { name: 'Open a copy on this device' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(went).toHaveLength(1));
    const files = await storage.list();
    expect(files).toHaveLength(1);
    expect(went[0]).toBe(`#/file/${files[0]?.id}`);
    expect(screen.queryByRole('button', { name: 'Duplicate' })).toBeNull();
  });

  it('installs a plugin after showing what it asks for', async () => {
    show(none);
    fireEvent.click(screen.getByRole('tab', { name: 'Plugins & widgets' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Install Rename layers' }));
    const dialog = await screen.findByRole('dialog', { name: 'Install plugin' });
    expect(within(dialog).getByRole('region', { name: 'Permissions' }).textContent).toContain('Change the current file');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Install' }));
    expect(await screen.findByRole('button', { name: 'Installed: Rename layers' })).toBeTruthy();
    expect(pluginsStore.getState().installed.map((record) => record.id)).toEqual(['org.evora.rename-layers']);

    fireEvent.change(screen.getByRole('combobox', { name: 'Show' }), { target: { value: 'widget' } });
    await waitFor(() => expect(screen.queryByText('Rename layers')).toBeNull());
    expect(screen.getByText('Vote counter')).toBeTruthy();
  });

  it('offers to save the file instead of publishing it', async () => {
    const storage = new MemoryStorage();
    const file = await createFile(storage, 'Poster');
    const { community, api } = clients(none);
    render(<PublishDialog source={{ kind: 'local', fileId: file.id, name: 'Poster' }} storage={storage} onClose={() => undefined} onNavigate={() => undefined} api={api} community={community} />);
    expect(await screen.findByRole('button', { name: 'Save file to share…' })).toBeTruthy();
  });
});

describe('what is in public/community', () => {
  const root = join(import.meta.dirname, '..');
  const folder = join(root, 'public', 'community');

  it('is what its list says (after a change: node community/build-index.ts)', () => {
    expect(JSON.parse(readFileSync(join(folder, 'index.json'), 'utf8'))).toEqual(buildIndex(root));
  });

  it('opens: every file is whole, needs no repairs, and has its pictures', async () => {
    for (const resource of buildIndex(root).resources) {
      const raw = JSON.parse(readFileSync(join(folder, 'files', `${resource.id}.evora`), 'utf8')) as unknown;
      expect(parseFile(raw).repairs, resource.id).toEqual([]);
      const storage = new MemoryStorage();
      const { copyIncluded } = await import('./ui/community/includedCopy');
      const id = await copyIncluded({ ...included, file: async () => new TextEncoder().encode(JSON.stringify(raw)) }, storage, resource.id);
      const opened = await openFile(storage, id);
      expect(Object.keys(opened?.doc.nodes ?? {}).length, resource.id).toBeGreaterThan(2);
      for (const hash of Object.keys(opened?.doc.assets ?? {})) expect(await storage.loadAsset(hash), `${resource.id}: ${hash}`).not.toBeNull();
      expect(existsSync(join(folder, 'covers', `${resource.id}.png`))).toBe(true);
    }
  });
});
