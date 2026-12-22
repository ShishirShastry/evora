import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api as defaultApi, errorMessage, type EvoraApi } from '../../collab/api';
import {
  communityApi as defaultCommunity,
  copyToDevice,
  KIND_LABELS,
  RESOURCE_KINDS,
  type CommunityApi,
  type ResourceDetail,
  type ResourceKind,
  type ResourceSummary,
} from '../../collab/community';
import { filesApi as defaultFiles, type FilesApi, type Project } from '../../collab/files';
import { asListed, browseCommunity, communityTags, detailOf, included as defaultIncluded, isIncluded, listPlugins, needsNoServer, type Included, type ListedPlugin, type ServerState } from './included';
import type { Workspace } from '../../collab/protocol';
import { translateMessage } from '../../i18n/translate';
import { desktopBridge } from '../../persistence/desktop';
import type { DocumentStorage } from '../../persistence/storage';
import { AccountDialog } from '../collab/AccountDialog';
import { AccountMenu } from '../collab/AccountMenu';
import { Avatar } from '../collab/Avatar';
import { timeAgo, useAccount } from '../collab/hooks';
import { Dialog } from '../components/Dialog';
import { Icon, Wordmark } from '../components/Icon';
import { openCollaborationSettings } from '../desktop/DesktopMount';
import { Confirm, Glyph } from '../files/parts';
import { InstallButton, installListed, PluginInstaller } from '../plugins/PluginManager';
import { copyIncluded, shareIncluded } from './includedCopy';
import { isListed, type ListedResource } from './listFormat';
import { BackButton } from '../components/BackButton';
import { PublicListSetting, ReportLink, usePublicList } from './PublicListParts';

interface CommunityScreenProps {
  storage: DocumentStorage | null;
  /** The resource whose page is shown (`#/community/<id>`), or none for browsing. */
  resourceId?: string | null;
  onNavigate: (hash: string) => void;
  api?: EvoraApi;
  community?: CommunityApi;
  files?: FilesApi;
  /** What comes with Evora, shown with or without a server. */
  included?: Included;
}

/**
 * `#/community` and `#/community/<id>`: the Community (spec §24), free for
 * everyone. Browse and search what people published, see a resource's page,
 * duplicate it into a workspace or keep a copy on this device; find and
 * install plugins and widgets; and, signed in, your own published resources.
 * The files, plugins and widgets that come with Evora are there without a
 * server too (src/ui/community/included.ts), and so is the public list, what
 * people offer to everyone on GitHub (src/ui/community/publicList.ts).
 */
export function CommunityScreen({ storage, resourceId = null, onNavigate, api = defaultApi, community = defaultCommunity, files = defaultFiles, included = defaultIncluded }: CommunityScreenProps) {
  return (
    <main className="flex h-full flex-col gap-1.5 overflow-hidden bg-bg p-1.5">
      <header className="ev-panel flex h-12 flex-none items-center gap-3 px-2">
        <BackButton label="Back to home" onClick={() => onNavigate('#/')} />
        <h1 className="m-0 flex items-center gap-3 text-[15px] leading-none">
          <Wordmark size={24} />
          <span className="text-[13px] font-semibold text-dim">Community</span>
        </h1>
        <div className="flex-1" />
        <AccountMenu />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[1120px] px-4 pb-12 pt-7 sm:px-8">
          {resourceId ? (
            <ResourcePage key={resourceId} id={resourceId} storage={storage} onNavigate={onNavigate} api={api} community={community} files={files} included={included} />
          ) : (
            <BrowsePage community={community} included={included} onNavigate={onNavigate} />
          )}
        </div>
      </div>
      <PluginInstaller />
    </main>
  );
}

// ------------------------------------------------------------------ browsing

type Tab = 'resources' | 'plugins' | 'mine';

function TabButton({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    // On a phone the tabs share the width, so all three stay in view.
    <button type="button" role="tab" aria-selected={selected} className="ev-segment whitespace-nowrap !px-3 text-[12px] max-sm:!flex-auto max-sm:!px-1.5 max-sm:text-[11.5px] sm:!flex-none" onClick={onClick}>
      {children}
    </button>
  );
}

/** What was chosen in the Community (its tab, search, filters and order), kept while the app is open: going to a file or a resource and back finds it as it was. */
const kept = new Map<string, unknown>();
export function forgetCommunityChoices(): void {
  kept.clear();
}
function useKept<T>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : initial));
  const set = useCallback(
    (next: T): void => {
      kept.set(key, next);
      setValue(next);
    },
    [key],
  );
  return [value, set];
}

export function BrowsePage({ community, included, onNavigate }: { community: CommunityApi; included: Included; onNavigate: (hash: string) => void }) {
  const account = useAccount();
  const [tab, setTab] = useKept<Tab>('tab', 'resources');
  const shown: Tab = tab === 'mine' && !account ? 'resources' : tab;
  return (
    <>
      <div className="mb-2 flex flex-wrap items-end gap-3">
        <div>
          <h2 className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-ink">Explore the Community</h2>
          <p className="m-0 mt-1 text-dim">Design files, templates, UI kits, components, icons, plugins and widgets, free for everyone.</p>
        </div>
      </div>
      <div role="tablist" aria-label="Community sections" className="ev-segmented my-5 flex w-full sm:inline-flex sm:w-auto">
        <TabButton selected={shown === 'resources'} onClick={() => setTab('resources')}>
          Files & templates
        </TabButton>
        <TabButton selected={shown === 'plugins'} onClick={() => setTab('plugins')}>
          Plugins & widgets
        </TabButton>
        {account && (
          <TabButton selected={shown === 'mine'} onClick={() => setTab('mine')}>
            Your resources
          </TabButton>
        )}
      </div>
      {shown === 'resources' && <ResourcesTab community={community} included={included} onNavigate={onNavigate} />}
      {shown === 'plugins' && <PluginsTab community={community} included={included} />}
      {shown === 'mine' && <MineTab community={community} onNavigate={onNavigate} />}
    </>
  );
}

/** Without a server, a quiet word on what one would add; when there is one and it failed, what it said. */
function ServerNote({ server, error, hasItems }: { server: ServerState | null; error: unknown; hasItems: boolean }) {
  if (server === 'failed')
    return (
      <p role="alert" className="m-0 mb-4 text-danger">
        {errorMessage(error)}
      </p>
    );
  if (server !== 'none') return null;
  return (
    <p className="m-0 mt-5 text-[11.5px] leading-relaxed text-dim">
      {hasItems ? 'All of these are free to use. ' : ''}
      To publish a file, choose Publish to Community… in its menu in your files. Publishing only to your own team needs a team server.{' '}
      {desktopBridge() && (
        <button type="button" className="border-0 bg-transparent p-0 underline hover:no-underline" onClick={openCollaborationSettings}>
          Choose a server…
        </button>
      )}
    </p>
  );
}

const PAGE = 24;

const kindLabel = (kind: ResourceKind): string => translateMessage(KIND_LABELS[kind]);

function ResourcesTab({ community, included, onNavigate }: { community: CommunityApi; included: Included; onNavigate: (hash: string) => void }) {
  const [text, setText] = useKept('resources.text', '');
  const [query, setQuery] = useState(text);
  const [kind, setKind] = useKept<ResourceKind | null>('resources.kind', null);
  const [tag, setTag] = useKept<string | null>('resources.tag', null);
  /** Null until one is chosen: the newest first, or without a server what is recommended. */
  const [sort, setSort] = useKept<'newest' | 'popular' | null>('resources.sort', null);
  const [items, setItems] = useState<ResourceSummary[] | null>(null);
  const [total, setTotal] = useState(0);
  const [tags, setTags] = useState<{ tag: string; count: number }[]>([]);
  const [server, setServer] = useState<ServerState | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  /** Which question the list answers: more of an older one is not added to it. */
  const asked = useRef(0);
  const listVersion = usePublicList(included.list);

  // What is typed is searched for once typing pauses.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text), 250);
    return () => clearTimeout(timer);
  }, [text]);

  useEffect(() => {
    const question = ++asked.current;
    void browseCommunity(community, included, { q: query, kind, tag, sort: sort ?? undefined, limit: PAGE }, kindLabel).then((result) => {
      if (asked.current !== question) return;
      setItems(result.items);
      setTotal(result.total);
      setServer(result.server);
      setError(result.error);
    });
    return () => {
      asked.current++;
    };
  }, [community, included, query, kind, tag, sort, listVersion]);

  useEffect(() => {
    let current = true;
    void communityTags(community, included).then((list) => current && setTags(list));
    return () => {
      current = false;
    };
  }, [community, included, listVersion]);

  const more = (): void => {
    if (!items || loadingMore) return;
    const question = asked.current;
    setLoadingMore(true);
    void browseCommunity(community, included, { q: query, kind, tag, sort: sort ?? undefined, limit: PAGE, offset: items.length }, kindLabel)
      .then((result) => {
        if (asked.current !== question) return;
        setServer(result.server);
        setError(result.error);
        // The server went away in between: its part of the total is unknown, so what is shown stays as it is.
        if (result.server !== server) return;
        setItems([...items, ...result.items]);
        setTotal(result.total);
      })
      .finally(() => setLoadingMore(false));
  };

  return (
    <section aria-label="Files and templates">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="ev-input-shell flex h-8 min-w-[240px] flex-1 items-center gap-2 px-2.5 text-dim">
          <Glyph name="search" size={15} />
          <input
            className="min-w-0 flex-1 border-0 bg-transparent p-0 text-[12.5px] text-ink outline-none placeholder:text-faint"
            aria-label="Search the Community"
            placeholder="Search files, templates, UI kits, icons…"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        <select aria-label="Sort by" className="ev-field !h-8 !w-auto" value={sort ?? (server === 'none' ? 'popular' : 'newest')} onChange={(event) => setSort(event.target.value as 'newest' | 'popular')}>
          <option value="newest">Newest</option>
          {/* Without a server nobody counts duplicates: what comes with Evora is in an order of its own. */}
          <option value="popular">{server === 'none' ? 'Recommended' : 'Most duplicated'}</option>
        </select>
      </div>
      <div role="radiogroup" aria-label="Type" className="mb-3 flex flex-wrap gap-1.5">
        {[null, ...RESOURCE_KINDS].map((value) => (
          <button
            key={value ?? 'all'}
            type="button"
            role="radio"
            aria-checked={kind === value}
            className={`h-7 rounded-full border-0 px-3 text-[12px] font-medium transition-colors ${kind === value ? 'bg-ink text-bg' : 'bg-field text-dim shadow-[var(--ev-sunk)] hover:text-ink'}`}
            onClick={() => setKind(value)}
          >
            {/* The colour is on a span: the global `button { color: inherit }` rule is not in a layer, so it beats a text colour utility on the button itself. */}
            <span className={kind === value ? 'text-bg' : undefined}>{value ? KIND_LABELS[value] : 'All'}</span>
          </button>
        ))}
      </div>
      {tags.length > 0 && (
        <div aria-label="Tags" role="group" className="mb-5 flex flex-wrap items-center gap-1.5">
          {tags.map((entry) => (
            <button
              key={entry.tag}
              type="button"
              aria-pressed={tag === entry.tag}
              className={`group h-6 rounded-[6px] border-0 px-2 text-[11.5px] ${tag === entry.tag ? 'bg-accent' : 'bg-transparent hover:bg-hover'}`}
              onClick={() => setTag(tag === entry.tag ? null : entry.tag)}
            >
              {/* The colour on a span, as above: white on the accent when chosen. */}
              <span className={tag === entry.tag ? 'text-accent-ink' : 'text-dim group-hover:text-ink'}>#{entry.tag}</span>
            </button>
          ))}
        </div>
      )}
      {server === 'failed' && <ServerNote server={server} error={error} hasItems />}
      {items === null && <p className="m-0 text-dim">Loading…</p>}
      {items !== null && items.length === 0 && server !== 'failed' && (
        <p className="m-0 rounded-[12px] bg-panel px-6 py-8 text-center leading-relaxed text-dim shadow-[var(--ev-shadow-panel)]">
          {query || kind || tag ? 'Nothing matches. Try other words, or another type.' : 'Nothing has been published yet. Publish a file from its menu in your files: it is free.'}
        </p>
      )}
      {items !== null && items.length > 0 && (
        <>
          <p className="m-0 mb-3 text-[11.5px] text-dim" role="status">
            {total} {total === 1 ? 'resource' : 'resources'}
          </p>
          <ResourceGrid items={items} community={community} included={included} onOpen={(resource) => onNavigate(`#/community/${resource.id}`)} />
          {items.length < total && (
            <div className="mt-6 flex justify-center">
              <button type="button" className="ev-button" disabled={loadingMore} onClick={more}>
                Show more
              </button>
            </div>
          )}
        </>
      )}
      {server === 'none' && <ServerNote server={server} error={null} hasItems={(items?.length ?? 0) > 0} />}
      <PublicListSetting list={included.list} />
    </section>
  );
}

/** Resources as cards: the cover, the title, who made it, how often it was duplicated. */
export function ResourceGrid({ items, community, included = defaultIncluded, onOpen, extra }: { items: ResourceSummary[]; community: CommunityApi; included?: Included; onOpen: (resource: ResourceSummary) => void; extra?: (resource: ResourceSummary) => ReactNode }) {
  return (
    <ul aria-label="Resources" className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(232px,1fr))] gap-4 p-0">
      {items.map((resource) => {
        const ours = needsNoServer(resource.id);
        const cover = ours ? included.coverUrl(resource.id) : community.coverUrl(resource);
        return (
          <li key={resource.id} className="group relative flex flex-col rounded-[12px] bg-panel shadow-[var(--ev-shadow-panel)] transition-[translate,box-shadow] duration-150 ease-[var(--ev-ease)] hover:-translate-y-0.5 hover:shadow-[var(--ev-shadow-pop)]">
            <div aria-hidden="true" className="m-1.5 mb-0 flex aspect-[16/10] items-center justify-center overflow-hidden rounded-[9px] bg-field shadow-[var(--ev-sunk)]">
              {cover ? <img src={cover} alt="" loading="lazy" className="h-full w-full object-cover" /> : <span className="text-[24px] font-semibold text-faint">{Array.from(resource.title)[0]?.toUpperCase()}</span>}
            </div>
            <div className="flex flex-col gap-1 px-3 pb-3 pt-2">
              <button
                type="button"
                className="min-w-0 truncate border-0 bg-transparent p-0 text-left text-[12.5px] font-medium text-ink after:absolute after:inset-0 after:rounded-[12px] focus-visible:!outline-none focus-visible:after:shadow-[0_0_0_2px_var(--ev-ring)]"
                aria-label={`Open ${resource.title}`}
                onClick={() => onOpen(resource)}
              >
                {resource.title}
              </button>
              <span className="flex items-center gap-1.5 text-[11px] text-dim">
                <Avatar name={resource.author.name} color={resource.author.color} picture={resource.author.picture} size={14} />
                <span className="truncate">{resource.author.name}</span>
                <span aria-hidden="true">·</span>
                <span className="flex-none">{KIND_LABELS[resource.kind]}</span>
              </span>
              {ours ? (
                <span className="text-[11px] text-faint">{isIncluded(resource.id) ? 'Included with Evora' : 'Public list'}</span>
              ) : (
                <span className="flex items-center gap-1 text-[11px] text-faint">
                  <Glyph name="copy" size={11} />
                  {resource.duplicates} {resource.duplicates === 1 ? 'duplicate' : 'duplicates'}
                </span>
              )}
              {extra && <div className="relative z-10 mt-1 flex gap-1.5">{extra(resource)}</div>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function PluginsTab({ community, included }: { community: CommunityApi; included: Included }) {
  const [text, setText] = useKept('plugins.text', '');
  const [kind, setKind] = useKept<'' | 'plugin' | 'widget'>('plugins.kind', '');
  const [sort, setSort] = useKept<'newest' | 'popular'>('plugins.sort', 'newest');
  const [entries, setEntries] = useState<ListedPlugin[] | null>(null);
  const [server, setServer] = useState<ServerState | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const listVersion = usePublicList(included.list);
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      void listPlugins(community.pluginDirectory(text, kind), included, { q: text, kind, sort }).then((result) => {
        if (!current) return;
        setEntries(result.entries);
        setServer(result.server);
        setError(result.error);
      });
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [community, included, text, kind, sort, listVersion]);

  const install = (entry: ListedPlugin): void => {
    setBusy(entry.id);
    void installListed(entry, included).finally(() => setBusy(null));
  };

  return (
    <section aria-label="Plugins and widgets">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="ev-input-shell flex h-8 min-w-[240px] flex-1 items-center gap-2 px-2.5 text-dim">
          <Glyph name="search" size={15} />
          <input
            className="min-w-0 flex-1 border-0 bg-transparent p-0 text-[12.5px] text-ink outline-none placeholder:text-faint"
            aria-label="Search plugins and widgets"
            placeholder="Search plugins and widgets…"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        <select aria-label="Show" className="ev-field !h-8 !w-auto" value={kind} onChange={(event) => setKind(event.target.value as '' | 'plugin' | 'widget')}>
          <option value="">Plugins and widgets</option>
          <option value="plugin">Plugins</option>
          <option value="widget">Widgets</option>
        </select>
        <select aria-label="Sort by" className="ev-field !h-8 !w-auto" value={sort} onChange={(event) => setSort(event.target.value as 'newest' | 'popular')}>
          <option value="newest">Newest</option>
          <option value="popular">{server === 'none' ? 'Alphabetical' : 'Most installed'}</option>
        </select>
      </div>
      {server === 'failed' && <ServerNote server={server} error={error} hasItems />}
      {entries === null && <p className="m-0 text-dim">Loading…</p>}
      {entries && entries.length === 0 && server !== 'failed' && (
        <p className="m-0 rounded-[12px] bg-panel px-6 py-8 text-center text-dim shadow-[var(--ev-shadow-panel)]">
          {text || kind ? 'No plugins or widgets match.' : 'No plugins or widgets have been published yet.'}
        </p>
      )}
      {entries && entries.length > 0 && (
        <ul aria-label="Plugins" className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3 p-0">
          {entries.map((entry) => (
            <li key={entry.id} className="flex gap-3 rounded-[12px] bg-panel p-3 shadow-[var(--ev-shadow-panel)]">
              <span aria-hidden="true" className="flex h-10 w-10 flex-none items-center justify-center rounded-[10px] bg-field text-[16px] font-semibold text-dim shadow-[var(--ev-sunk)]">
                {Array.from(entry.name)[0]?.toUpperCase()}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[12.5px] font-medium text-ink">{entry.name}</span>
                <span className="line-clamp-2 text-[11.5px] leading-snug text-dim">{entry.description}</span>
                <span className="text-[11px] text-faint">
                  {entry.kind === 'widget' ? 'Widget' : 'Plugin'} · {entry.included && !entry.listed ? 'Included with Evora' : entry.author.name} · v{entry.version}
                  {entry.listed && ' · Public list'}
                  {!entry.included && ` · ${entry.installs === 1 ? '1 install' : `${entry.installs} installs`}`}
                </span>
              </div>
              <InstallButton entry={entry} busy={busy === entry.id} onInstall={install} />
            </li>
          ))}
        </ul>
      )}
      <p className="m-0 mt-4 text-[11.5px] text-dim">Once installed, they are in every file, under Plugins in the main menu.</p>
      {server === 'none' && <ServerNote server={server} error={null} hasItems={(entries?.length ?? 0) > 0} />}
      <PublicListSetting list={included.list} />
    </section>
  );
}

function MineTab({ community, onNavigate }: { community: CommunityApi; onNavigate: (hash: string) => void }) {
  const [items, setItems] = useState<ResourceSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unpublishing, setUnpublishing] = useState<ResourceSummary | null>(null);
  const load = useCallback(() => {
    community
      .mine()
      .then(setItems)
      .catch((cause: unknown) => setError(errorMessage(cause)));
  }, [community]);
  useEffect(load, [load]);
  return (
    <section aria-label="Your resources">
      {error && (
        <p role="alert" className="m-0 mb-4 text-danger">
          {error}
        </p>
      )}
      {items !== null && items.length === 0 && (
        <p className="m-0 rounded-[12px] bg-panel px-6 py-8 text-center leading-relaxed text-dim shadow-[var(--ev-shadow-panel)]">
          You have not published anything yet. Open a file’s menu in your files and choose “Publish to Community…”.
        </p>
      )}
      {items !== null && items.length > 0 && (
        <ResourceGrid
          items={items}
          community={community}
          onOpen={(resource) => onNavigate(`#/community/${resource.id}`)}
          extra={(resource) => (
            <button type="button" className="ev-button ev-button-danger !h-7" onClick={() => setUnpublishing(resource)}>
              Unpublish…
            </button>
          )}
        />
      )}
      {unpublishing && (
        <Confirm
          title="Unpublish resource"
          action="Unpublish"
          onClose={() => setUnpublishing(null)}
          onConfirm={() =>
            void community
              .unpublish(unpublishing.id)
              .then(load)
              .catch((cause: unknown) => setError(errorMessage(cause)))
          }
        >
          Take <strong className="font-semibold text-ink">{unpublishing.title}</strong> and all its versions out of the Community? Copies people already made are theirs to keep.
        </Confirm>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ a resource's page

interface ResourcePageProps {
  id: string;
  storage: DocumentStorage | null;
  onNavigate: (hash: string) => void;
  api: EvoraApi;
  community: CommunityApi;
  files: FilesApi;
  included?: Included;
}

export function ResourcePage({ id, storage, onNavigate, api, community, files, included = defaultIncluded }: ResourcePageProps) {
  const account = useAccount();
  const [resource, setResource] = useState<ResourceDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState<number | null>(null);
  const [duplicating, setDuplicating] = useState(false);
  const [signIn, setSignIn] = useState(false);
  const [unpublishing, setUnpublishing] = useState(false);
  const [busy, setBusy] = useState(false);

  const ours = needsNoServer(id);
  /** Who sent it in and how to report it, when it is on the public list. */
  const [listed, setListed] = useState<ListedResource | null>(null);

  const load = useCallback(() => {
    const read = async (): Promise<ResourceDetail> => {
      if (!needsNoServer(id)) return community.resource(id);
      const find = async () => (await included.index()).resources.find((resource) => resource.id === id);
      let found = await find();
      if (!found && isListed(id)) {
        // Opened by its address, before the list was read.
        await included.list?.refresh();
        found = await find();
        if (!found) throw new Error('This file is not on the public list, or the list cannot be reached now.');
      }
      if (!found) throw new Error('This file does not come with this version of Evora.');
      setListed(asListed(found));
      return detailOf(found);
    };
    read()
      .then((found) => {
        setResource(found);
        setError(null);
      })
      .catch((cause: unknown) => setError(errorMessage(cause)));
  }, [community, included, id]);
  useEffect(load, [load]);

  if (!resource)
    return (
      <>
        <BackLink onNavigate={onNavigate} />
        {error ? (
          <p role="alert" className="m-0 text-danger">
            {error}
          </p>
        ) : (
          <p className="m-0 text-dim">Loading…</p>
        )}
      </>
    );

  const chosen = version ?? resource.version;
  const cover = ours ? included.coverUrl(resource.id) : community.coverUrl(resource);
  const mine = !ours && account?.user.id === resource.author.id;

  const copyHere = (): void => {
    if (!storage || busy) return;
    setBusy(true);
    setError(null);
    void (ours ? copyIncluded(included, storage, resource.id) : copyToDevice(community, storage, resource.id, chosen))
      .then((fileId) => onNavigate(`#/file/${fileId}`))
      .catch((cause: unknown) => setError(errorMessage(cause)))
      .finally(() => setBusy(false));
  };

  return (
    <article aria-label={resource.title}>
      <BackLink onNavigate={onNavigate} />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-5">
          <div className="flex aspect-[16/10] items-center justify-center overflow-hidden rounded-[14px] bg-field shadow-[var(--ev-sunk)]">
            {cover ? <img src={cover} alt={`Cover of ${resource.title}`} className="h-full w-full object-contain" /> : <span className="text-dim">No cover</span>}
          </div>
          <section aria-label="Description">
            <h3 className="ev-section-title mb-2">About</h3>
            <p className="m-0 whitespace-pre-wrap leading-relaxed text-dim">{resource.description || 'No description.'}</p>
            {resource.tags.length > 0 && (
              <ul aria-label="Tags" className="m-0 mt-3 flex list-none flex-wrap gap-1.5 p-0">
                {resource.tags.map((tag) => (
                  <li key={tag} className="rounded-[6px] bg-field px-2 py-0.5 text-[11.5px] text-dim shadow-[var(--ev-sunk)]">
                    #{tag}
                  </li>
                ))}
              </ul>
            )}
          </section>
          {!ours && (
            <section aria-label="Versions">
              <h3 className="ev-section-title mb-2">Versions</h3>
              <ol className="m-0 flex list-none flex-col gap-0 rounded-[12px] bg-panel p-0 shadow-[var(--ev-shadow-panel)]">
                {resource.versions.map((entry) => (
                  <li key={entry.number} className="flex items-start gap-3 border-b border-line/60 px-3 py-2.5 last:border-b-0">
                    <span className="flex-none rounded-[5px] bg-field px-1.5 py-0.5 text-[11px] font-semibold text-ink shadow-[var(--ev-sunk)]">v{entry.number}</span>
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="text-[12px] text-ink">{entry.notes || (entry.number === 1 ? 'First published' : 'No notes')}</span>
                      <span className="text-[11px] text-faint">
                        {timeAgo(entry.createdAt)}
                        {entry.number === resource.version ? ' · latest' : ''}
                      </span>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
        <aside className="flex flex-col gap-4">
          <div className="ev-panel flex flex-col gap-3 p-4">
            <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-faint">{KIND_LABELS[resource.kind]}</span>
            <h2 className="m-0 text-[20px] font-semibold leading-tight tracking-[-0.02em] text-ink">{resource.title}</h2>
            <span className="flex items-center gap-2 text-dim">
              <Avatar name={resource.author.name} color={resource.author.color} picture={resource.author.picture} size={20} />
              {resource.author.name}
              {listed && <span className="truncate text-[11px] text-faint">@{listed.by.login} on GitHub</span>}
            </span>
            <dl className="m-0 grid grid-cols-2 gap-2 text-[11.5px]">
              {ours ? (
                <div>
                  <dt className="text-faint">License</dt>
                  <dd className="m-0 text-ink">{resource.license}</dd>
                </div>
              ) : (
                <div>
                  <dt className="text-faint">Duplicates</dt>
                  <dd className="m-0 text-ink">{resource.duplicates}</dd>
                </div>
              )}
              <div>
                <dt className="text-faint">Updated</dt>
                <dd className="m-0 text-ink">{timeAgo(resource.updatedAt)}</dd>
              </div>
            </dl>
            {resource.versions.length > 1 && (
              <label className="flex flex-col gap-1">
                <span className="text-dim">Version</span>
                <select className="ev-field" value={chosen} onChange={(event) => setVersion(Number(event.target.value))}>
                  {resource.versions.map((entry) => (
                    <option key={entry.number} value={entry.number}>
                      Version {entry.number}
                      {entry.number === resource.version ? ' (latest)' : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {/* What needs nothing first: signed out, that is a copy on this device. */}
            {(!ours || account) && (
              <button type="button" className="ev-button ev-button-primary" disabled={busy} onClick={() => (account ? setDuplicating(true) : setSignIn(true))}>
                <Glyph name="copy" size={14} />
                Duplicate
              </button>
            )}
            <button type="button" className={`ev-button ${ours && !account ? 'ev-button-primary' : ''}`} disabled={busy || !storage} onClick={copyHere}>
              <Glyph name="download" size={14} />
              Open a copy on this device
            </button>
            {error && (
              <p role="alert" className="m-0 text-danger">
                {error}
              </p>
            )}
            <p className="m-0 text-[11px] leading-relaxed text-dim">{listed ? 'Free to use, under the license above.' : ours && !account ? 'Free to use. The copy is yours: change it as you like.' : 'Free to use. Duplicate it into a workspace to edit with others, or keep a copy on this device without an account.'}</p>
            {listed && (
              <p className="m-0 text-[11px] leading-relaxed text-dim">
                From the public list: made by someone else, and looked at by a person before it was listed. <ReportLink entry={listed} />
              </p>
            )}
            {mine && (
              <button type="button" className="ev-button ev-button-danger" onClick={() => setUnpublishing(true)}>
                Unpublish…
              </button>
            )}
          </div>
        </aside>
      </div>
      {duplicating && (
        <DuplicateDialog
          api={api}
          files={files}
          title={resource.title}
          onClose={() => setDuplicating(false)}
          onDuplicate={async (workspaceId, projectId) => {
            const made = ours ? await shareIncluded(included, api, files, resource.id, workspaceId, projectId) : (await community.duplicate(resource.id, workspaceId, chosen, projectId)).id;
            onNavigate(`#/doc/${made}`);
          }}
        />
      )}
      {signIn && <AccountDialog mode="signup" reason="Duplicating into a workspace needs a free account. Or open a copy on this device, without one." onClose={() => setSignIn(false)} onDone={() => setDuplicating(true)} api={api} />}
      {unpublishing && (
        <Confirm
          title="Unpublish resource"
          action="Unpublish"
          onClose={() => setUnpublishing(false)}
          onConfirm={() =>
            void community
              .unpublish(resource.id)
              .then(() => onNavigate('#/community'))
              .catch((cause: unknown) => setError(errorMessage(cause)))
          }
        >
          Take <strong className="font-semibold text-ink">{resource.title}</strong> and all its versions out of the Community? Copies people already made are theirs to keep.
        </Confirm>
      )}
    </article>
  );
}

function BackLink({ onNavigate }: { onNavigate: (hash: string) => void }) {
  return (
    <button type="button" className="group mb-5 flex items-center gap-1 border-0 bg-transparent p-0" onClick={() => onNavigate('#/community')}>
      <span className="flex items-center gap-1 text-dim group-hover:text-ink">
        <span className="inline-flex rotate-180">
          <Icon name="chevronRight" size={14} />
        </span>
        Community
      </span>
    </button>
  );
}

interface DuplicateDialogProps {
  api: EvoraApi;
  files: FilesApi;
  title: string;
  onClose: () => void;
  onDuplicate: (workspaceId: string, projectId: string | null) => Promise<void>;
}

/** Choosing where a duplicate goes: one of your workspaces where you can edit, and a project in it. */
export function DuplicateDialog({ api, files, title, onClose, onDuplicate }: DuplicateDialogProps) {
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  const [workspaceId, setWorkspaceId] = useState('');
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .listWorkspaces()
      .then((list) => {
        const editable = list.filter((workspace) => workspace.role !== 'viewer');
        setWorkspaces(editable);
        setWorkspaceId((current) => current || editable[0]?.id || '');
      })
      .catch((cause: unknown) => setError(errorMessage(cause)));
  }, [api]);

  useEffect(() => {
    setProjectId('');
    if (!workspaceId) return;
    files
      .projects(workspaceId)
      .then(setProjects)
      .catch(() => setProjects([]));
  }, [files, workspaceId]);

  return (
    <Dialog
      title={`Duplicate “${title}”`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="ev-button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="ev-button ev-button-primary"
            disabled={!workspaceId || busy}
            onClick={() => {
              setBusy(true);
              setError(null);
              void onDuplicate(workspaceId, projectId || null)
                .then(onClose)
                .catch((cause: unknown) => {
                  setError(errorMessage(cause));
                  setBusy(false);
                });
            }}
          >
            {busy ? 'Duplicating…' : 'Duplicate'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {workspaces !== null && workspaces.length === 0 && <p className="m-0 text-dim">You cannot add files to any workspace. Make a workspace of your own first.</p>}
        <label className="flex flex-col gap-1">
          <span className="text-dim">Workspace</span>
          <select className="ev-field" value={workspaceId} onChange={(event) => setWorkspaceId(event.target.value)} disabled={!workspaces?.length}>
            {workspaces?.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-dim">Project</span>
          <select className="ev-field" value={projectId} onChange={(event) => setProjectId(event.target.value)} disabled={!workspaceId}>
            <option value="">No project (workspace root)</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </label>
        {error && (
          <p role="alert" className="m-0 text-danger">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
