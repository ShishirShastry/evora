import { useCallback, useEffect, useState } from 'react';
import { api } from '../../collab/api';
import type { DocInfo } from '../../collab/protocol';
import { filesApi, filterFiles, forgetLocalFile, noteLocalOpened, setLocalFavorite, sortFiles } from '../../collab/files';
import { AccountMenu } from '../collab/AccountMenu';
import { HomeRail, homeViewHash, NewWorkspaceDialog, SharedPage, useWorkspaces, WorkspacePage, type HomeView } from '../collab/HomeCollab';
import { PublishDialog, type PublishSource } from '../community/PublishDialog';
import { QuickPage, TrashPage } from '../files/FilePages';
import { FileTable, FileToolbar, Glyph, useFilesStore, useListPrefs, useLocalFileMarks } from '../files/parts';
import { useAccount } from '../collab/hooks';
import { NotificationsBell } from '../collab/NotificationsBell';
import { VerifyEmailNotice } from '../collab/Email';
import { FigError, FileFormatError, PdfImportError, SketchError } from '../../core';
import { pickFile } from '../../persistence/diskIO';
import { IMPORT_ACCEPT, IMPORT_TITLES, importDesignFile } from '../../persistence/importDesign';
import { importFigBytes, looksLikeFig } from '../../persistence/fig';
import { importPdfBytes, looksLikePdf } from '../../persistence/pdf';
import { designFormatOf, importDesignBytes } from '../../persistence/formats';
import { snapshotPage } from '../../persistence/formats/html';
import { DESIGN_IMPORT_ACCEPT, FormatImportError } from '../../core/formats';
import { getBrowserMeasurer } from '../../engine/text/measure';
import { createFile, deleteFile, duplicateFile, listFiles, renameFile } from '../../persistence/files';
import { clearSession } from '../../persistence/session';
import type { DocumentStorage, FileSummary } from '../../persistence/storage';
import { Dialog } from '../components/Dialog';
import { askPdfPassword } from '../components/PdfPasswordPrompt';
import { TextEdit } from '../components/Fields';
import { Icon, Logo, Wordmark } from '../components/Icon';
import { PopupMenu, type MenuItem } from '../components/Menu';
import { ThumbnailImage } from './Thumbnail';

interface HomeScreenProps {
  storage: DocumentStorage;
  onOpen: (id: string) => void;
  /** What is shown: the files on this device (the default), a workspace's shared files, or the files shared with you. */
  view?: HomeView;
  /** Goes to a place in the application, by its address (`#/doc/<id>`, `#/workspace/<id>`…). */
  onNavigate?: (hash: string) => void;
}

/** The hues a file's thumbnail is lit with; one is chosen from the file's id, so it stays put when the file is renamed. */
const THUMBNAIL_HUES = [211, 258, 326, 18, 160, 190, 42];

function thumbnailHue(id: string): number {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) | 0;
  return THUMBNAIL_HUES[Math.abs(hash) % THUMBNAIL_HUES.length] ?? 211;
}

/** The top of a file's card, for the eye only: the file's initial on a lit key, sitting in a well dotted like a canvas. */
function FileThumbnail({ file }: { file: FileSummary }) {
  const hue = thumbnailHue(file.id);
  const initial = Array.from(file.name.trim())[0]?.toUpperCase() ?? '';
  return (
    <div
      aria-hidden="true"
      className="relative m-1.5 mb-0 flex aspect-[16/10] items-center justify-center overflow-hidden rounded-[9px] bg-field shadow-[var(--ev-sunk)]"
      style={{
        backgroundImage: `radial-gradient(90% 80% at 50% 115%, hsl(${hue} 90% 58% / 0.26), transparent 70%), radial-gradient(rgba(127, 127, 140, 0.16) 1px, transparent 1.3px)`,
        backgroundSize: '100% 100%, 14px 14px',
        backgroundPosition: 'center, center',
      }}
    >
      <span
        className="flex h-12 w-12 items-center justify-center rounded-[14px] text-[20px] font-semibold text-accent-ink transition-transform duration-200 ease-[var(--ev-ease)] group-hover:-translate-y-0.5 group-hover:scale-105"
        style={{
          background: `linear-gradient(160deg, hsl(${hue} 92% 66%) 0%, hsl(${hue} 80% 47%) 100%)`,
          boxShadow: `inset 0 1px 0 rgba(255, 255, 255, 0.35), 0 0 0 1px hsl(${hue} 70% 28% / 0.45), 0 10px 24px -10px hsl(${hue} 90% 50% / 0.85)`,
        }}
      >
        {initial}
      </span>
      <ThumbnailImage id={file.id} />
    </div>
  );
}

function formatWhen(iso: string, now: number): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '';
  const minutes = Math.round((now - then) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(then).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * The file browser: every design file stored on this device, with create, open, rename, duplicate, import and delete.
 * Signed in, a rail beside it also leads to each workspace's shared files and to the files shared with you.
 */
export function HomeScreen({ storage, onOpen, view = { kind: 'local' }, onNavigate = (hash) => void (window.location.hash = hash) }: HomeScreenProps) {
  const account = useAccount();
  const { workspaces, error: workspacesError, reload: reloadWorkspaces } = useWorkspaces(api, account !== null);
  const [newWorkspace, setNewWorkspace] = useState(false);
  // Signed out, only the files on this device are shown, whatever the address says.
  const shown: HomeView = account ? view : { kind: 'local' };
  const workspace = shown.kind === 'workspace' ? workspaces?.find((candidate) => candidate.id === shown.id) : undefined;
  // A workspace one was added to after the list was read (followed from a notification, say) is not in it yet: the list is read again, once for each.
  const trashOf = shown.kind === 'trash' ? workspaces?.find((candidate) => candidate.id === shown.id) : undefined;
  const missing = (shown.kind === 'workspace' || shown.kind === 'trash') && workspaces !== null && !workspace && !trashOf ? shown.id : null;
  const [rechecked, setRechecked] = useState<{ id: string; list: unknown } | null>(null);
  useEffect(() => {
    if (missing === null || rechecked?.id === missing) return;
    setRechecked({ id: missing, list: workspaces });
    reloadWorkspaces();
  }, [missing, rechecked, workspaces, reloadWorkspaces]);
  /** Whether the list read again since the workspace was found missing has arrived. */
  const recheckDone = rechecked !== null && rechecked.id === missing && rechecked.list !== workspaces;
  const [files, setFiles] = useState<FileSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<FileSummary | null>(null);
  const [figReport, setFigReport] = useState<{ id: string; name: string; lines: string[]; title: string } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [publishing, setPublishing] = useState<PublishSource | null>(null);
  const [renamingDialog, setRenamingDialog] = useState<FileSummary | null>(null);
  const [search, setSearch] = useState('');
  /** Signed out, the files on this device: all of them, the ones opened lately, or the favourites. */
  const [localTab, setLocalTab] = useState<'all' | 'recents' | 'favorites'>('all');
  const [prefs, setPrefs] = useListPrefs();
  const marks = useLocalFileMarks();
  const bump = useFilesStore((state) => state.bump);

  /** Opens a file on this device, noting it among the recents. */
  const openLocal = (id: string): void => {
    noteLocalOpened(id);
    onOpen(id);
  };
  /** Opens a shared file, noting it among the person's recents on the server. */
  const openDoc = (doc: DocInfo): void => {
    if (account) void filesApi.noteOpened(doc.id).catch(() => undefined);
    onNavigate(`#/doc/${doc.id}`);
  };

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setFiles(await listFiles(storage));
    } catch (cause) {
      setFiles([]);
      setError(`Your files could not be read from this device. ${cause instanceof Error ? cause.message : ''}`);
    }
  }, [storage]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** Runs a file operation, reporting a failure instead of losing it. */
  const attempt = async (action: () => Promise<void>): Promise<void> => {
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(
        cause instanceof FileFormatError || cause instanceof FigError || cause instanceof PdfImportError || cause instanceof SketchError
        cause instanceof FileFormatError || cause instanceof FigError || cause instanceof PdfImportError || cause instanceof FormatImportError
          ? cause.message
          : `That did not work. ${cause instanceof Error ? cause.message : ''}`,
      );
    }
  };

  const create = (): Promise<void> =>
    attempt(async () => {
      const file = await createFile(storage);
      openLocal(file.id);
    });

  // An Evora, Sketch or Figma file or a PDF, told apart by its name and its first bytes.
  const importOne = async (file: File): Promise<void> => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { id, notConverted, kind } = await importDesignFile(storage, { name: file.name, type: file.type, bytes }, getBrowserMeasurer() ?? undefined, { askPassword: askPdfPassword(file.name) });
    await refresh();
    // What the file had that could not be brought over is said before it is opened.
    if (notConverted.length > 0) setFigReport({ id, name: file.name, lines: notConverted, title: IMPORT_TITLES[kind] });
    else openLocal(id);
  };
  const importFile = (): Promise<void> =>
    attempt(async () => {
      const file = await pickFile(IMPORT_ACCEPT);
      if (file) await importOne(file);
    });
  // A design file dropped on the file browser is imported as Import file… does.
  const dropFiles = (files: readonly File[]): Promise<void> =>
    attempt(async () => {
      for (const file of files) await importOne(file);
      const file = await pickFile([FILE_EXTENSION, ...LEGACY_FILE_EXTENSIONS, '.fig', '.pdf', 'application/pdf', 'application/json', ...DESIGN_IMPORT_ACCEPT].join(','));
      if (!file) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      // Photoshop, Lottie, After Effects, web pages (Framer), Pencil: a new file (src/persistence/formats).
      if (designFormatOf(file.name, bytes)) {
        const { id, notConverted } = await importDesignBytes(storage, bytes, file.name, { measurer: getBrowserMeasurer() ?? undefined, snapshot: (page) => snapshotPage(page) });
        await refresh();
        if (notConverted.length > 0) setFigReport({ id, name: file.name, lines: notConverted });
        else openLocal(id);
        return;
      }
      // A PDF: one frame a page, with its paths, text and pictures as layers.
      if (looksLikePdf(file.name, file.type, bytes)) {
        const { id, notConverted } = await importPdfBytes(storage, bytes, file.name, getBrowserMeasurer() ?? undefined);
        await refresh();
        if (notConverted.length > 0) setFigReport({ id, name: file.name, lines: notConverted });
        else openLocal(id);
        return;
      }
      if (looksLikeFig(file.name, bytes)) {
        const { id, notConverted } = await importFigBytes(storage, bytes, file.name, getBrowserMeasurer() ?? undefined);
        await refresh();
        // What the file had that could not be brought over is said before it is opened.
        if (notConverted.length > 0) setFigReport({ id, name: file.name, lines: notConverted });
        else openLocal(id);
        return;
      }
      const { id } = await importFileText(storage, new TextDecoder().decode(bytes));
      openLocal(id);
    });

  const menuItems = (file: FileSummary): MenuItem[] => {
    const favorite = marks.favorites.includes(file.id);
    return [
      { label: 'Open', onSelect: () => openLocal(file.id) },
      { label: 'Rename', onSelect: () => setRenaming(file.id) },
      {
        label: 'Duplicate',
        onSelect: () =>
          void attempt(async () => {
            await duplicateFile(storage, file.id);
            await refresh();
          }),
      },
      { label: favorite ? 'Remove from favorites' : 'Add to favorites', onSelect: () => setLocalFavorite(file.id, !favorite) },
      { label: 'Publish to Community…', onSelect: () => setPublishing({ kind: 'local', fileId: file.id, name: file.name }) },
      { type: 'separator' },
      { label: 'Delete…', danger: true, onSelect: () => setDeleting(file) },
    ];
  };
  const openMenu = (file: FileSummary, x: number, y: number): void => setMenu({ x, y, items: menuItems(file) });
  const shownFiles = files === null ? null : sortFiles(filterFiles(files, prefs.filter), prefs.sort);

  const now = Date.now();

  return (
    // Figma's file browser on Framer's ground: a floating bar like the editor's panels, and the files as cards beneath it.
    <main
      className="flex h-full flex-col gap-1.5 overflow-hidden bg-bg p-1.5"
      onDragOver={(event) => {
        if ([...event.dataTransfer.items].some((item) => item.kind === 'file')) event.preventDefault();
      }}
      onDrop={(event) => {
        const files = [...event.dataTransfer.files];
        if (files.length === 0) return;
        event.preventDefault();
        void dropFiles(files);
      }}
    >
      <header className="ev-panel flex h-12 flex-none items-center gap-2 pl-3.5 pr-2">
        <h1 className="m-0 flex items-center text-[15px] leading-none">
          <Wordmark size={24} />
        </h1>
        <div className="flex-1" />
        <label className="ev-input-shell hidden h-8 w-[220px] items-center gap-2 px-2.5 text-dim max-md:!hidden md:flex">
          <Glyph name="search" size={14} />
          <input
            type="search"
            className="min-w-0 flex-1 border-0 bg-transparent p-0 text-[12.5px] text-ink outline-none placeholder:text-faint"
            aria-label="Search files"
            placeholder="Search files"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setSearch('');
            }}
          />
        </label>
        {!account && (
          <button type="button" className="ev-button" onClick={() => onNavigate('#/community')}>
            <Glyph name="globe" size={14} />
            Community
          </button>
        )}
        <button type="button" className="ev-button" onClick={() => void importFile()}>
          Import file…
        </button>
        <button type="button" className="ev-button ev-button-primary max-sm:!px-2" onClick={() => void create()}>
          <Icon name="plus" size={14} />
          {/* Only the plus on a phone; the words stay its name. */}
          <span className="max-sm:sr-only">New design file</span>
        </button>
        {account && <NotificationsBell onOpen={onNavigate} />}
        <AccountMenu />
      </header>

      {/* On a phone the rail is above the files rather than beside them. */}
      <div className="flex min-h-0 flex-1 gap-1.5 max-md:flex-col">
      {account && (
        <HomeRail
          view={shown}
          onView={(next) => {
            setSearch('');
            onNavigate(homeViewHash(next));
          }}
          workspaces={workspaces}
          error={workspacesError}
          onNewWorkspace={() => setNewWorkspace(true)}
          onCommunity={() => onNavigate('#/community')}
        />
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[1120px] px-4 pb-12 pt-7 sm:px-8">
          {account && <VerifyEmailNotice />}
          {search.trim() &&<QuickPage key={`search:${search.trim()}`} kind="search" query={search.trim()} storage={storage} files={filesApi} signedIn={account !== null} onOpenLocal={openLocal} onOpenDoc={openDoc} />}
          {!search.trim() && (
          <>
          {(shown.kind === 'recents' || shown.kind === 'favorites') && (
            <QuickPage key={shown.kind} kind={shown.kind} storage={storage} files={filesApi} signedIn={account !== null} onOpenLocal={openLocal} onOpenDoc={openDoc} />
          )}
          {shown.kind === 'trash' &&
            (trashOf ? (
              <TrashPage key={trashOf.id} files={filesApi} workspace={trashOf} onChanged={bump} />
            ) : (
              <p className="m-0 text-dim">{workspaces === null || !recheckDone ? 'Loading…' : 'This workspace is not one of yours, or it no longer exists.'}</p>
            ))}
          {shown.kind === 'workspace' &&
            (workspace ? (
              <WorkspacePage
                key={workspace.id}
                api={api}
                workspace={workspace}
                projectId={shown.projectId}
                onNavigate={onNavigate}
                meId={account?.user.id ?? null}
                onOpenDoc={openDoc}
                onChanged={reloadWorkspaces}
                onGone={() => {
                  reloadWorkspaces();
                  onNavigate('#/');
                }}
              />
            ) : (
              <p className="m-0 text-dim">{workspaces === null || !recheckDone ? 'Loading…' : 'This workspace is not one of yours, or it no longer exists.'}</p>
            ))}
          {shown.kind === 'shared' && <SharedPage api={api} onOpenDoc={openDoc} onNavigate={onNavigate} />}
          {shown.kind === 'local' && !account && (
            <div role="tablist" aria-label="Files on this device" className="ev-segmented mb-5 inline-flex">
              {(
                [
                  ['all', 'All files'],
                  ['recents', 'Recents'],
                  ['favorites', 'Favorites'],
                ] as const
              ).map(([tab, label]) => (
                <button key={tab} type="button" role="tab" aria-selected={localTab === tab} className="ev-segment !flex-none !px-3 text-[12px]" onClick={() => setLocalTab(tab)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {shown.kind === 'local' && !account && localTab !== 'all' && (
            <QuickPage key={localTab} kind={localTab} storage={storage} files={filesApi} signedIn={false} onOpenLocal={openLocal} onOpenDoc={openDoc} />
          )}
          {shown.kind === 'local' && (account || localTab === 'all') && (
          <>
          <h2 className="m-0 mb-5 text-[18px] font-semibold tracking-[-0.015em] text-ink">Files on this device</h2>
          {error && (
            <p role="alert" className="m-0 mb-4 rounded-[8px] bg-danger/10 px-3 py-2.5 leading-relaxed text-danger ring-1 ring-danger/30 ring-inset">
              {error}
            </p>
          )}
          {files === null && (
            <p className="m-0 flex items-center gap-2 text-dim">
              <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
              Loading…
            </p>
          )}
          {files !== null && files.length === 0 && !error && (
            <div className="mx-auto mt-6 flex max-w-[440px] flex-col items-center rounded-[14px] bg-panel px-8 pb-9 pt-10 text-center shadow-[var(--ev-shadow-panel)]">
              <span aria-hidden="true" className="mb-5 flex h-[72px] w-[72px] items-center justify-center rounded-[20px] bg-field shadow-[var(--ev-sunk)]">
                <Logo size={40} />
              </span>
              <p className="m-0 mb-1.5 text-[15px] font-semibold tracking-[-0.01em] text-ink">No design files yet</p>
              <p className="m-0 mb-6 max-w-[320px] leading-relaxed text-dim">
                Files are stored on this device and saved automatically while you work. No account is needed.
              </p>
              <button type="button" className="ev-button ev-button-primary" onClick={() => void create()}>
                <Icon name="plus" size={14} />
                Create your first file
              </button>
            </div>
          )}
          {files !== null && files.length > 0 && <FileToolbar prefs={prefs} onChange={setPrefs} />}
          {shownFiles !== null && files !== null && files.length > 0 && shownFiles.length === 0 && <p className="m-0 text-dim">No files match “{prefs.filter}”.</p>}
          {shownFiles !== null && shownFiles.length > 0 && prefs.view === 'list' && (
            <FileTable
              label="Files"
              rows={shownFiles.map((file) => ({
                id: file.id,
                name: file.name,
                location: 'This device',
                updatedAt: file.updatedAt,
                createdAt: file.createdAt,
                favorite: marks.favorites.includes(file.id),
                shared: false,
                onOpen: () => openLocal(file.id),
                menu: () => menuItems(file).map((item) => (item.type !== 'separator' && item.type !== 'submenu' && item.label === 'Rename' ? { ...item, onSelect: () => setRenamingDialog(file) } : item)),
              }))}
            />
          )}
          {shownFiles !== null && shownFiles.length > 0 && prefs.view === 'grid' && (
            <ul aria-label="Files" className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(212px,1fr))] gap-4 p-0">
              {shownFiles.map((file) => (
                <li
                  key={file.id}
                  className="group relative flex flex-col rounded-[12px] bg-panel shadow-[var(--ev-shadow-panel)] transition-[translate,box-shadow] duration-150 ease-[var(--ev-ease)] hover:-translate-y-0.5 hover:shadow-[var(--ev-shadow-pop)]"
                  onContextMenu={(event) => {
                    event.preventDefault();
                    openMenu(file, event.clientX, event.clientY);
                  }}
                >
                  <FileThumbnail file={file} />
                  <div className="flex min-h-[50px] items-center gap-1 py-1.5 pl-3 pr-1.5">
                    {renaming === file.id ? (
                      <div className="min-w-0 flex-1">
                        <TextEdit
                          className="!h-7"
                          label="File name"
                          value={file.name}
                          onCancel={() => setRenaming(null)}
                          onCommit={(name) => {
                            setRenaming(null);
                            void attempt(async () => {
                              await renameFile(storage, file.id, name);
                              await refresh();
                            });
                          }}
                        />
                      </div>
                    ) : (
                      // The whole card opens the file: the button's ::after stretches over it, and carries its focus ring.
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 cursor-pointer flex-col items-start justify-center gap-0.5 border-0 bg-transparent p-0 text-left after:absolute after:inset-0 after:rounded-[12px] after:transition-shadow after:duration-150 focus-visible:!outline-none focus-visible:after:shadow-[0_0_0_2px_var(--ev-ring)]"
                        aria-label={`Open ${file.name}`}
                        onClick={() => openLocal(file.id)}
                      >
                        <span className="flex max-w-full items-center gap-1 truncate text-[12.5px] font-medium text-ink">
                          {file.name}
                          {marks.favorites.includes(file.id) && (
                            <span className="flex-none text-[#ffc21a]" title="Favorite">
                              <Glyph name="starFilled" size={11} />
                              <span className="sr-only">(favorite)</span>
                            </span>
                          )}
                        </span>
                        <span className="max-w-full truncate text-[11px] text-dim">
                          Edited {formatWhen(file.updatedAt, now)} · {file.layerCount} {file.layerCount === 1 ? 'layer' : 'layers'}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="ev-icon-button relative z-10"
                      aria-label={`More actions for ${file.name}`}
                      title="More actions"
                      onClick={(event) => {
                        const rect = event.currentTarget.getBoundingClientRect();
                        openMenu(file, rect.right - 200, rect.bottom + 4);
                      }}
                    >
                      <Icon name="more" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          </>
          )}
          </>
          )}
        </div>
      </div>
      </div>

      {newWorkspace && (
        <NewWorkspaceDialog
          api={api}
          onClose={() => setNewWorkspace(false)}
          onCreated={(created) => {
            reloadWorkspaces();
            onNavigate(homeViewHash({ kind: 'workspace', id: created.id }));
          }}
        />
      )}
      {menu && <PopupMenu x={menu.x} y={menu.y} items={menu.items} label="File menu" onClose={() => setMenu(null)} />}
      {publishing && <PublishDialog source={publishing} storage={storage} onClose={() => setPublishing(null)} onNavigate={onNavigate} />}
      {renamingDialog && (
        <Dialog title="Rename file" onClose={() => setRenamingDialog(null)} width={380}>
          <TextEdit
            label="File name"
            value={renamingDialog.name}
            onCancel={() => setRenamingDialog(null)}
            onCommit={(name) => {
              const target = renamingDialog;
              setRenamingDialog(null);
              void attempt(async () => {
                await renameFile(storage, target.id, name);
                await refresh();
              });
            }}
          />
        </Dialog>
      )}
      {figReport && (
        <Dialog
          title={figReport.title}
          onClose={() => setFigReport(null)}
          width={520}
          footer={
            <button
              type="button"
              data-autofocus
              className="ev-button ev-button-primary"
              onClick={() => {
                const { id } = figReport;
                setFigReport(null);
                openLocal(id);
              }}
            >
              Open the file
            </button>
          }
        >
          <p className="m-0 mb-3 leading-relaxed text-dim">
            <strong className="font-semibold text-ink">{figReport.name}</strong> is now a file on this device. These parts of it could not be brought over, so they are missing or simplified:
          </p>
          <ul
            aria-label="Not converted"
            className="m-0 flex list-disc flex-col gap-1 rounded-[8px] bg-field py-2.5 pl-7 pr-3 leading-relaxed text-dim shadow-[var(--ev-sunk)] marker:text-faint"
          >
            {figReport.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Dialog>
      )}
      {deleting && (
        <Dialog
          title="Delete file"
          onClose={() => setDeleting(null)}
          footer={
            <>
              <button type="button" className="ev-button" onClick={() => setDeleting(null)}>
                Cancel
              </button>
              <button
                type="button"
                data-autofocus
                className="ev-button ev-button-danger"
                onClick={() => {
                  const target = deleting;
                  setDeleting(null);
                  void attempt(async () => {
                    await deleteFile(storage, target.id);
                    clearSession(target.id);
                    forgetLocalFile(target.id);
                    await refresh();
                  });
                }}
              >
                Delete file
              </button>
            </>
          }
        >
          <p className="m-0 leading-relaxed text-dim">
            Delete <strong className="font-semibold text-ink">{deleting.name}</strong> from this device? This cannot be undone. To keep a copy, open the file and
            use “Save a copy to disk” first.
          </p>
        </Dialog>
      )}
    </main>
  );
}
