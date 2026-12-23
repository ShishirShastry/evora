import { dateLocale } from '../../i18n/translate';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { changeSitePage, framesOfSitePage, isLanguageTag, makeHomePage, patchNodes, placeFrame, siteFrames, siteOf, setTemplate, writeZip, type SitePage, type SiteSettings } from '../../core';
import { errorMessage } from '../../collab/api';
import { siteName, sitesApi, siteUrl, type SiteStatus } from '../../collab/sites';
import { exportWebsite, sitePreview, type Website } from '../../engine/export/website';
import { WEBSITE_EVENT } from '../../state/website';
import { useCollab, useCollabState } from '../collab/CollabContext';
import { copyText, useAccount } from '../collab/hooks';
import { useCopyRestricted } from '../collab/useSharing';
import { Dialog } from '../components/Dialog';
import { formatBytes } from '../panels/exportPreview';
import { useEditor, useEditorContext } from './EditorContext';
import { WebsiteContent } from './WebsiteContent';
import { WebsiteDomain } from './WebsiteDomain';
import { LineField, Row } from './WebsiteFields';
import { downloadBytes, exportEnvironment } from './exporting';

/**
 * Publish as website (File menu): the pages of the site and the frames each
 * is made from, a preview of them, the site as a ZIP archive for any web
 * host, and, for a shared file, publishing it on the collaboration server.
 */

/** Opens the website dialog when asked. */
export function WebsiteMount() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onOpen = (): void => setOpen(true);
    window.addEventListener(WEBSITE_EVENT, onOpen);
    return () => window.removeEventListener(WEBSITE_EVENT, onOpen);
  }, []);
  return open ? <WebsiteDialog onClose={() => setOpen(false)} /> : null;
}

const PREVIEW_WIDTH = 440;
const PREVIEW_HEIGHT = 440;

type Built = { site: Website; settings: SiteSettings } | { error: string };

export function WebsiteDialog({ onClose }: { onClose: () => void }) {
  const { store, storage, images } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const readOnly = useEditor((s) => s.readOnly);
  const restricted = useCopyRestricted();
  const settings = useMemo(() => siteOf(doc, pageId), [doc, pageId]);
  const frames = useMemo(() => siteFrames(doc, pageId), [doc, pageId]);
  const ready = settings.pages.some((page) => framesOfSitePage(doc, pageId, page).length > 0);

  const change = (label: string, next: (settings: SiteSettings) => SiteSettings): void => {
    const state = store.getState();
    const before = siteOf(state.doc, state.pageId);
    const website = next(before);
    if (website !== before) state.apply(label, (current) => patchNodes(current, { [state.pageId]: { website } }));
  };

  const build = useCallback(
    async (signal?: AbortSignal): Promise<{ site: Website; settings: SiteSettings }> => {
      const state = store.getState();
      const wanted = siteOf(state.doc, state.pageId);
      return { site: await exportWebsite(state.doc, state.pageId, wanted, exportEnvironment(storage, images), { signal }), settings: wanted };
    },
    [store, storage, images],
  );

  // The preview is made again a moment after the design or the settings last changed.
  const [built, setBuilt] = useState<Built | null>(null);
  useEffect(() => {
    if (!ready || restricted) {
      setBuilt(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      build(controller.signal).then(
        (result) => {
          if (!controller.signal.aborted) setBuilt(result);
        },
        (error: unknown) => {
          if (!controller.signal.aborted) setBuilt({ error: errorMessage(error) });
        },
      );
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [doc, pageId, ready, restricted, build]);

  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const working = useRef(false);
  /** Runs one thing at a time, saying how it went. */
  const act = (what: string, action: () => Promise<string | null>): void => {
    if (working.current) return;
    working.current = true;
    setBusy(what);
    setResult(null);
    action()
      .then((text) => setResult(text === null ? null : { ok: true, text }))
      .catch((error: unknown) => setResult({ ok: false, text: errorMessage(error) }))
      .finally(() => {
        working.current = false;
        setBusy(null);
      });
  };
  const archive = async (): Promise<{ bytes: Uint8Array; settings: SiteSettings }> => {
    const { site, settings: made } = await build();
    return { bytes: writeZip(site.files.map((file) => ({ name: file.path, bytes: file.bytes }))), settings: made };
  };
  const download = (): void =>
    act('Making the website…', async () => {
      const { bytes } = await archive();
      const name = `${siteName(store.getState().doc.name)}.zip`;
      downloadBytes(name, 'application/zip', bytes);
      return `Saved ${name} (${formatBytes(bytes.length)}). Unpack it on any web host.`;
    });

  if (restricted) {
    return (
      <Dialog title="Publish as website" onClose={onClose}>
        <p className="m-0 text-[12px] text-dim">People who can only view this file may not copy or export it.</p>
      </Dialog>
    );
  }

  return (
    <Dialog
      title="Publish as website"
      width={960}
      onClose={onClose}
      footer={
        <>
          {(busy || result) && (
            <p role="status" className={`m-0 mr-auto self-center text-[12px] ${result && !result.ok ? 'text-danger' : 'text-dim'}`}>
              {busy ?? result?.text}
            </p>
          )}
          <button type="button" className="ev-button" onClick={onClose}>
            Close
          </button>
          <button type="button" className="ev-button ev-button-primary" disabled={!ready || busy !== null} onClick={download}>
            Download ZIP
          </button>
        </>
      }
    >
      <div className="flex gap-5 text-[12px]">
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <section aria-label="Website" className="flex flex-col gap-2">
            <p className="m-0 text-dim">Made from the frames on the page “{doc.nodes[pageId]?.name}”.</p>
            <Row label="Title">
              <LineField label="Website title" value={settings.title} maxLength={200} disabled={readOnly} onCommit={(title) => change('Change website title', (s) => ({ ...s, title }))} />
            </Row>
            <Row label="Description">
              <LineField
                label="Website description"
                value={settings.description}
                placeholder="Shown by search engines"
                maxLength={500}
                disabled={readOnly}
                onCommit={(description) => change('Change website description', (s) => ({ ...s, description }))}
              />
            </Row>
            <Row label="Language">
              <LineField
                label="Website language"
                value={settings.language}
                placeholder="en"
                maxLength={40}
                disabled={readOnly}
                onCommit={(language) => change('Change website language', (s) => (isLanguageTag(language) ? { ...s, language } : s))}
              />
            </Row>
          </section>

          <section aria-label="Pages" className="flex flex-col gap-2">
            <h3 className="m-0 text-[12px] font-semibold">Pages</h3>
            {settings.pages.map((page, index) => (
              <div key={page.frames[0] ?? page.path} role="group" aria-label={`Page ${page.title || page.path}`} className="flex flex-col gap-2 rounded-[8px] border border-line p-2.5">
                <Row label="Title">
                  <LineField label="Page title" value={page.title} maxLength={200} disabled={readOnly} onCommit={(title) => change('Change page title', (s) => changeSitePage(s, page.path, { title }))} />
                </Row>
                <Row label="Address">
                  {index === 0 ? (
                    <span className="flex-1 text-dim">Home page</span>
                  ) : (
                    <>
                      <LineField label="Page address" value={page.path} maxLength={60} disabled={readOnly} onCommit={(path) => change('Change page address', (s) => changeSitePage(s, page.path, { path }))} />
                      <button type="button" className="ev-button" disabled={readOnly} onClick={() => change('Change home page', (s) => makeHomePage(s, page.path))}>
                        Make home page
                      </button>
                    </>
                  )}
                </Row>
                {index > 0 && settings.collections && (
                  <Row label="Items">
                    <select
                      aria-label={`Collection for ${page.title || page.path}`}
                      className="ev-field min-w-0 flex-1"
                      disabled={readOnly}
                      value={page.collection ?? ''}
                      onChange={(event) => {
                        const value = event.currentTarget.value || null;
                        change('Change website pages', (s) => setTemplate(s, doc, page.path, value));
                      }}
                    >
                      <option value="">One page, as designed</option>
                      {settings.collections.map((collection) => (
                        <option key={collection.id} value={collection.id}>
                          A page for each item of {collection.name || 'the collection'}
                        </option>
                      ))}
                    </select>
                  </Row>
                )}
              </div>
            ))}
          </section>

          <section aria-label="Frames" className="flex flex-col gap-2">
            <h3 className="m-0 text-[12px] font-semibold">Frames</h3>
            <p className="m-0 text-[11px] text-faint">Put frames of different widths on one page to have it fit phones and computers.</p>
            {frames.length === 0 && <p className="m-0 text-dim">This page has no frames. Draw one to make a website from it.</p>}
            {frames.map((frame) => (
              <label key={frame.id} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">
                  {frame.name} <span className="text-faint">{Math.round(frame.width)} px</span>
                </span>
                <span className="w-44 flex-none">
                  <select
                    aria-label={`Page for ${frame.name}`}
                    className="ev-field"
                    disabled={readOnly}
                    value={settings.pages.find((page) => page.frames.includes(frame.id))?.path ?? '-'}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      // Neither can be an address: those have no capitals and do not begin with a hyphen.
                      change('Change website pages', (s) => placeFrame(s, frame, value === '-' ? null : value === 'NEW' ? 'NEW' : { path: value }));
                    }}
                  >
                    {settings.pages.map((page) => (
                      <option key={page.path} value={page.path}>
                        {page.title || page.path}
                      </option>
                    ))}
                    <option value="NEW">New page</option>
                    <option value="-">Not on the website</option>
                  </select>
                </span>
              </label>
            ))}
          </section>

          <WebsiteContent settings={settings} readOnly={readOnly} change={change} />

          <ServerSection ready={ready} readOnly={readOnly} busy={busy !== null} act={act} archive={archive} onShare={onClose} />
        </div>

        <div className="sticky top-0 flex flex-none flex-col gap-3 self-start" style={{ width: PREVIEW_WIDTH }}>
          <Preview built={built} ready={ready} widthsOf={(page) => (page ? framesOfSitePage(doc, pageId, page) : []).map((frame) => Math.round(frame.width))} />
          {built && 'site' in built && built.site.notes.length > 0 && (
            <section aria-label="Differences from the design" className="flex flex-col gap-1">
              <h3 className="m-0 text-[12px] font-semibold">Differences from the design</h3>
              <ul className="m-0 flex max-h-40 list-disc flex-col gap-1 overflow-auto pl-4 text-[11.5px] text-dim">
                {built.site.notes.map((note) => (
                  <li key={note.message}>
                    {note.message}
                    {note.layers.length > 0 && <span className="text-faint"> ({note.layers.slice(0, 5).join(', ') + (note.layers.length > 5 ? ` and ${note.layers.length - 5} more` : '')})</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </Dialog>
  );
}

/** A page of the website at one of its widths, in a frame that may run nothing and load nothing. */
function Preview({ built, ready, widthsOf }: { built: Built | null; ready: boolean; widthsOf: (page: SitePage | undefined) => number[] }) {
  const [chosen, setChosen] = useState('index.html');
  const [wanted, setWanted] = useState<number | null>(null);
  const site = built && 'site' in built ? built : null;
  const pages = site?.site.pages ?? [];
  const path = pages.some((page) => page.path === chosen) ? chosen : (pages[0]?.path ?? 'index.html');
  const html = useMemo(() => (site ? sitePreview(site.site.files, path) : ''), [site, path]);
  const widths = widthsOf(pages.find((page) => page.path === path)?.page);
  const width = wanted !== null && widths.includes(wanted) ? wanted : (widths[widths.length - 1] ?? 1280);
  const scale = Math.min(1, PREVIEW_WIDTH / width);
  return (
    <section aria-label="Preview" className="flex flex-col gap-2">
      <div className="flex gap-2">
        <span className="min-w-0 flex-1">
          <select aria-label="Page to preview" className="ev-field" value={path} disabled={pages.length < 2} onChange={(event) => setChosen(event.currentTarget.value)}>
            {site &&
              pages.map((page) => (
                <option key={page.path} value={page.path}>
                  {page.title}
                </option>
              ))}
          </select>
        </span>
        <span className="w-28 flex-none">
          <select aria-label="Width to preview" className="ev-field" value={width} disabled={widths.length < 2} onChange={(event) => setWanted(Number(event.currentTarget.value))}>
            {(widths.length > 0 ? widths : [width]).map((value) => (
              <option key={value} value={value}>
                {value} px
              </option>
            ))}
          </select>
        </span>
      </div>
      <div className="relative flex items-center justify-center overflow-hidden rounded-[8px] border border-line bg-field" style={{ height: PREVIEW_HEIGHT }}>
        {html ? (
          <iframe
            title="Website preview"
            sandbox=""
            srcDoc={html}
            className="absolute left-1/2 top-0 border-0 bg-white"
            style={{ width, height: PREVIEW_HEIGHT / scale, transform: `scale(${scale})`, transformOrigin: '0 0', marginLeft: (-width * scale) / 2 }}
          />
        ) : (
          <p className="m-0 px-6 text-center text-dim">{!ready ? 'Put a frame on a page to see the website.' : built && 'error' in built ? built.error : 'Making the preview…'}</p>
        )}
      </div>
    </section>
  );
}

interface ServerSectionProps {
  ready: boolean;
  readOnly: boolean;
  busy: boolean;
  act: (what: string, action: () => Promise<string | null>) => void;
  archive: () => Promise<{ bytes: Uint8Array; settings: SiteSettings }>;
  /** The Share dialog takes this one's place. */
  onShare: () => void;
}

/** Publishing on the collaboration server: a shared file has one website there. */
function ServerSection({ ready, readOnly, busy, act, archive, onShare }: ServerSectionProps) {
  const session = useCollab();
  const docId = useCollabState((s) => s.docId);
  const role = useCollabState((s) => s.role);
  const account = useAccount();
  const docName = useEditor((s) => s.doc.name);
  const sites = useMemo(() => sitesApi(session.api), [session]);
  const [status, setStatus] = useState<SiteStatus | { error: string } | null>(null);
  const [name, setName] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (docId === null) return;
    let current = true;
    sites.get(docId).then(
      (answer) => {
        if (!current) return;
        setStatus(answer);
        setName((typed) => typed || (answer.site?.name ?? ''));
      },
      (error: unknown) => {
        if (current) setStatus({ error: errorMessage(error) });
      },
    );
    return () => {
      current = false;
    };
  }, [docId, sites]);

  const site = status && 'site' in status ? status.site : null;
  const address = siteName(name || docName);
  const canPublish = !readOnly && account !== null && (role === 'owner' || role === 'editor');

  let body: ReactNode;
  if (docId === null) {
    body = (
      <div className="flex items-center gap-2">
        <p className="m-0 flex-1 text-dim">Share the file to publish its website on your Evora server, or download it for any web host.</p>
        <button type="button" className="ev-button" onClick={() => {
            onShare();
            session.openShare('Share the file to publish its website on your Evora server.');
          }}>
          Share…
        </button>
      </div>
    );
  } else if (status === null) body = <p className="m-0 text-dim">Asking the server…</p>;
  else if ('error' in status) body = <p className="m-0 text-danger">{status.error}</p>;
  else if (!status.enabled) body = <p className="m-0 text-dim">This server does not publish websites. Download the website for any web host.</p>;
  else {
    body = (
      <>
        {site && (
          <div className="flex items-center gap-2">
            <p className="m-0 min-w-0 flex-1">
              <a className="block truncate text-accent" href={siteUrl(site.name)} target="_blank" rel="noopener noreferrer">
                {siteUrl(site.name)}
              </a>
              {status.domain?.verified && (
                <a className="block truncate text-accent" href={`https://${status.domain.domain}/`} target="_blank" rel="noopener noreferrer">
                  {status.domain.domain}
                </a>
              )}
              <span className="text-[11px] text-faint">
                Published {new Date(site.publishedAt).toLocaleString(dateLocale())}
                {site.publishedBy ? ` by ${site.publishedBy.name}` : ''}
              </span>
            </p>
            <button type="button" className="ev-button" onClick={() => void copyText(siteUrl(site.name)).then(setCopied)}>
              {copied ? 'Copied' : 'Copy address'}
            </button>
          </div>
        )}
        {canPublish ? (
          <>
            <Row label="Address">
              <span className="flex-none text-dim">/site/</span>
              <input
                aria-label="Website address"
                className="ev-field min-w-0 flex-1"
                value={name}
                placeholder={siteName(docName)}
                maxLength={48}
                disabled={busy}
                onChange={(event) => setName(event.currentTarget.value)}
                onBlur={() => setName((typed) => (typed.trim() ? siteName(typed) : typed))}
              />
            </Row>
            <p className="m-0 text-[11px] text-faint">Anyone who has the address can see the website, without an account. Later changes show once you publish again.</p>
            <div className="flex justify-end gap-2">
              {site && (
                <button
                  type="button"
                  className="ev-button"
                  disabled={busy}
                  onClick={() =>
                    act('Taking the website down…', async () => {
                      await sites.takeDown(docId);
                      setStatus({ ...status, enabled: true, site: null });
                      return 'The website is no longer published.';
                    })
                  }
                >
                  Unpublish
                </button>
              )}
              <button
                type="button"
                className="ev-button ev-button-primary"
                disabled={busy || !ready}
                onClick={() =>
                  act('Publishing…', async () => {
                    const { bytes, settings } = await archive();
                    const published = await sites.publish(docId, address, settings.title || docName, bytes);
                    setStatus({ ...status, enabled: true, site: published });
                    setName(published.name);
                    setCopied(false);
                    return 'The website is published.';
                  })
                }
              >
                {site ? 'Publish changes' : 'Publish'}
              </button>
            </div>
            {status.domains && (site || status.domain) && <WebsiteDomain docId={docId} domain={status.domain ?? null} busy={busy} act={act} onChange={(domain) => setStatus({ ...status, domain })} />}
          </>
        ) : (
          <p className="m-0 text-dim">{role === 'viewer' ? 'Only people who can edit the file can publish its website.' : 'Sign in to publish the website.'}</p>
        )}
      </>
    );
  }
  return (
    <section aria-label="Your Evora server" className="flex flex-col gap-2">
      <h3 className="m-0 text-[12px] font-semibold">Publish on your Evora server</h3>
      {body}
    </section>
  );
}
