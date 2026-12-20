import type { Thread } from '../../collab/protocol';
import { plainBody } from './mentions';

/**
 * The Comments panel's list: unread, sorting, narrowing and search, and
 * clustering pins that would overlap at low zoom. Pure, so it is tested alone.
 */

export type CommentSort = 'recent' | 'oldest' | 'unread' | 'position';
export type CommentScope = 'all' | 'mine' | 'page';

export const COMMENT_SORTS: { value: CommentSort; label: string }[] = [
  { value: 'recent', label: 'Newest activity' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'unread', label: 'Unread first' },
  { value: 'position', label: 'Position on canvas' },
];

export const COMMENT_SCOPES: { value: CommentScope; label: string }[] = [
  { value: 'all', label: 'All threads' },
  { value: 'mine', label: 'Only yours' },
  { value: 'page', label: 'This page' },
];

/** The time of a thread's latest comment. */
export function lastActivity(thread: Thread): string {
  return thread.comments.reduce((latest, comment) => (comment.createdAt > latest ? comment.createdAt : latest), thread.createdAt);
}

/**
 * Whether a thread has something this person has not read: a comment by
 * someone else after they last opened it (or ever, if they never have).
 */
export function isUnread(thread: Thread, readAt: string | undefined, meId: string | null): boolean {
  return thread.comments.some((comment) => comment.author.id !== meId && (!readAt || comment.createdAt > readAt));
}

/** Whether a thread is "yours": you started it, replied in it, or are mentioned in it. */
export function involves(thread: Thread, meId: string | null): boolean {
  if (!meId) return false;
  return thread.comments.some((comment) => comment.author.id === meId || comment.mentions.includes(meId));
}

/** Whether a thread's words or authors contain the search text (case and accents aside). */
export function matchesQuery(thread: Thread, query: string): boolean {
  const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const wanted = fold(query.trim());
  if (!wanted) return true;
  return thread.comments.some((comment) => fold(plainBody(comment.body)).includes(wanted) || fold(comment.author.name).includes(wanted));
}

export interface ListOptions {
  resolved: boolean;
  sort: CommentSort;
  scope: CommentScope;
  query: string;
  meId: string | null;
  pageId: string | null;
  reads: Record<string, string>;
  /** Pages in their order, for sorting by position. */
  pageOrder?: string[];
}

/** The threads to list, in order. */
export function listThreads(threads: Iterable<Thread>, options: ListOptions): Thread[] {
  const list = [...threads].filter(
    (thread) =>
      thread.resolved === options.resolved &&
      (options.scope !== 'mine' || involves(thread, options.meId)) &&
      (options.scope !== 'page' || thread.pageId === options.pageId) &&
      matchesQuery(thread, options.query),
  );
  const recent = (a: Thread, b: Thread): number => lastActivity(b).localeCompare(lastActivity(a));
  const unread = (thread: Thread): number => (isUnread(thread, options.reads[thread.id], options.meId) ? 0 : 1);
  const page = (thread: Thread): number => {
    const index = options.pageOrder?.indexOf(thread.pageId) ?? -1;
    return index < 0 ? Number.MAX_SAFE_INTEGER : index;
  };
  switch (options.sort) {
    case 'oldest':
      return list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    case 'unread':
      return list.sort((a, b) => unread(a) - unread(b) || recent(a, b));
    case 'position':
      // Reading order: page, then top to bottom in rows, then left to right.
      return list.sort((a, b) => page(a) - page(b) || Math.round(a.y / 40) - Math.round(b.y / 40) || a.x - b.x);
    default:
      return list.sort(recent);
  }
}

/** How many threads have something unread. */
export function unreadCount(threads: Iterable<Thread>, reads: Record<string, string>, meId: string | null): number {
  let count = 0;
  for (const thread of threads) if (!thread.resolved && isUnread(thread, reads[thread.id], meId)) count++;
  return count;
}

/** Below this zoom, pins close together are drawn as one numbered cluster. */
export const CLUSTER_ZOOM = 0.5;
/** The size of a cluster's cell on screen, in pixels. */
export const CLUSTER_CELL = 32;

export interface PinCluster<T> {
  /** Where to draw it on screen: the average of its pins. */
  x: number;
  y: number;
  items: T[];
}

/** Groups pins on screen into cells of CLUSTER_CELL pixels; at CLUSTER_ZOOM or more, every pin is its own cluster. */
export function clusterPins<T>(items: readonly T[], at: (item: T) => { x: number; y: number }, zoom: number): PinCluster<T>[] {
  if (zoom >= CLUSTER_ZOOM) return items.map((item) => ({ ...at(item), items: [item] }));
  const cells = new Map<string, { sx: number; sy: number; items: T[] }>();
  for (const item of items) {
    const point = at(item);
    const key = `${Math.floor(point.x / CLUSTER_CELL)}:${Math.floor(point.y / CLUSTER_CELL)}`;
    const cell = cells.get(key) ?? { sx: 0, sy: 0, items: [] };
    cell.sx += point.x;
    cell.sy += point.y;
    cell.items.push(item);
    cells.set(key, cell);
  }
  return [...cells.values()].map((cell) => ({ x: cell.sx / cell.items.length, y: cell.sy / cell.items.length, items: cell.items }));
}

/** A link that opens a comment: the document's link with the thread on it. */
export function commentLink(base: string, docId: string, threadId: string): string {
  return `${base}#/doc/${encodeURIComponent(docId)}/comment/${encodeURIComponent(threadId)}`;
}
