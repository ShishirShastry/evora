import { getPageIdOf, getPages, isLayer, type NodeId } from '../../core';
import { useEffect, useState } from 'react';
import { errorMessage } from '../../collab/api';
import type { NotifyLevel, NotifySetting, Thread } from '../../collab/protocol';
import type { EditorStore } from '../../state/editorStore';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { Icon } from '../components/Icon';
import { Avatar } from './Avatar';
import { useCollab, useCollabState } from './CollabContext';
import { areaOf, centredOn, threadAnchor } from './geometry';
import { FREE_NOTE, timeAgo } from './hooks';
import { plainBody } from './mentions';
import type { CollabSession } from './session';
import { COMMENT_SCOPES, COMMENT_SORTS, commentLink, isUnread, lastActivity, listThreads, unreadCount, type CommentScope, type CommentSort } from './commentList';

/** Shows a comment: its page, its pin in the middle of the canvas at the current zoom, and its thread open. */
export function goToThread(editor: EditorStore, session: CollabSession, thread: Thread): void {
  const state = editor.getState();
  if (!state.doc.nodes[thread.pageId]) {
    session.openThread(thread.id);
    return;
  }
  if (state.pageId !== thread.pageId) state.setPage(thread.pageId as NodeId);
  const now = editor.getState();
  const at = threadAnchor(now.doc, thread);
  const area = areaOf(thread);
  const anchor = area ? { x: at.x + area.width / 2, y: at.y + area.height / 2 } : at;
  if (now.canvasSize.width > 0) now.setViewport(centredOn(anchor, now.viewport, now.canvasSize));
  session.openThread(thread.id);
}

/** Copies a link that opens a comment. */
export function copyCommentLink(docId: string, threadId: string): void {
  const base = typeof location === 'undefined' ? '' : `${location.origin}${location.pathname}${location.search}`;
  void navigator.clipboard?.writeText(commentLink(base, docId, threadId)).catch(() => undefined);
}

/** The Comments tab of the right sidebar: every thread of the document, open or resolved; clicking one goes to it. */
export function CommentsPanel() {
  const session = useCollab();
  if (session.docId === null) return <LocalComments session={session} />;
  return <SharedComments />;
}

function LocalComments({ session }: { session: CollabSession }) {
  return (
    <div className="flex flex-col items-start gap-3 p-4">
      <Icon name="comment" size={20} />
      <p className="m-0 leading-relaxed text-dim">
        Comments are kept with shared files, so everyone working on the file sees them. Share this file to comment, reply and mention people.
      </p>
      <button type="button" className="ev-button ev-button-primary" onClick={() => session.openShare()}>
        Share this file
      </button>
      <p className="m-0 text-[11px] text-faint">{FREE_NOTE}</p>
    </div>
  );
}

const LEVELS: { value: NotifyLevel; label: string; note: string }[] = [
  { value: 'all', label: 'Every comment', note: 'In Evora, and by email if this server sends any.' },
  { value: 'mentions', label: 'Mentions and answers to me', note: 'In Evora, and by email if this server sends any.' },
  { value: 'none', label: 'Nothing', note: 'No comment in this file is told to you, not even one that mentions you.' },
];

/** What this person is told of the file's comments. Nothing is shown with a server that has no such setting. */
function NotifyLevelField() {
  const session = useCollab();
  const { api, docId } = session;
  const [setting, setSetting] = useState<NotifySetting | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!docId || typeof api.notifySetting !== 'function') return;
    let current = true;
    api.notifySetting(docId).then((held) => current && LEVELS.some((level) => level.value === held?.level) && setSetting(held), () => undefined);
    return () => {
      current = false;
    };
  }, [api, docId]);
  if (!docId || !setting) return null;
  const choose = (level: NotifyLevel): void => {
    setError(null);
    setSetting({ level, chosen: true });
    api.setNotifyLevel(docId, level).then(setSetting, (cause: unknown) => {
      setSetting(setting);
      setError(errorMessage(cause));
    });
  };
  return (
    <label className="flex flex-col gap-1 text-[11px] text-dim">
      <span className="flex items-center gap-1.5">
        <span className="flex-none">Notify me about</span>
        <select className="ev-input min-w-0 flex-1" aria-label="Notify me about" value={setting.chosen ? setting.level : ''} onChange={(event) => choose(event.target.value as NotifyLevel)}>
          {/* Until they choose, as it always was. */}
          {!setting.chosen && <option value="">Mentions and answers (emails: only mentions)</option>}
          {LEVELS.map((level) => (
            <option key={level.value} value={level.value}>
              {level.label}
            </option>
          ))}
        </select>
      </span>
      {setting.chosen && <span className="text-[10.5px]">{LEVELS.find((level) => level.value === setting.level)?.note}</span>}
      {error && (
        <span role="alert" className="text-danger">
          {error}
        </span>
      )}
    </label>
  );
}

function SharedComments() {
  const session = useCollab();
  const { store } = useEditorContext();
  const threads = useCollabState((s) => s.threads);
  const filter = useCollabState((s) => s.commentFilter);
  const openId = useCollabState((s) => s.openThreadId);
  const error = useCollabState((s) => s.threadsError);
  const doc = useEditor((s) => s.doc);
  const nodes = doc.nodes;
  const pages = getPages(doc);
  const pageName = (id: string): string => pages.find((page) => page.id === id)?.name ?? 'A deleted page';

  const sort = useCollabState((s) => s.commentSort);
  const scope = useCollabState((s) => s.commentScope);
  const query = useCollabState((s) => s.commentQuery);
  const reads = useCollabState((s) => s.reads);
  const meId = useCollabState((s) => s.you?.user.id ?? null);
  const pageId = useEditor((s) => s.pageId);
  const shown = listThreads(Object.values(threads), {
    resolved: filter === 'resolved',
    sort,
    scope,
    query,
    meId,
    pageId,
    reads,
    pageOrder: pages.map((page) => page.id),
  });
  const unread = unreadCount(Object.values(threads), reads, meId);
  const counts = { open: 0, resolved: 0 };
  for (const thread of Object.values(threads)) counts[thread.resolved ? 'resolved' : 'open'] += 1;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-none items-center gap-2 px-3 pb-2 pt-3">
        <div role="tablist" aria-label="Which comments" className="ev-segmented flex-1">
          {(['open', 'resolved'] as const).map((value) => (
            <button key={value} type="button" role="tab" aria-selected={filter === value} className="ev-segment text-[11.5px]" onClick={() => session.store.setState({ commentFilter: value })}>
              {value === 'open' ? `Open (${counts.open})` : `Resolved (${counts.resolved})`}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="ev-icon-button"
          aria-label="Add a comment"
          title="Add a comment (C)"
          onClick={() => session.setCommentMode(true)}
        >
          <Icon name="plus" />
        </button>
      </div>
      <div className="flex flex-none flex-col gap-1.5 px-3 pb-2">
        <input
          type="search"
          className="ev-input w-full"
          placeholder="Search comments"
          aria-label="Search comments"
          value={query}
          onChange={(event) => session.store.setState({ commentQuery: event.target.value })}
        />
        <div className="flex items-center gap-1.5">
          <select className="ev-input min-w-0 flex-1" aria-label="Sort comments" value={sort} onChange={(event) => session.store.setState({ commentSort: event.target.value as CommentSort })}>
            {COMMENT_SORTS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <select className="ev-input min-w-0 flex-1" aria-label="Show comments" value={scope} onChange={(event) => session.store.setState({ commentScope: event.target.value as CommentScope })}>
            {COMMENT_SCOPES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <NotifyLevelField />
        {unread > 0 && <span className="text-[10.5px] font-semibold text-accent">{unread} unread</span>}
      </div>
      {error && (
        <p role="alert" className="m-0 px-3 text-danger">
          {error}
        </p>
      )}
      {shown.length === 0 && !error && (
        <p className="m-0 px-4 py-6 text-center leading-relaxed text-dim">
          {filter === 'open' ? 'No open comments. Press C, or the comment button in the toolbar, then click the canvas, or drag over an area, to add one.' : 'No resolved comments.'}
        </p>
      )}
      <ul aria-label="Comment threads" className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-1.5 pt-0">
        {shown.map((thread) => {
          const first = thread.comments[0];
          if (!first) return null;
          const replies = thread.comments.length - 1;
          const isNew = isUnread(thread, reads[thread.id], meId);
          const attached = thread.nodeId && isLayer(nodes[thread.nodeId]) && getPageIdOf(doc, thread.nodeId) === thread.pageId ? nodes[thread.nodeId]?.name : null;
          return (
            <li key={thread.id} className="group relative">
              <button
                type="button"
                aria-current={openId === thread.id ? 'true' : undefined}
                className={`ev-row flex w-full items-start gap-2 rounded-[8px] border-0 px-2 py-2 text-left ${openId === thread.id ? 'bg-selected' : 'bg-transparent hover:bg-hover'}`}
                onClick={() => goToThread(store, session, thread)}
              >
                <Avatar name={first.author.name} color={first.author.color} picture={first.author.picture} size={22} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-center gap-1.5">
                    {isNew && <span aria-label="Unread" className="h-2 w-2 flex-none rounded-full bg-accent" />}
                    <span className="truncate font-semibold text-ink">{first.author.name}</span>
                    <span className="flex-none text-[10.5px] text-faint">{timeAgo(lastActivity(thread))}</span>
                  </span>
                  <span className="line-clamp-3 break-words text-ink">{plainBody(first.body)}</span>
                  <span className="truncate text-[10.5px] text-dim">
                    {replies > 0 ? `${replies} ${replies === 1 ? 'reply' : 'replies'} · ` : ''}
                    {pages.length > 1 ? pageName(thread.pageId) : ''}
                    {attached ? `${pages.length > 1 ? ' · ' : ''}on ${attached}` : ''}
                  </span>
                </span>
              </button>
              <span className="absolute right-1.5 top-1.5 hidden gap-0.5 group-focus-within:flex group-hover:flex">
                <button
                  type="button"
                  className="ev-icon-button !h-6 !w-6"
                  aria-label={isNew ? 'Mark as read' : 'Mark as unread'}
                  title={isNew ? 'Mark as read' : 'Mark as unread'}
                  onClick={() => void session.markRead(thread.id, isNew).catch(() => undefined)}
                >
                  <span aria-hidden="true" className={`h-2 w-2 rounded-full ${isNew ? 'bg-field-strong' : 'bg-accent'}`} />
                </button>
                <button type="button" className="ev-icon-button !h-6 !w-6" aria-label="Copy link to comment" title="Copy link" onClick={() => session.docId && copyCommentLink(session.docId, thread.id)}>
                  <Icon name="link" size={12} />
                </button>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
