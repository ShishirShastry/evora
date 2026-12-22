import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { api } from '../../collab/api';
import type { DocInfo } from '../../collab/protocol';
import { filesApi, filterFiles, forgetLocalFile, noteLocalOpened, setLocalFavorite, sortFiles } from '../../collab/files';
import { AccountMenu } from '../collab/AccountMenu';
import { AccountDialog } from '../collab/AccountDialog';
import { DRAGGED_FILES, HomeRail, homeViewHash, NewWorkspaceDialog, SharedPage, useWorkspaces, WorkspacePage, type HomeView } from '../collab/HomeCollab';
import { PublishDialog, type PublishSource } from '../community/PublishDialog';
import { serverStatus, type ServerStatus } from '../../collab/serverStatus';
import { NameDialog, QuickPage, TrashPage } from '../files/FilePages';
import { NewFileMenu } from '../files/NewFileMenu';
import { Confirm, devicePlace, ErrorNote, FileTable, FileToolbar, Glyph, SelectBox, useDeviceFolders, useFilesStore, useListPrefs, useLocalFileMarks, type FileSelection } from '../files/parts';
import { useAccount, useGuest } from '../collab/hooks';
import { NotificationsBell } from '../collab/NotificationsBell';
import { VerifyEmailNotice } from '../collab/Email';
import { FigError, FILE_KINDS, FileFormatError, PdfImportError, SketchError, type FileKind } from '../../core';
import { pickFile } from '../../persistence/diskIO';
import { IMPORT_ACCEPT, IMPORT_TITLES, importDesignFile } from '../../persistence/importDesign';
import { FormatImportError } from '../../core/formats';
import { getBrowserMeasurer } from '../../engine/text/measure';
import { createFile, deleteFile, duplicateFile, listFiles, renameFile } from '../../persistence/files';
import { desktopBridge } from '../../persistence/desktop';
import { createFolder, deleteFolder, forgetPlaces, moveToFolder, moveToTrash, readDeviceFolders, renameFolder, restoreFromTrash, trashDue, type DeviceFolder } from '../../persistence/deviceFolders';
import { deviceThumbnails } from '../../persistence/thumbnails';
import { deletedOutside, editorsSettled, renamedOutside } from '../tabs/editorCache';
import { openInNewTab, tabKey } from '../../state/tabs';
import { clearSession } from '../../persistence/session';
import type { DocumentStorage, FileSummary } from '../../persistence/storage';
import { Dialog } from '../components/Dialog';
import { askPdfPassword } from '../components/PdfPasswordPrompt';
import { TextEdit } from '../components/Fields';
import { Icon, Logo, Wordmark } from '../components/Icon';
import { PopupMenu, type MenuItem } from '../components/Menu';
import { DeviceTrash } from './DeviceTrash';
import { MoveFilesDialog } from './MoveFilesDialog';
import { TeamDialog } from './TeamStart';
import { copyThumbnail, ThumbnailImage } from './Thumbnail';
import { BackButton } from '../components/BackButton';
import { dateLocale, translateMessage } from '../../i18n/translate';
import { LanguageButton } from '../LanguageDialog';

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

/** Deletes a file of this device for good, with what else is kept about it. */
async function deleteForGood(storage: DocumentStorage, id: string): Promise<void> {
  await deleteFile(storage, id);
  deletedOutside(tabKey('file', id));
  clearSession(id);
  forgetLocalFile(id);
  forgetPlaces([id]);
  await deviceThumbnails()
    .remove(id)
    .catch(() => undefined);
}

/** The menu item that the list view opens a dialog for, rather than editing the name in place. */
const RENAME = 'Rename';

function formatWhen(iso: string, now: number): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '';
  const minutes = Math.round((now - then) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(then).toLocaleDateString(dateLocale(), { year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * The file browser: every design file stored on this device, with create, open, rename, duplicate, import, folders
 * and a trash. A rail beside it leads to the recent and favourite files and the Community and, signed in, to each
 * workspace's shared files and to the files shared with you.
 */
export function HomeScreen({ storage, onOpen, view = { kind: 'local' }, onNavigate = (hash) => void (window.location.hash = hash) }: HomeScreenProps) {
  const account = useAccount();
  const guest = useGuest();
  const { workspaces, error: workspacesError, gone, reload: reloadWorkspaces } = useWorkspaces(api, account !== null);
  const [newWorkspace, setNewWorkspace] = useState(false);
  // Signed out, only what is on this device is shown, whatever the address says.
  const shown: HomeView = account || view.kind === 'local' || view.kind === 'device-trash' || view.kind === 'recents' || view.kind === 'favorites' ? view : { kind: 'local' };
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
  /** The name of the design file that is being read. */
  const [importing, setImporting] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [trashed, setTrashed] = useState<FileSummary[] | null>(null);
  /** What was just done, said at the foot of the window, with a way back when there is one. */
  const [notice, setNotice] = useState<{ text: string; undo?: () => void } | null>(null);
  const [moving, setMoving] = useState<string[] | null>(null);
  const [folderDialog, setFolderDialog] = useState<{ kind: 'new' } | { kind: 'rename' | 'delete'; folder: DeviceFolder } | null>(null);
  /** The dialog for working with others: to sign in, or, with no server to sign in to, what is needed. */
  const [team, setTeam] = useState<ServerStatus | null>(null);
  const [dropping, setDropping] = useState(false);
  const dropTimer = useRef<number | undefined>(undefined);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const lastSelected = useRef<string | null>(null);
  const [figReport, setFigReport] = useState<{ id: string; name: string; lines: string[]; title: string } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [publishing, setPublishing] = useState<PublishSource | null>(null);
  const [renamingDialog, setRenamingDialog] = useState<FileSummary | null>(null);
  const [search, setSearch] = useState('');
  const [prefs, setPrefs] = useListPrefs();
  const marks = useLocalFileMarks();
  const device = useDeviceFolders();
  const folder = shown.kind === 'local' && shown.folderId ? device.folders.find((candidate) => candidate.id === shown.folderId) : undefined;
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
      const inTrash = await listFiles(storage, { trashed: true });
      const { expired, inUse } = trashDue(inTrash, readDeviceFolders().trash);
      if (inUse.length > 0) restoreFromTrash(inUse);
      for (const id of expired) await deleteForGood(storage, id);
      const gone = [...expired, ...inUse];
      setTrashed(inTrash.filter((file) => !gone.includes(file.id)));
      setFiles(await listFiles(storage));
    } catch (cause) {
      setFiles([]);
      setError(`Your files could not be read from this device. ${cause instanceof Error ? cause.message : ''}`);
    }
  }, [storage]);

  // Read again when a file goes to the trash or comes back, here or in another window.
  useEffect(() => {
    void refresh();
  }, [refresh, device.trash]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), 8000);
    return () => clearTimeout(timer);
  }, [notice]);

  // What is chosen belongs to the list it was chosen in.
  const place = homeViewHash(shown);
  useEffect(() => {
    setSelected(new Set());
    lastSelected.current = null;
  }, [place, search]);

  /** Runs a file operation, reporting a failure instead of losing it. */
  const attempt = async (action: () => Promise<void>): Promise<void> => {
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(
        cause instanceof FileFormatError || cause instanceof FigError || cause instanceof PdfImportError || cause instanceof SketchError || cause instanceof FormatImportError
          ? cause.message
          : `That did not work. ${cause instanceof Error ? cause.message : ''}`,
      );
    }
  };

  const create = (kind: FileKind = 'DESIGN'): Promise<void> =>
    attempt(async () => {
      const file = await createFile(storage, undefined, kind);
      if (folder) moveToFolder([file.id], folder.id);
      openLocal(file.id);
    });

  // An Evora, Sketch or Figma file or a PDF, told apart by its name and its first bytes.
  const readIn = async (file: File): Promise<{ id: string; notConverted: string[]; title: string }> => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    setImporting(file.name);
    const { id, notConverted, kind } = await importDesignFile(storage, { name: file.name, type: file.type, bytes }, getBrowserMeasurer() ?? undefined, { askPassword: askPdfPassword(file.name) }).finally(() => setImporting(null));
    if (folder) moveToFolder([id], folder.id);
    return { id, notConverted, title: IMPORT_TITLES[kind] };
  };
  const importOne = async (file: File): Promise<void> => {
    const { id, notConverted, title } = await readIn(file);
    await refresh();
    // What the file had that could not be brought over is said before it is opened.
    if (notConverted.length > 0) setFigReport({ id, name: file.name, lines: notConverted, title });
    else openLocal(id);
  };
  const importFile = (): Promise<void> =>
    attempt(async () => {
      const file = await pickFile(IMPORT_ACCEPT);
      if (file) await importOne(file);
    });
  // A design file dropped on the file browser is imported as Import file… does. Several are all brought in and listed, not opened.
  const dropFiles = (dropped: readonly File[]): Promise<void> =>
    attempt(async () => {
      if (dropped.length === 1 && dropped[0]) return importOne(dropped[0]);
      const failed: string[] = [];
      for (const file of dropped) {
        await readIn(file).catch((cause: unknown) => {
          failed.push(`${file.name}: ${cause instanceof Error ? cause.message : ''}`);
        });
      }
      await refresh();
      setNotice({ text: `${dropped.length - failed.length} of ${dropped.length} files imported` });
      if (failed.length > 0) setError(`Some files could not be imported. ${failed.join(' ')}`);
    });

  // ---------------------------------------------------------------- the trash and folders

  const trashFiles = (ids: readonly string[]): Promise<void> =>
    attempt(async () => {
      // What an open file has not written yet is written first; then its tab closes.
      await editorsSettled();
      moveToTrash(ids);
      for (const id of ids) deletedOutside(tabKey('file', id));
      setSelected(new Set());
      setNotice({ text: ids.length === 1 ? 'Moved to the trash' : `${ids.length} files moved to the trash`, undo: () => void attempt(async () => restoreFromTrash(ids)) });
    });
  const duplicateFiles = (ids: readonly string[]): Promise<void> =>
    attempt(async () => {
      for (const id of ids) {
        const copy = await duplicateFile(storage, id);
        if (copy) await copyThumbnail(id, copy);
        const folderId = readDeviceFolders().places[id];
        if (copy && folderId) moveToFolder([copy], folderId);
      }
      setSelected(new Set());
      await refresh();
    });
  const moveFiles = (ids: readonly string[], folderId: string | null): Promise<void> =>
    attempt(async () => {
      const before = readDeviceFolders().places;
      moveToFolder(ids, folderId);
      setSelected(new Set());
      const undo = (): void => void attempt(async () => ids.forEach((id) => moveToFolder([id], before[id] ?? null)));
      setNotice({ text: ids.length === 1 ? 'File moved' : `${ids.length} files moved`, undo });
    });

  /** Asks to sign in, once a server is known to answer; without one, says what is needed instead. */
  const startTeam = (): void => void serverStatus(desktopBridge() !== null).then(setTeam);

  const menuItems = (file: FileSummary): MenuItem[] => {
    const favorite = marks.favorites.includes(file.id);
    return [
      { label: 'Open', onSelect: () => openLocal(file.id) },
      { label: 'Open in new tab', onSelect: () => openInNewTab({ kind: 'file', id: file.id, title: file.name }) },
      { label: RENAME, onSelect: () => setRenaming(file.id) },
      {
        label: 'Duplicate',
        onSelect: () => void duplicateFiles([file.id]),
      },
      { label: favorite ? 'Remove from favorites' : 'Add to favorites', onSelect: () => setLocalFavorite(file.id, !favorite) },
      { label: 'Move to folder…', onSelect: () => setMoving([file.id]) },
      { label: 'Publish to Community…', onSelect: () => setPublishing({ kind: 'local', fileId: file.id, name: file.name }) },
      { type: 'separator' },
      { label: 'Move to trash', danger: true, onSelect: () => void trashFiles([file.id]) },
    ];
  };
  const openMenu = (file: FileSummary, x: number, y: number): void => setMenu({ x, y, items: menuItems(file) });
  // Files on this device lists every file, whatever folder it is in; a folder lists its own.
  const here = files === null ? null : folder ? files.filter((file) => device.places[file.id] === folder.id) : files;
  const shownFiles = here === null ? null : sortFiles(filterFiles(here, prefs.filter), prefs.sort);
  // A folder that was deleted (an old address) has nothing to list.
  const folderGone = shown.kind === 'local' && shown.folderId !== undefined && !folder;
  const listing = shown.kind === 'local' && !folderGone && !search.trim();
  const chosen = (shownFiles ?? []).filter((file) => selected.has(file.id)).map((file) => file.id);

  const toggle = (id: string, range: boolean): void => {
    const order = (shownFiles ?? []).map((file) => file.id);
    const next = new Set(chosen);
    const from = lastSelected.current === null ? -1 : order.indexOf(lastSelected.current);
    if (range && from >= 0) {
      const to = order.indexOf(id);
      for (const entry of order.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(entry);
    } else if (!next.delete(id)) next.add(id);
    lastSelected.current = id;
    setSelected(next);
  };
  const selection: FileSelection = { has: (id) => selected.has(id), any: chosen.length > 0, toggle };
  /** A click on a file opens it; with Ctrl, Cmd or Shift it chooses it. */
  const clicked = (event: MouseEvent, id: string): void => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) toggle(id, event.shiftKey);
    else openLocal(id);
  };

  // Ctrl+A chooses every file listed, Delete moves the chosen ones to the trash, Escape lets them go.
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keys.current = (event) => {
    if (!listing || !shownFiles || document.querySelector('[role="dialog"], [role="menu"]')) return;
    if (event.target instanceof Element && event.target.closest('input, select, textarea, [contenteditable]')) return;
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.code === 'KeyA') setSelected(new Set(shownFiles.map((file) => file.id)));
    else if (event.key === 'Escape' && chosen.length > 0) setSelected(new Set());
    else if ((event.key === 'Delete' || event.key === 'Backspace') && chosen.length > 0) void trashFiles(chosen);
    else return;
    event.preventDefault();
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => keys.current(event);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const now = Date.now();

  return (
    // Figma's file browser on Framer's ground: a floating bar like the editor's panels, and the files as cards beneath it.
    <main
      className="flex h-full flex-col gap-1.5 overflow-hidden bg-bg p-1.5"
      onDragOver={(event) => {
        if (![...event.dataTransfer.items].some((item) => item.kind === 'file')) return;
        event.preventDefault();
        setDropping(true);
        // The desktop app takes some drops itself, before this page hears of them: once nothing is dragged over it, the note goes.
        clearTimeout(dropTimer.current);
        dropTimer.current = window.setTimeout(() => setDropping(false), 600);
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDropping(false);
      }}
      onDropCapture={() => setDropping(false)}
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
        <button type="button" className="ev-button max-sm:!px-2" onClick={() => void importFile()}>
          <span className="flex sm:hidden">
            <Glyph name="download" size={14} />
          </span>
          <span className="max-sm:sr-only">Import file…</span>
        </button>
        <button type="button" className="ev-button ev-button-primary max-sm:!px-2" onClick={() => void create()}>
          <Icon name="plus" size={14} />
          {/* Only the plus on a phone; the words stay its name. */}
          <span className="max-sm:sr-only">New design file</span>
        </button>
        <NewFileMenu onCreate={(kind) => void create(kind)} onTemplate={() => onNavigate('#/community')} />
        {account && <NotificationsBell onOpen={onNavigate} />}
        <LanguageButton />
        {account || guest ? (
          <AccountMenu />
        ) : (
          <button type="button" className="ev-button flex-none" onClick={startTeam}>
            Sign in
          </button>
        )}
      </header>

      {/* On a phone the rail is above the files rather than beside them. */}
      <div className="flex min-h-0 flex-1 gap-1.5 max-md:flex-col">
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
          signedIn={account !== null}
          onTeam={startTeam}
          serverGone={gone}
          onRetry={reloadWorkspaces}
          device={device}
          onNewFolder={() => setFolderDialog({ kind: 'new' })}
          onDropFiles={(ids, to) => void (to === 'trash' ? trashFiles(ids) : moveFiles(ids, to.folderId))}
        />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[1120px] px-4 pb-12 pt-7 sm:px-8">
          {account && <VerifyEmailNotice />}
          {/* Everywhere but the start of the file browser: the way back to it (from a project, to its workspace). */}
          {search.trim() ? (
            <BackButton
              className="mb-4"
              label="Back to home"
              onClick={() => {
                setSearch('');
                onNavigate('#/');
              }}
            />
          ) : shown.kind === 'workspace' && shown.projectId ? (
            <BackButton className="mb-4" label="Back to the workspace" onClick={() => onNavigate(homeViewHash({ kind: 'workspace', id: shown.id }))} />
          ) : (
            (shown.kind !== 'local' || shown.folderId) && <BackButton className="mb-4" label="Back to home" onClick={() => onNavigate('#/')} />
          )}
          {search.trim() &&<QuickPage key={`search:${search.trim()}`} kind="search" query={search.trim()} storage={storage} files={filesApi} signedIn={account !== null} onOpenLocal={openLocal} onOpenDoc={openDoc} onTrashLocal={(file) => void trashFiles([file.id])} />}
          {!search.trim() && (
          <>
          {(shown.kind === 'recents' || shown.kind === 'favorites') && (
            <QuickPage key={shown.kind} kind={shown.kind} storage={storage} files={filesApi} signedIn={account !== null} onOpenLocal={openLocal} onOpenDoc={openDoc} onTrashLocal={(file) => void trashFiles([file.id])} />
          )}
          {shown.kind === 'device-trash' && (
            <>
              {error && <ErrorNote>{error}</ErrorNote>}
              <DeviceTrash
                files={trashed}
                folders={device}
                onRestore={(list) =>
                  void attempt(async () => {
                    restoreFromTrash(list.map((file) => file.id));
                    setNotice({ text: list.length === 1 ? 'File restored' : `${list.length} files restored` });
                  })
                }
                onDelete={(list) =>
                  void attempt(async () => {
                    for (const file of list) await deleteForGood(storage, file.id);
                    await refresh();
                  })
                }
              />
            </>
          )}
          {gone && (shown.kind === 'workspace' || shown.kind === 'trash' || shown.kind === 'shared') && (
            <p className="m-0 rounded-[12px] bg-panel px-6 py-8 text-center leading-relaxed text-dim shadow-[var(--ev-shadow-panel)]">
              These files are on your team server, which does not answer now. They appear again when it does.
            </p>
          )}
          {!gone && shown.kind === 'trash' &&
            (trashOf ? (
              <TrashPage key={trashOf.id} files={filesApi} workspace={trashOf} onChanged={bump} />
            ) : (
              <p className="m-0 text-dim">{workspaces === null || !recheckDone ? 'Loading…' : 'This workspace is not one of yours, or it no longer exists.'}</p>
            ))}
          {!gone && shown.kind === 'workspace' &&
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
          {!gone && shown.kind === 'shared' && <SharedPage api={api} onOpenDoc={openDoc} onNavigate={onNavigate} />}
          {folderGone && <p className="m-0 text-dim">This folder no longer exists.</p>}
          {shown.kind === 'local' && !folderGone && (
          <>
          <div className="mb-5 flex items-center gap-2">
            <h2 className="m-0 flex min-w-0 items-center gap-2 text-[18px] font-semibold tracking-[-0.015em] text-ink">
              {folder && <Glyph name="folder" size={16} />}
              <span className="truncate">{folder ? folder.name : 'Files on this device'}</span>
            </h2>
            {folder && (
              <button
                type="button"
                className="ev-icon-button"
                aria-label="Folder actions"
                title="Folder actions"
                aria-haspopup="menu"
                onClick={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  setMenu({
                    x: rect.left,
                    y: rect.bottom + 4,
                    items: [
                      { label: 'Rename folder…', onSelect: () => setFolderDialog({ kind: 'rename', folder }) },
                      { label: 'Delete folder…', danger: true, onSelect: () => setFolderDialog({ kind: 'delete', folder }) },
                    ],
                  });
                }}
              >
                <Icon name="more" />
              </button>
            )}
          </div>
          {importing !== null && (
            <p role="status" className="m-0 mb-4 rounded-[8px] bg-input px-3 py-2.5 leading-relaxed text-dim">
              Opening {importing}… A large file can take a minute.
            </p>
          )}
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
          {folder && here !== null && here.length === 0 && !error && (
            <p className="m-0 rounded-[12px] bg-panel px-6 py-8 text-center leading-relaxed text-dim shadow-[var(--ev-shadow-panel)]">
              Nothing in this folder yet. Drag files onto it, or choose “Move to folder…” in a file’s menu.
            </p>
          )}
          {!folder && files !== null && files.length === 0 && !error && (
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
              <button type="button" className="ev-button mt-2" onClick={() => onNavigate('#/community')}>
                Start from a template
              </button>
            </div>
          )}
          {here !== null && here.length > 0 && <FileToolbar prefs={prefs} onChange={setPrefs} />}
          {shownFiles !== null && here !== null && here.length > 0 && shownFiles.length === 0 && <p className="m-0 text-dim">No files match “{prefs.filter}”.</p>}
          {shownFiles !== null && shownFiles.length > 0 && prefs.view === 'list' && (
            <FileTable
              label="Files"
              selection={selection}
              rows={shownFiles.map((file) => ({
                id: file.id,
                name: file.name,
                location: devicePlace(device, file.id),
                updatedAt: file.updatedAt,
                createdAt: file.createdAt,
                favorite: marks.favorites.includes(file.id),
                shared: false,
                onOpen: () => openLocal(file.id),
                menu: () => menuItems(file).map((item) => (item.type !== 'separator' && item.type !== 'submenu' && item.label === RENAME ? { ...item, onSelect: () => setRenamingDialog(file) } : item)),
              }))}
            />
          )}
          {shownFiles !== null && shownFiles.length > 0 && prefs.view === 'grid' && (
            <ul aria-label="Files" className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(212px,1fr))] gap-4 p-0">
              {shownFiles.map((file) => (
                <li
                  key={file.id}
                  className={`group relative flex flex-col rounded-[12px] shadow-[var(--ev-shadow-panel)] transition-[translate,box-shadow] duration-150 ease-[var(--ev-ease)] hover:-translate-y-0.5 hover:shadow-[var(--ev-shadow-pop)] ${selected.has(file.id) ? 'bg-selected' : 'bg-panel'}`}
                  draggable={renaming !== file.id}
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData(DRAGGED_FILES, JSON.stringify(selected.has(file.id) ? chosen : [file.id]));
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    openMenu(file, event.clientX, event.clientY);
                  }}
                >
                  <FileThumbnail file={file} />
                  <SelectBox id={file.id} name={file.name} selection={selection} className="absolute left-3.5 top-3.5 z-10" />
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
                              renamedOutside(tabKey('file', file.id), name);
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
                        onClick={(event) => clicked(event, file.id)}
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
                          {file.kind && <span>{`${translateMessage(FILE_KINDS[file.kind].label)} · `}</span>}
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
                renamedOutside(tabKey('file', target.id), name);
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
      {moving && (
        <MoveFilesDialog
          folders={device.folders}
          current={moving.length === 1 ? (device.places[moving[0] ?? ''] ?? null) : undefined}
          onClose={() => setMoving(null)}
          onMove={(target) => void moveFiles(moving, target)}
          onNewFolder={(name) => createFolder(name).id}
        />
      )}
      {folderDialog && folderDialog.kind !== 'delete' && (
        <NameDialog
          title={folderDialog.kind === 'new' ? 'New folder' : 'Rename folder'}
          label="Name"
          initial={folderDialog.kind === 'rename' ? folderDialog.folder.name : ''}
          action={folderDialog.kind === 'new' ? 'Create folder' : 'Rename'}
          onClose={() => setFolderDialog(null)}
          onSubmit={async (name) => {
            if (folderDialog.kind === 'rename') renameFolder(folderDialog.folder.id, name);
            else onNavigate(homeViewHash({ kind: 'local', folderId: createFolder(name).id }));
          }}
        />
      )}
      {folderDialog?.kind === 'delete' && (
        <Confirm
          title="Delete folder"
          action="Delete folder"
          onClose={() => setFolderDialog(null)}
          onConfirm={() =>
            void attempt(async () => {
              deleteFolder(folderDialog.folder.id);
              onNavigate('#/');
            })
          }
        >
          Delete the folder <strong className="font-semibold text-ink">{folderDialog.folder.name}</strong>? Its files are kept, under Files on this device.
        </Confirm>
      )}
      {team === 'ready' && <AccountDialog onClose={() => setTeam(null)} />}
      {team !== null && team !== 'ready' && <TeamDialog status={team} onClose={() => setTeam(null)} onRetry={startTeam} />}
      {dropping && (
        <div aria-hidden="true" className="pointer-events-none fixed inset-3 z-40 flex items-center justify-center rounded-[14px] bg-bg/70 shadow-[inset_0_0_0_2px_var(--ev-ring)]">
          <span className="ev-popover px-5 py-3 text-[13px] font-semibold text-ink">Drop files to import them</span>
        </div>
      )}
      {(notice || (listing && chosen.length > 0)) && (
        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-30 flex flex-col items-center gap-2 px-3">
          {notice && (
            <div role="status" className="ev-popover pointer-events-auto flex items-center gap-2 py-1.5 pl-4 pr-1.5 text-ink">
              <span className="py-1.5 pr-2">{notice.text}</span>
              {notice.undo && (
                <button
                  type="button"
                  className="ev-button !h-7"
                  onClick={() => {
                    notice.undo?.();
                    setNotice(null);
                  }}
                >
                  Undo
                </button>
              )}
            </div>
          )}
          {listing && chosen.length > 0 && (
            <div role="toolbar" aria-label="Selected files" className="ev-popover pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 p-1.5">
              <span className="px-2.5 font-medium text-ink">{chosen.length} selected</span>
              <button type="button" className="ev-button !h-7" onClick={() => void duplicateFiles(chosen)}>
                Duplicate
              </button>
              <button
                type="button"
                className="ev-button !h-7"
                onClick={() => {
                  const add = chosen.some((id) => !marks.favorites.includes(id));
                  for (const id of chosen) setLocalFavorite(id, add);
                  setSelected(new Set());
                }}
              >
                {chosen.some((id) => !marks.favorites.includes(id)) ? 'Add to favorites' : 'Remove from favorites'}
              </button>
              <button type="button" className="ev-button !h-7" onClick={() => setMoving(chosen)}>
                Move to folder…
              </button>
              <button type="button" className="ev-button ev-button-danger !h-7" onClick={() => void trashFiles(chosen)}>
                Move to trash
              </button>
              <button type="button" className="ev-icon-button" aria-label="Clear the selection" title="Clear the selection" onClick={() => setSelected(new Set())}>
                <Icon name="close" />
              </button>
            </div>
          )}
        </div>
      )}
    </main>
  );
}
