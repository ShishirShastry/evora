import { getPageIdOf, isLayer, type NodeId } from '../core';
import { getSelectionFrame } from '../engine/input/selectionFrame';
import { fitRect } from '../engine/viewport';
import type { EditorStore } from './editorStore';

/**
 * Links to a place in a file: `#/doc/<id>/node/<a>,<b>` opens a shared
 * document with those layers selected and in view, `#/doc/<id>/page/<page>`
 * opens it on a page. The same works for a file on this device
 * (`#/file/<id>/node/…`), for links kept on the same computer.
 */

export interface FileLink {
  kind: 'doc' | 'file';
  id: string;
  nodeIds: string[];
  pageId: string | null;
}

const LINK = /^#\/(doc|file)\/([0-9A-Za-z_-]+)\/(node|page)\/([^/?#]+)$/;

export function parseFileLink(hash: string): FileLink | null {
  const match = LINK.exec(hash);
  if (!match) return null;
  let ids: string[];
  try {
    ids = (match[4] as string)
      .split(',')
      .map((part) => decodeURIComponent(part))
      .filter((part) => part.length > 0 && part.length <= 200)
      .slice(0, 100);
  } catch {
    return null;
  }
  if (ids.length === 0) return null;
  return match[3] === 'page' ? { kind: match[1] as 'doc' | 'file', id: match[2] as string, nodeIds: [], pageId: ids[0] as string } : { kind: match[1] as 'doc' | 'file', id: match[2] as string, nodeIds: ids, pageId: null };
}

/**
 * A link to a version in a file's history, `#/doc/<id>/version/<version>`
 * (`#/file/…` for a file on this device): the file opens with that version
 * shown, read-only, and its history beside it.
 */
export interface VersionLink {
  kind: 'doc' | 'file';
  id: string;
  versionId: string;
}

export function parseVersionLink(hash: string): VersionLink | null {
  const match = /^#\/(doc|file)\/([0-9A-Za-z_-]{1,200})\/version\/([0-9A-Za-z_-]{1,200})$/.exec(hash);
  return match ? { kind: match[1] as 'doc' | 'file', id: match[2] as string, versionId: match[3] as string } : null;
}

/** The address of a version of the file the address bar is on, or null when the file has none. */
export function versionLink(versionId: string, origin = `${location.origin}${location.pathname}${location.search}`, hash = location.hash): string | null {
  const file = currentFile(hash);
  return file && /^[0-9A-Za-z_-]{1,200}$/.test(versionId) ? `${origin}#/${file.kind}/${file.id}/version/${versionId}` : null;
}

/** The hash of a link to layers (or to a page, when `nodeIds` is empty). */
export function fileLinkHash(kind: 'doc' | 'file', id: string, target: { nodeIds?: readonly string[]; pageId?: string | null }): string {
  if (target.nodeIds && target.nodeIds.length > 0) return `#/${kind}/${id}/node/${target.nodeIds.map(encodeURIComponent).join(',')}`;
  if (target.pageId) return `#/${kind}/${id}/page/${encodeURIComponent(target.pageId)}`;
  return `#/${kind}/${id}`;
}

/** The file the address bar is on: a shared document or a file on this device. */
export function currentFile(hash: string): { kind: 'doc' | 'file'; id: string } | null {
  const match = /^#\/(doc|file)\/([0-9A-Za-z_-]+)/.exec(hash);
  return match ? { kind: match[1] as 'doc' | 'file', id: match[2] as string } : null;
}

/**
 * The layers a link names that still exist, on the page of the first one.
 */
export function resolveLinkTargets(store: EditorStore, link: FileLink): { pageId: string | null; nodeIds: NodeId[] } {
  const { doc } = store.getState();
  if (link.pageId) return { pageId: doc.nodes[link.pageId]?.type === 'PAGE' ? link.pageId : null, nodeIds: [] };
  const nodeIds = link.nodeIds.filter((id) => isLayer(doc.nodes[id])) as NodeId[];
  const first = nodeIds[0];
  const pageId = first ? getPageIdOf(doc, first) : null;
  return { pageId, nodeIds: nodeIds.filter((id) => getPageIdOf(doc, id) === pageId) };
}

/** Opens what a link names: its page, its layers selected and zoomed to fit. Returns whether it found them. */
export function focusLink(store: EditorStore, link: FileLink): boolean {
  const target = resolveLinkTargets(store, link);
  if (!target.pageId) return false;
  const state = store.getState();
  if (state.pageId !== target.pageId) state.setPage(target.pageId as NodeId);
  if (target.nodeIds.length === 0) return true;
  store.getState().setSelection(target.nodeIds);
  const now = store.getState();
  const frame = getSelectionFrame(now.doc, target.nodeIds);
  if (frame && now.canvasSize.width > 0) now.setViewport(fitRect(frame.bounds, now.canvasSize, 96, 4));
  return true;
}

/** Copies a link to the current selection (or the page, with nothing selected). Returns the link, or null when the file has no address. */
export function copyLinkToSelection(store: EditorStore, origin = typeof location === 'undefined' ? '' : `${location.origin}${location.pathname}${location.search}`, hash = typeof location === 'undefined' ? '' : location.hash): string | null {
  const file = currentFile(hash);
  if (!file) return null;
  const state = store.getState();
  const link = `${origin}${fileLinkHash(file.kind, file.id, state.selection.length > 0 ? { nodeIds: state.selection } : { pageId: state.pageId })}`;
  void globalThis.navigator?.clipboard?.writeText(link).catch(() => undefined);
  return link;
}

/** A link to a page of the open file. */
export function copyLinkToPage(pageId: string, origin = typeof location === 'undefined' ? '' : `${location.origin}${location.pathname}${location.search}`, hash = typeof location === 'undefined' ? '' : location.hash): string | null {
  const file = currentFile(hash);
  if (!file) return null;
  const link = `${origin}${fileLinkHash(file.kind, file.id, { pageId })}`;
  void globalThis.navigator?.clipboard?.writeText(link).catch(() => undefined);
  return link;
}

/**
 * Goes to the place the address names, once the canvas has a size and the
 * layers are there (a shared document's may arrive a moment later), and
 * again whenever the address changes to another place in the same file.
 */
export function followFileLinks(store: EditorStore, target: Pick<Window, 'addEventListener' | 'removeEventListener' | 'location'> = window): () => void {
  let stopWaiting: (() => void) | null = null;
  const go = (): void => {
    stopWaiting?.();
    stopWaiting = null;
    const link = parseFileLink(target.location.hash);
    if (!link) return;
    const attempt = (): boolean => store.getState().canvasSize.width > 0 && focusLink(store, link);
    if (attempt()) return;
    const started = Date.now();
    const stop = store.subscribe(() => {
      if (attempt() || Date.now() - started > 15_000) {
        stop();
        if (stopWaiting === stop) stopWaiting = null;
      }
    });
    stopWaiting = stop;
  };
  go();
  target.addEventListener('hashchange', go);
  return () => {
    stopWaiting?.();
    target.removeEventListener('hashchange', go);
  };
}
