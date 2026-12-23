import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { commandForKey } from '../../state/commands';
import { boardCommandForKey } from '../../state/boardCommands';
import type { Peer, Presence, Thread } from '../../collab/protocol';
import { screenToWorld, worldToScreen } from '../../engine/viewport';
import { readerOn } from '../../state/reader';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { Avatar, inkOn } from './Avatar';
import { CommentComposer, PinFace, ThreadView } from './Comments';
import { useCollab, useCollabState } from './CollabContext';
import { areaOf, cursorOnScreen, followViewport, pinArea, pinAt, rectOf, selectionOutlines, threadAnchor, viewportPresence } from './geometry';
import { besideComment, COMMENT_CURSOR, CommentArea } from './CommentArea';
import type { Rect } from '../../core';
import { useAccount, useGuest } from './hooks';
import { plainBody, type Mentionable } from './mentions';
import { clusterPins, isUnread } from './commentList';
import { copyCommentLink } from './CommentsPanel';
import { chatOf, followerCount, spotlightAskers } from './spotlight';
import { CURSOR_CHAT_MAX } from '../../collab/protocol';

/** How long a cursor chat message stays after its last change, in milliseconds. */
const CHAT_FADE_MS = 5000;
/** How long the spotlight notice waits before following, in milliseconds. */
const SPOTLIGHT_DELAY_MS = 3000;
/** How far a pin must be dragged before it moves rather than opens, in pixels. */
const PIN_DRAG_PX = 4;

/** How often presence is sent at most, in milliseconds. */
const PRESENCE_MS = 50;
const POPOVER_WIDTH = 300;

/**
 * What collaboration draws over the canvas, as DOM laid over the canvas
 * card: the cursors and selections of the others in the document, comment
 * pins and the open thread, and the frame round the canvas while following
 * someone. It also sends this person's presence (pointer, page, selection,
 * view) and places comments with the Comment tool. Nothing is drawn for a
 * file on this device.
 */
export function CollabCanvasLayer({ host }: { host: RefObject<HTMLDivElement | null> }) {
  const session = useCollab();
  if (session.docId === null) return null;
  return <SharedLayer host={host} />;
}

function SharedLayer({ host }: { host: RefObject<HTMLDivElement | null> }) {
  const session = useCollab();
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const viewport = useEditor((s) => s.viewport);
  const size = useEditor((s) => s.canvasSize);
  const peers = useCollabState((s) => s.peers);
  const you = useCollabState((s) => s.you);
  const threads = useCollabState((s) => s.threads);
  const openId = useCollabState((s) => s.openThreadId);
  const draft = useCollabState((s) => s.draft);
  const commentMode = useCollabState((s) => s.commentMode);
  const following = useCollabState((s) => s.following);
  const role = useCollabState((s) => s.role);
  const members = useCollabState((s) => s.members);
  const hideCursors = useCollabState((s) => s.hideCursors);
  const hidePins = useCollabState((s) => s.hidePins);
  const reads = useCollabState((s) => s.reads);
  const spotlighting = useCollabState((s) => s.spotlighting);
  const spotlightOffer = useCollabState((s) => s.spotlightOffer);
  const spotlightDeclined = useCollabState((s) => s.spotlightDeclined);
  const [chat, setChat] = useState<{ x: number; y: number; text: string } | null>(null);
  const lastPointer = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dismissedAsks, setDismissedAsks] = useState<string[]>([]);
  const [dragging, setDragging] = useState<{ id: string; x: number; y: number } | null>(null);
  /** The rectangle being drawn with the Comment tool, in pixels. */
  const [band, setBand] = useState<Rect | null>(null);
  /** The pin pointed at or with the focus: its area is shown. */
  const [pointed, setPointed] = useState<string | null>(null);
  /** An area being moved or resized, on the page. */
  const [editing, setEditing] = useState<{ id: string; rect: Rect } | null>(null);
  const account = useAccount();
  const guest = useGuest();
  const meId = you?.user.id ?? account?.user.id ?? guest?.guest.id ?? null;
  const me = you?.user ?? (account ? account.user : guest ? { ...guest.guest, guest: true } : null);

  // ------------------------------------------------------------ presence: what this person is doing
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let pending: Partial<Presence> = {};
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = (): void => {
      timer = null;
      const live = session.live();
      if (live && Object.keys(pending).length > 0) live.setPresence(pending);
      pending = {};
    };
    const send = (partial: Partial<Presence>): void => {
      pending = { ...pending, ...partial };
      if (timer === null) timer = setTimeout(flush, PRESENCE_MS);
    };
    const whole = (): Partial<Presence> => {
      const state = store.getState();
      return { pageId: state.pageId, selection: state.selection, viewport: state.canvasSize.width > 0 ? viewportPresence(state.viewport, state.canvasSize) : null };
    };
    send(whole());
    // The live connection may open after this layer: it is told everything again whenever its status changes.
    const stopStatus = session.store.subscribe((state, previous) => {
      if (state.status !== previous.status) send(whole());
    });
    const stopEditor = store.subscribe((state, previous) => {
      const partial: Partial<Presence> = {};
      if (state.pageId !== previous.pageId) {
        partial.pageId = state.pageId;
        partial.cursor = null;
      }
      if (state.selection !== previous.selection) partial.selection = state.selection;
      if (state.viewport !== previous.viewport || state.canvasSize !== previous.canvasSize) {
        partial.viewport = state.canvasSize.width > 0 ? viewportPresence(state.viewport, state.canvasSize) : null;
      }
      if (Object.keys(partial).length > 0) send(partial);
    });
    const onMove = (event: PointerEvent): void => {
      const rect = element.getBoundingClientRect();
      lastPointer.current = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const point = screenToWorld(store.getState().viewport, { x: event.clientX - rect.left, y: event.clientY - rect.top });
      send({ cursor: { x: Math.round(point.x * 10) / 10, y: Math.round(point.y * 10) / 10 } });
    };
    const onLeave = (): void => send({ cursor: null });
    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerleave', onLeave);
    return () => {
      stopStatus();
      stopEditor();
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerleave', onLeave);
      if (timer !== null) clearTimeout(timer);
    };
  }, [host, session, store]);

  // ------------------------------------------------------------ the Comment tool: a click on the canvas places a comment, dragging one on an area
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let spaceDown = false;
    /** The press under way with the Comment tool, from where on the canvas. */
    let took: { id: number; x: number; y: number; area: Rect | null } | null = null;
    const drop = (): void => {
      took = null;
      setBand(null);
      window.removeEventListener('pointermove', onDrag, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', drop, true);
    };
    const onDown = (event: PointerEvent): void => {
      const state = session.store.getState();
      const onCanvas = event.target instanceof HTMLCanvasElement;
      if (!state.commentMode) {
        // Pressing the canvas puts away the open comment.
        if (onCanvas && (state.openThreadId || state.draft)) session.store.setState({ openThreadId: null, draft: null });
        return;
      }
      // Panning still works while commenting: the middle button, or Space held.
      if (!onCanvas || event.button !== 0 || spaceDown) return;
      event.stopPropagation();
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      took = { id: event.pointerId, x: event.clientX - rect.left, y: event.clientY - rect.top, area: null };
      session.setDraft(null);
      window.addEventListener('pointermove', onDrag, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', drop, true);
    };
    const onDrag = (event: PointerEvent): void => {
      if (took?.id !== event.pointerId) return;
      const rect = element.getBoundingClientRect();
      const now = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      if (!took.area && Math.hypot(now.x - took.x, now.y - took.y) < PIN_DRAG_PX) return;
      took.area = rectOf(took, now);
      setBand(took.area);
    };
    const onUp = (event: PointerEvent): void => {
      if (took?.id !== event.pointerId) return;
      event.stopPropagation();
      const { x, y, area } = took;
      drop();
      const editor = store.getState();
      const { zoom } = editor.viewport;
      // On the layer under the click or the area, when there is one, so that the comment follows it.
      session.setDraft(
        area && area.width >= 1 && area.height >= 1
          ? pinArea(editor.doc, editor.pageId, { ...screenToWorld(editor.viewport, area), width: area.width / zoom, height: area.height / zoom })
          : pinAt(editor.doc, editor.pageId, editor.viewport, { x, y }),
      );
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.code === 'Space') spaceDown = true;
      const state = session.store.getState();
      const typing = event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"]') !== null;
      if (!typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
        // Shift+C shows or hides comment pins.
        if (event.code === 'KeyC' && event.shiftKey) {
          event.preventDefault();
          session.setHidePins(!session.store.getState().hidePins);
          return;
        }
        // "/" opens cursor chat at the pointer.
        if (event.key === '/' && !event.shiftKey) {
          event.preventDefault();
          setChat({ ...lastPointer.current, text: '' });
          return;
        }
      }
      if (event.key === 'Escape' && took) {
        drop();
        return;
      }
      if (event.key === 'Escape' && !typing) {
        if (state.draft || state.openThreadId) session.store.setState({ draft: null, openThreadId: null });
        else if (state.commentMode) session.setCommentMode(false);
        else if (state.following) session.follow(null);
        return;
      }
      // Another tool's shortcut puts the Comment tool down.
      if (!typing && state.commentMode) {
        const command = boardCommandForKey(event, store.getState()) ?? commandForKey(event);
        if (command && command.group === 'Tools' && command.id !== 'tool.comment') session.setCommentMode(false);
      }
    };
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.code === 'Space') spaceDown = false;
    };
    element.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      element.removeEventListener('pointerdown', onDown, true);
      drop();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [host, session, store]);

  // The canvas shows the Comment tool's pointer while it is in hand.
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    if (commentMode) element.setAttribute('data-comment-mode', 'true');
    else element.removeAttribute('data-comment-mode');
  }, [host, commentMode]);

  // ------------------------------------------------------------ following someone's view, until this person moves
  const applied = useRef<unknown>(null);
  const followed = following ? peers.find((peer) => peer.clientId === following) : undefined;
  useEffect(() => {
    if (!followed?.presence?.viewport) return;
    const state = store.getState();
    if (state.canvasSize.width === 0) return;
    const theirs = followed.presence;
    applied.current = 'applying';
    if (theirs.pageId && theirs.pageId !== state.pageId && state.doc.nodes[theirs.pageId]) state.setPage(theirs.pageId);
    const next = followViewport(theirs.viewport as NonNullable<Presence['viewport']>, store.getState().canvasSize);
    const current = store.getState().viewport;
    if (Math.abs(current.x - next.x) > 1e-6 || Math.abs(current.y - next.y) > 1e-6 || Math.abs(current.zoom - next.zoom) > 1e-9) store.getState().setViewport(next);
    applied.current = store.getState().viewport;
  }, [followed, store]);
  useEffect(() => {
    if (!following) return;
    return store.subscribe((state, previous) => {
      if (applied.current === 'applying') return;
      // A view this person chose themselves (scrolling, zooming, another page) ends following.
      if ((state.viewport !== previous.viewport && state.viewport !== applied.current) || state.pageId !== previous.pageId) session.follow(null);
    });
  }, [following, store, session]);

  // ------------------------------------------------------------ spotlight: after a short notice, follow the presenter unless "Not now"
  useEffect(() => {
    if (!spotlightOffer) return;
    const timer = setTimeout(() => {
      if (session.store.getState().spotlightOffer === spotlightOffer) session.follow(spotlightOffer);
    }, SPOTLIGHT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [spotlightOffer, session]);

  // ------------------------------------------------------------ cursor chat: what is typed goes out with presence
  const chatOpen = chat !== null;
  useEffect(() => {
    if (!chatOpen) return;
    return () => session.setChat(null);
  }, [chatOpen, session]);

  // A thread opened from its pin with the keyboard gives the focus back to the pin; a comment being written, to the canvas.
  const opener = useRef<string | null>(null);
  const writing = draft !== null;
  useEffect(() => {
    const back = (): void => {
      if (document.activeElement !== document.body && document.activeElement !== null) return;
      const layer = host.current;
      const pin = [...(layer?.querySelectorAll<HTMLElement>('[data-thread]') ?? [])].find((element) => element.dataset.thread === opener.current);
      (pin ?? layer?.querySelector<HTMLElement>('[data-canvas-mirror] [tabindex="0"]'))?.focus({ preventScroll: true });
      opener.current = null;
    };
    if (openId === null && !writing && (opener.current !== null || readerOn())) back();
  }, [openId, writing, host]);

  // ------------------------------------------------------------ what is drawn
  const others = peers.filter((peer) => peer.clientId !== you?.clientId);
  const people = useMemo<Mentionable[]>(() => {
    const list: Mentionable[] = members.map((member) => ({ id: member.user.id, name: member.user.name, email: member.user.email }));
    for (const peer of peers) if (!peer.user.guest && !list.some((person) => person.id === peer.user.id)) list.push({ id: peer.user.id, name: peer.user.name });
    return list.filter((person) => person.id !== meId);
  }, [members, peers, meId]);

  const onPage = hidePins ? [] : Object.values(threads).filter((thread) => thread.pageId === pageId && (!thread.resolved || thread.id === openId));
  const presenterName = (clientId: string | null): Peer | undefined => (clientId ? peers.find((peer) => peer.clientId === clientId) : undefined);
  const offerPeer = presenterName(spotlightOffer);
  const declinedPeer = presenterName(spotlightDeclined);
  const askers = spotlighting ? [] : spotlightAskers(peers, you?.clientId ?? null).filter((peer) => !dismissedAsks.includes(peer.clientId));
  const followers = spotlighting ? followerCount(peers, you?.clientId ?? null) : 0;
  const open = openId ? threads[openId] : undefined;
  const pinScreen = (thread: Pick<Thread, 'pageId' | 'x' | 'y' | 'nodeId'>) => worldToScreen(viewport, threadAnchor(doc, thread));
  /** A thread as it is while its pin is dragged or its area changed. */
  const placed = (thread: Thread): Thread =>
    dragging?.id === thread.id ? { ...thread, ...screenToWorld(viewport, dragging), nodeId: null } : editing?.id === thread.id ? { ...thread, ...editing.rect, nodeId: null } : thread;
  /** The area of a thread, or of the comment being written, on the canvas. */
  const areaScreen = (thread: Pick<Thread, 'pageId' | 'x' | 'y' | 'nodeId' | 'width' | 'height'>): Rect | null => {
    const area = areaOf(thread);
    return area && { ...pinScreen(thread), width: area.width * viewport.zoom, height: area.height * viewport.zoom };
  };
  const popoverAt = (thread: Parameters<typeof areaScreen>[0]): { left: number; top: number } => besideComment(pinScreen(thread), areaScreen(thread), size, POPOVER_WIDTH);
  const mayEdit = (thread: Thread): boolean => role === 'owner' || role === 'editor' || thread.comments[0]?.author.id === meId;

  return (
    <div className="pointer-events-none absolute inset-0 z-[5] overflow-hidden" aria-label="Collaboration" role="group">
      <style>{`[data-comment-mode="true"] canvas { cursor: ${COMMENT_CURSOR} !important; }`}</style>

      {/* Others' selections: their colour round each layer they have selected. */}
      <svg className="absolute left-0 top-0" width={size.width} height={size.height} aria-hidden="true">
        {others.map((peer) =>
          selectionOutlines(doc, peer.presence, pageId, viewport).map((corners, index) => (
            <polygon key={`${peer.clientId}:${index}`} points={corners.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke={peer.user.color} strokeWidth={1.5} />
          )),
        )}
      </svg>

      {/* The areas of the comment that is open, the one pointed at and the one being written; the open one can be changed by who may. */}
      {onPage
        .filter((thread) => thread.id === openId || thread.id === pointed || thread.id === dragging?.id)
        .map((thread) => {
          const area = areaScreen(placed(thread));
          if (!area) return null;
          return (
            <CommentArea
              key={thread.id}
              rect={area}
              zoom={viewport.zoom}
              onEdit={
                thread.id === openId && mayEdit(thread)
                  ? (rect, done) => {
                      const view = store.getState().viewport;
                      const world = { ...screenToWorld(view, rect), width: rect.width / view.zoom, height: rect.height / view.zoom };
                      setEditing(done ? null : { id: thread.id, rect: world });
                      if (!done) return;
                      const { pageId: _, ...pin } = pinArea(store.getState().doc, thread.pageId, world);
                      void session.moveThread(thread.id, pin).catch(() => undefined);
                    }
                  : undefined
              }
            />
          );
        })}
      {band && <CommentArea rect={band} zoom={viewport.zoom} />}

      {/* Comment pins: drag one to move it; at low zoom, pins close together are one numbered cluster. */}
      {clusterPins(onPage, (thread) => pinScreen(placed(thread)), viewport.zoom).map((cluster) => {
        if (cluster.items.length > 1)
          return (
            <button
              key={cluster.items.map((thread) => thread.id).join(':')}
              type="button"
              className="pointer-events-auto absolute flex h-7 min-w-7 items-center justify-center border-0 px-1.5 text-[11px] font-bold shadow-[var(--ev-shadow-pop)]"
              style={{ left: cluster.x, top: cluster.y - 28, borderRadius: '14px 14px 14px 2px', background: 'var(--ev-accent)', color: '#fff' }}
              aria-label={`${cluster.items.length} comments here: zoom in`}
              data-pin-cluster={cluster.items.length}
              onClick={() => {
                const state = store.getState();
                const world = screenToWorld(state.viewport, { x: cluster.x, y: cluster.y });
                const zoom = Math.min(1, state.viewport.zoom * 2.5);
                state.setViewport({ x: world.x - state.canvasSize.width / 2 / zoom, y: world.y - state.canvasSize.height / 2 / zoom, zoom });
              }}
            >
              {cluster.items.length}
            </button>
          );
        const thread = cluster.items[0] as Thread;
        const first = thread.comments[0];
        if (!first) return null;
        const at = { x: cluster.x, y: cluster.y };
        const selected = thread.id === openId;
        const unread = isUnread(thread, reads[thread.id], meId);
        return (
          <button
            key={thread.id}
            type="button"
            className="pointer-events-auto absolute flex h-7 w-7 touch-none items-center justify-center border-0 p-0.5 shadow-[var(--ev-shadow-pop)] transition-transform duration-100 hover:scale-110"
            style={{
              left: at.x,
              top: at.y - 28,
              borderRadius: '14px 14px 14px 2px',
              background: thread.resolved ? 'var(--ev-field-strong)' : selected ? 'var(--ev-accent)' : 'var(--ev-elevated)',
              outline: unread && !selected ? '2px solid var(--ev-accent)' : undefined,
            }}
            aria-description={areaOf(thread) ? 'On an area' : undefined}
            aria-label={`Comment by ${first.author.name}${unread ? ' (unread)' : ''}: ${plainBody(first.body)}`}
            title={`${first.author.name}: ${plainBody(first.body).slice(0, 120)}`}
            aria-expanded={selected}
            data-thread={thread.id}
            onPointerEnter={() => setPointed(thread.id)}
            onPointerLeave={() => setPointed((id) => (id === thread.id ? null : id))}
            onBlur={() => setPointed((id) => (id === thread.id ? null : id))}
            onFocus={(event) => {
              setPointed(thread.id);
              // Reached by keyboard while out of view: the canvas goes to it.
              const layer = event.currentTarget.closest<HTMLElement>('[aria-label="Collaboration"]');
              if (layer) layer.scrollLeft = layer.scrollTop = 0;
              if (!event.currentTarget.matches(':focus-visible') || (at.x >= 0 && at.y >= 28 && at.x <= size.width - 28 && at.y <= size.height)) return;
              const { viewport: view, setViewport } = store.getState();
              const world = screenToWorld(view, at);
              setViewport({ x: world.x - size.width / 2 / view.zoom, y: world.y - size.height / 2 / view.zoom, zoom: view.zoom });
            }}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              const element = host.current;
              if (!element) return;
              const rect = element.getBoundingClientRect();
              const start = { x: event.clientX, y: event.clientY };
              let moved = false;
              const target = event.currentTarget;
              target.setPointerCapture(event.pointerId);
              const onMove = (move: PointerEvent): void => {
                if (!moved && Math.hypot(move.clientX - start.x, move.clientY - start.y) < PIN_DRAG_PX) return;
                moved = true;
                setDragging({ id: thread.id, x: move.clientX - rect.left, y: move.clientY - rect.top });
              };
              const onUp = (up: PointerEvent): void => {
                target.removeEventListener('pointermove', onMove);
                target.removeEventListener('pointerup', onUp);
                setDragging(null);
                if (!moved) return;
                target.dataset.dragged = 'true';
                const editor = store.getState();
                // Dropped on a layer, the comment attaches to it; elsewhere, to the page.
                const at = { x: up.clientX - rect.left, y: up.clientY - rect.top };
                const area = areaOf(thread);
                const { pageId: _, ...pin } = area ? pinArea(editor.doc, editor.pageId, { ...screenToWorld(editor.viewport, at), ...area }) : pinAt(editor.doc, editor.pageId, editor.viewport, at);
                void session.moveThread(thread.id, pin).catch(() => undefined);
              };
              target.addEventListener('pointermove', onMove);
              target.addEventListener('pointerup', onUp);
            }}
            onClick={(event) => {
              // The click that ends a drag does not open the thread.
              if (event.currentTarget.dataset.dragged) {
                delete event.currentTarget.dataset.dragged;
                return;
              }
              if (event.detail === 0) opener.current = thread.id;
              session.openThread(selected ? null : thread.id);
            }}
          >
            <PinFace thread={thread} />
          </button>
        );
      })}

      {/* Others' pointers, with their names. */}
      {!hideCursors &&
        others.map((peer) => <RemoteCursor key={peer.clientId} peer={peer} at={cursorOnScreen(peer.presence, pageId, viewport)} />)}

      {/* This person's cursor chat: "/" opens it at the pointer, Enter starts a new message, Escape closes it. */}
      {chat && (
        <div className="pointer-events-auto absolute" style={{ left: chat.x + 14, top: chat.y + 14 }}>
          <input
            autoFocus
            aria-label="Cursor chat"
            maxLength={CURSOR_CHAT_MAX}
            placeholder="Say something"
            className="w-[220px] rounded-[12px] border-0 bg-accent px-2.5 py-1 text-[12px] text-white shadow-[var(--ev-shadow-pop)] outline-none placeholder:text-white/70"
            value={chat.text}
            onChange={(event) => {
              const text = event.target.value.slice(0, CURSOR_CHAT_MAX);
              setChat({ ...chat, text });
              session.setChat(text);
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Enter') {
                event.preventDefault();
                setChat({ ...chat, text: '' });
              } else if (event.key === 'Escape') {
                event.preventDefault();
                if (chat.text) {
                  setChat({ ...chat, text: '' });
                  session.setChat('');
                } else setChat(null);
              }
            }}
            onBlur={() => setChat(null)}
          />
        </div>
      )}

      {/* The open thread, beside its pin. */}
      {open && open.pageId === pageId && (
        <div className="ev-popover pointer-events-auto absolute" style={{ width: POPOVER_WIDTH, ...popoverAt(placed(open)) }} role="dialog" aria-label="Comment thread">
          <ThreadView
            thread={open}
            meId={meId}
            moderate={role === 'owner' || role === 'editor'}
            people={people}
            onClose={() => session.openThread(null)}
            onReply={(body) => session.reply(open.id, body)}
            onResolve={(resolved) => session.setResolved(open.id, resolved)}
            onDelete={() => session.deleteThread(open.id)}
            onEdit={(comment, body) => session.editComment(comment.id, body)}
            onDeleteComment={(comment) => session.deleteComment(open.id, comment.id)}
            onReact={(comment, emoji) => session.react(comment.id, emoji)}
            onCopyLink={() => session.docId && copyCommentLink(session.docId, open.id)}
            onMarkUnread={() => {
              void session.markRead(open.id, false).catch(() => undefined);
              session.store.setState({ openThreadId: null });
            }}
          />
        </div>
      )}

      {/* A new comment being written where the Comment tool was clicked. */}
      {draft && draft.pageId === pageId && (
        <>
          {areaOf(draft) && <CommentArea rect={areaScreen(draft) as Rect} zoom={viewport.zoom} />}
          <span
            aria-hidden="true"
            className="absolute flex h-7 w-7 items-center justify-center p-0.5 shadow-[var(--ev-shadow-pop)]"
            style={{ left: pinScreen(draft).x, top: pinScreen(draft).y - 28, borderRadius: '14px 14px 14px 2px', background: 'var(--ev-accent)' }}
          >
            {me && <Avatar name={me.name} color={me.color} picture={me.picture} size={22} />}
          </span>
          <div className="ev-popover pointer-events-auto absolute p-2.5" style={{ width: POPOVER_WIDTH, ...popoverAt(draft) }} role="dialog" aria-label="New comment">
            <CommentComposer
              people={people}
              label="Comment"
              placeholder="Add a comment"
              submitLabel="Post comment"
              autoFocus
              onCancel={() => session.setDraft(null)}
              onSubmit={async (body) => {
                await session.postThread(draft, body);
              }}
            />
          </div>
        </>
      )}

      {/* Someone is spotlighting: follow them in a moment, unless "Not now". */}
      {offerPeer && !followed && (
        <div role="status" className="ev-popover pointer-events-auto absolute left-1/2 top-2 flex -translate-x-1/2 items-center gap-2 py-1.5 pl-3 pr-1.5 text-[11.5px]">
          <Avatar name={offerPeer.user.name} color={offerPeer.user.color} picture={offerPeer.user.picture} size={18} />
          {offerPeer.user.name} is spotlighting: following them…
          <button type="button" className="ev-button !h-6 !px-2 text-[11px]" onClick={() => session.declineSpotlight()}>
            Not now
          </button>
          <button type="button" className="ev-button ev-button-primary !h-6 !px-2 text-[11px]" onClick={() => session.follow(offerPeer.clientId)}>
            Follow
          </button>
        </div>
      )}
      {/* A spotlight turned down can be joined again. */}
      {declinedPeer && !followed && !offerPeer && (
        <button
          type="button"
          className="pointer-events-auto absolute left-1/2 top-2 -translate-x-1/2 rounded-full border-0 px-3 py-1 text-[11.5px] font-medium shadow-[var(--ev-shadow-pop)]"
          style={{ background: declinedPeer.user.color, color: inkOn(declinedPeer.user.color) }}
          onClick={() => session.follow(declinedPeer.clientId)}
        >
          Rejoin {declinedPeer.user.name}’s spotlight
        </button>
      )}
      {/* Others asking this person to spotlight themselves. */}
      {askers.map((peer, index) => (
        <div key={peer.clientId} role="status" className="ev-popover pointer-events-auto absolute right-2 flex items-center gap-2 py-1.5 pl-3 pr-1.5 text-[11.5px]" style={{ top: 8 + index * 40 }}>
          {peer.user.name} asks you to spotlight
          <button type="button" className="ev-button ev-button-primary !h-6 !px-2 text-[11px]" onClick={() => session.spotlight(true)}>
            Spotlight me
          </button>
          <button type="button" className="ev-button !h-6 !px-2 text-[11px]" onClick={() => setDismissedAsks((list) => [...list, peer.clientId])}>
            Dismiss
          </button>
        </div>
      ))}
      {/* While spotlighting, a dashed ring in this person's colour, and how many follow. */}
      {spotlighting && (
        <div className="absolute inset-0 rounded-[inherit]" style={{ outline: `2px dashed ${me?.color ?? 'var(--ev-accent)'}`, outlineOffset: -3 }}>
          <div className="pointer-events-auto absolute left-1/2 top-2 flex -translate-x-1/2 items-center gap-2 rounded-full py-1 pl-3 pr-1 text-[11.5px] font-medium shadow-[var(--ev-shadow-pop)]" style={{ background: me?.color ?? 'var(--ev-accent)', color: inkOn(me?.color ?? '#0d99ff') }}>
            Spotlighting you · {followers} following
            <button type="button" className="rounded-full border-0 bg-black/20 px-2 py-0.5 text-[11px] text-inherit hover:bg-black/30" onClick={() => session.spotlight(false)}>
              Stop
            </button>
          </div>
        </div>
      )}

      {/* While following someone, their colour frames the canvas. */}
      {followed && (
        <div className="absolute inset-0 rounded-[inherit]" style={{ boxShadow: `inset 0 0 0 2px ${followed.user.color}` }}>
          <div className="pointer-events-auto absolute left-1/2 top-2 flex -translate-x-1/2 items-center gap-2 rounded-full py-1 pl-3 pr-1 text-[11.5px] font-medium shadow-[var(--ev-shadow-pop)]" style={{ background: followed.user.color, color: inkOn(followed.user.color) }}>
            Following {followed.user.name}
            <button type="button" className="rounded-full border-0 bg-black/20 px-2 py-0.5 text-[11px] text-inherit hover:bg-black/30" onClick={() => session.follow(null)}>
              Stop
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Someone else's pointer: an arrow in their colour with their name beside it. */
function RemoteCursor({ peer, at }: { peer: Peer; at: { x: number; y: number } | null }) {
  const [shown, setShown] = useState(at);
  const message = chatOf(peer);
  const [chatShown, setChatShown] = useState(message);
  // A chat message fades CHAT_FADE_MS after it last changed.
  useEffect(() => {
    setChatShown(message);
    if (!message) return;
    const timer = setTimeout(() => setChatShown(null), CHAT_FADE_MS);
    return () => clearTimeout(timer);
  }, [message]);
  // A pointer that has just left keeps its last place, hidden, so it glides back in from there.
  useEffect(() => {
    if (at) setShown(at);
  }, [at]);
  if (!shown) return null;
  const ink = inkOn(peer.user.color);
  return (
    <div
      className="absolute left-0 top-0 transition-[transform,opacity] duration-75 ease-linear"
      style={{ transform: `translate(${shown.x}px, ${shown.y}px)`, opacity: at ? 1 : 0 }}
      data-cursor={peer.user.name}
      aria-hidden="true"
    >
      <svg width="18" height="20" viewBox="0 0 18 20" className="block drop-shadow-[0_1px_2px_rgba(0,0,0,0.4)]">
        <path d="M1.5 1.5l13.5 7-6 1.6-3.2 5.6z" fill={peer.user.color} stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" />
      </svg>
      <span className="absolute left-3.5 top-4 whitespace-nowrap rounded-[6px] px-1.5 py-0.5 text-[11px] font-medium leading-tight shadow-[0_1px_3px_rgba(0,0,0,0.3)]" style={{ background: peer.user.color, color: ink }}>
        {peer.user.name}
        {peer.user.guest ? ' (guest)' : ''}
      </span>
      {chatShown && (
        <span data-cursor-chat="" className="absolute left-3.5 top-9 max-w-[240px] break-words rounded-[12px] px-2.5 py-1 text-[12px] leading-snug shadow-[0_1px_3px_rgba(0,0,0,0.3)]" style={{ background: peer.user.color, color: ink }}>
          {chatShown}
        </span>
      )}
    </div>
  );
}
