import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useStore } from 'zustand';
import { getAccount } from '../../collab/account';
import type { EvoraApi } from '../../collab/api';
import type { Thread } from '../../collab/protocol';
import type { Document, Player, Point, ReadItem, Rect } from '../../core';
import { Icon } from '../components/Icon';
import { besideComment, COMMENT_CURSOR, CommentArea } from '../collab/CommentArea';
import { CommentComposer, PinFace, ThreadView } from '../collab/Comments';
import { isUnread } from '../collab/commentList';
import { copyCommentLink } from '../collab/CommentsPanel';
import { areaOf, rectOf } from '../collab/geometry';
import { useAccount, useGuest } from '../collab/hooks';
import { plainBody, type Mentionable } from '../collab/mentions';
import { createCollabSession, type CollabSession } from '../collab/session';
import { stagePin, stagePlace, type StagePlace } from './stagePins';

/** How often comments are read again while they are shown: a prototype has no live connection. */
const READ_MS = 10_000;
/** How far the pointer goes before a press draws an area, in pixels. */
const DRAG_PX = 4;
const CARD = 300;

/** What a prototype needs to have comments; given for a shared file, once what its link opens is known. */
export interface CommentsAccess {
  docId: string;
  api: EvoraApi;
  /** Someone whose link opens only the prototype: the server gives them the threads they take part in. */
  prototypeOnly: boolean;
  /** The frame the link names. */
  start?: string;
}

interface StageCommentsOptions {
  access: CommentsAccess | undefined;
  /** The file as it was opened. */
  doc: Document;
  player: Player | null;
  canvas: RefObject<HTMLCanvasElement | null>;
  /** The screen's own element, which pins and cards are laid over. */
  root: RefObject<HTMLDivElement | null>;
  /** What the stage scrolls in, when it can be bigger than the window. */
  viewport?: RefObject<HTMLElement | null>;
  scale: RefObject<number>;
  /** Nothing of the screen is seen at the moment (a slide show blanked or at its end). */
  covered?: boolean;
}

export interface StageComments {
  /** Comments are on: clicks and keys are not for the prototype. */
  on: boolean;
  toggle: () => void;
  /** The button for the bar; null where there are no comments. */
  button: ReactNode;
  /** Goes last in the stage: takes the clicks, so that nothing is pressed under it. */
  surface: ReactNode;
  /** Goes last in the root: the pins, and the open comment. */
  layer: ReactNode;
  /** For a key pressed: whether it was for the comments. */
  onKey: (event: KeyboardEvent) => boolean;
  /** Starts a comment on something the screen reader reads. */
  commentOn: (item: ReadItem) => void;
}

/**
 * Comments in a prototype and a slide show: the same threads as on the
 * canvas, on the layers of the screen that is shown. They are switched on in
 * the bar or with C; then a click or an area drawn starts one, and the
 * prototype's interactions wait.
 */
export function useStageComments({ access, doc, player, canvas, root, viewport, scale, covered = false }: StageCommentsOptions): StageComments {
  const [wanted, setWanted] = useState(false);
  const session = useMemo(
    () => (access ? createCollabSession({ docId: access.docId, api: access.api, start: access.prototypeOnly ? access.start : undefined, signedIn: () => !access.prototypeOnly && getAccount() !== null }) : null),
    [access],
  );
  const on = wanted && session !== null && player !== null;

  useEffect(() => {
    if (!on || !session) return;
    void session.refresh();
    const again = (): void => void session.refreshThreads().catch(() => undefined);
    const timer = setInterval(again, READ_MS);
    window.addEventListener('focus', again);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', again);
    };
  }, [on, session]);

  const toggle = useCallback(() => {
    if (!session) return;
    player?.pointerLeave();
    session.store.setState({ draft: null, openThreadId: null });
    setWanted((now) => !now);
  }, [session, player]);

  const onKey = (event: KeyboardEvent): boolean => {
    if (!on || !session) return false;
    if (event.key === 'Escape') {
      event.preventDefault();
      const { draft, openThreadId } = session.store.getState();
      if (draft || openThreadId) session.store.setState({ draft: null, openThreadId: null });
      else setWanted(false);
      return true;
    }
    return event.target instanceof HTMLElement && event.target.closest('[data-stage-comments="layer"]') !== null;
  };

  const start = (where: Point | Rect): void => {
    if (player && session) session.setDraft(stagePin(doc, player.stage(), player.screenId, where));
  };

  const shown = on && !covered;
  return {
    on,
    toggle,
    onKey,
    commentOn: (item) => start({ x: item.box.x, y: item.box.y }),
    button: session && (
      <button type="button" className="ev-button !h-7 flex-none !gap-1 !pl-2 !pr-2.5" aria-pressed={on} title={on ? 'Hide comments (C)' : 'Show comments and add them (C)'} onClick={toggle}>
        <Icon name="comment" size={14} />
        Comments
      </button>
    ),
    surface: shown && player ? <Surface player={player} scale={scale} onStart={start} /> : null,
    layer: shown && player && session && access ? <PinLayer session={session} access={access} doc={doc} player={player} canvas={canvas} root={root} viewport={viewport} scale={scale} onHide={toggle} /> : null,
  };
}

/** Lies over the stage while comments are on: a click starts a comment there, a drag one on an area; the wheel still scrolls. */
function Surface({ player, scale, onStart }: { player: Player; scale: RefObject<number>; onStart: (where: Point | Rect) => void }) {
  const press = useRef<{ id: number; from: Point; area: Rect | null } | null>(null);
  const [band, setBand] = useState<Rect | null>(null);
  /** In pixels from the surface's corner. */
  const at = (event: { clientX: number; clientY: number; currentTarget: HTMLElement }): Point => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const drop = (): void => {
    press.current = null;
    setBand(null);
  };
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Add a comment in the middle of the screen"
      data-stage-comments="surface"
      className="absolute inset-0 touch-none outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ev-accent)]"
      style={{ cursor: COMMENT_CURSOR }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        onStart({ x: player.size.width / 2, y: player.size.height / 2 });
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
        if (event.button !== 0) return;
        // The field of the comment about to be written takes the focus, not the stage.
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        press.current = { id: event.pointerId, from: at(event), area: null };
      }}
      onPointerMove={(event) => {
        const down = press.current;
        if (down?.id !== event.pointerId) return;
        const now = at(event);
        if (!down.area && Math.hypot(now.x - down.from.x, now.y - down.from.y) < DRAG_PX) return;
        const box = event.currentTarget.getBoundingClientRect();
        // An area ends where the screen does.
        down.area = rectOf(down.from, { x: Math.min(box.width, Math.max(0, now.x)), y: Math.min(box.height, Math.max(0, now.y)) });
        setBand(down.area);
      }}
      onPointerUp={(event) => {
        const down = press.current;
        if (down?.id !== event.pointerId) return;
        drop();
        const by = scale.current;
        const { area, from } = down;
        onStart(area && area.width >= 1 && area.height >= 1 ? { x: area.x / by, y: area.y / by, width: area.width / by, height: area.height / by } : { x: from.x / by, y: from.y / by });
      }}
      onPointerCancel={drop}
      onClick={(event) => event.stopPropagation()}
      onWheel={(event) => {
        const by = scale.current;
        const point = at(event);
        player.wheel({ x: point.x / by, y: point.y / by }, event.deltaX / by, event.deltaY / by);
      }}
    >
      {band && <CommentArea rect={band} zoom={1} />}
    </div>
  );
}

/** Where things are now: the stage, and the canvas it is painted on within the root, in pixels. */
interface View {
  stage: Document;
  screen: { width: number; height: number };
  left: number;
  top: number;
  scale: number;
  /** What of the root the stage is seen in. */
  seen: Rect;
  size: { width: number; height: number };
}

const sameView = (a: View | null, b: View): boolean =>
  a !== null && a.stage === b.stage && a.left === b.left && a.top === b.top && a.scale === b.scale && a.size.width === b.size.width && a.size.height === b.size.height && a.seen.x === b.seen.x && a.seen.y === b.seen.y && a.seen.width === b.seen.width && a.seen.height === b.seen.height;

interface PinLayerProps extends Required<Pick<StageCommentsOptions, 'doc' | 'canvas' | 'root' | 'scale'>> {
  session: CollabSession;
  access: CommentsAccess;
  player: Player;
  viewport: StageCommentsOptions['viewport'];
  onHide: () => void;
}

function PinLayer({ session, access, doc, player, canvas, root, viewport, scale, onHide }: PinLayerProps) {
  const threads = useStore(session.store, (s) => s.threads);
  const openId = useStore(session.store, (s) => s.openThreadId);
  const draft = useStore(session.store, (s) => s.draft);
  const role = useStore(session.store, (s) => s.role);
  const members = useStore(session.store, (s) => s.members);
  const reads = useStore(session.store, (s) => s.reads);
  const failed = useStore(session.store, (s) => s.threadsError);
  const account = useAccount();
  const guest = useGuest();
  const meId = account?.user.id ?? guest?.guest.id ?? null;
  const [view, setView] = useState<View | null>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const layer = useRef<HTMLDivElement>(null);

  // The screen may scroll, move and change at any moment: looked at every frame, drawn again when something is elsewhere.
  useEffect(() => {
    let frame = 0;
    const look = (): void => {
      frame = requestAnimationFrame(look);
      const outer = root.current?.getBoundingClientRect();
      const inner = canvas.current?.getBoundingClientRect();
      if (!outer || !inner) return;
      const seen = viewport?.current?.getBoundingClientRect() ?? outer;
      const next: View = {
        stage: player.stage(),
        screen: player.size,
        left: inner.left - outer.left,
        top: inner.top - outer.top,
        scale: scale.current,
        seen: { x: seen.left - outer.left, y: seen.top - outer.top, width: seen.width, height: seen.height },
        size: { width: outer.width, height: outer.height },
      };
      setView((now) => (sameView(now, next) ? now : next));
    };
    look();
    return () => cancelAnimationFrame(frame);
  }, [player, canvas, root, viewport, scale]);

  // A thread that closes gives the focus back to its pin, or to the stage.
  const opener = useRef<string | null>(null);
  const busy = openId !== null || draft !== null;
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy && (document.activeElement === document.body || document.activeElement === null)) {
      const pins = [...(layer.current?.querySelectorAll<HTMLElement>('[data-thread]') ?? [])];
      const back = pins.find((pin) => pin.dataset.thread === opener.current) ?? root.current?.querySelector<HTMLElement>('[data-stage-comments="surface"]');
      back?.focus({ preventScroll: true });
    }
    wasBusy.current = busy;
  }, [busy, root]);

  const people = useMemo<Mentionable[]>(() => members.filter((member) => member.user.id !== meId).map(({ user }) => ({ id: user.id, name: user.name, email: user.email })), [members, meId]);

  const place = (thread: Parameters<typeof stagePlace>[3]): StagePlace | null => {
    if (!view) return null;
    const found = stagePlace(doc, view.stage, view.screen, thread);
    if (!found) return null;
    const { left, top, scale: by, seen } = view;
    const area = found.area && { x: left + found.area.x * by, y: top + found.area.y * by, width: found.area.width * by, height: found.area.height * by };
    const x = left + found.x * by;
    const y = top + found.y * by;
    // The stage itself may be scrolled in the window, at its actual size.
    return x < seen.x - 1 || y < seen.y - 1 || x > seen.x + seen.width + 1 || y > seen.y + seen.height + 1 ? null : { x, y, area };
  };
  const placed = Object.values(threads)
    .filter((thread) => (!thread.resolved || thread.id === openId) && thread.comments.length > 0)
    .flatMap((thread) => {
      const at = place(thread);
      return at ? [{ thread, at }] : [];
    })
    // Tab goes over them as they are read.
    .sort((a, b) => Math.round((a.at.y - b.at.y) / 24) || a.at.x - b.at.x);
  const open = placed.find((entry) => entry.thread.id === openId);
  const writing = draft && place(draft);
  const size = view?.size ?? { width: 0, height: 0 };
  // The pin is inside its area's top left corner when there is no room above the screen for it.
  const pinTop = (at: StagePlace): number => Math.max(0, at.y - 28);

  return (
    <div ref={layer} data-stage-comments="layer" role="group" aria-label="Comments on this screen" className="pointer-events-none absolute inset-0 z-30 overflow-hidden text-left">
      {placed.map(({ thread, at }) => at.area && (thread.id === openId || thread.id === pointed) && <CommentArea key={thread.id} rect={at.area} zoom={1} />)}
      {placed.map(({ thread, at }) => (
        <Pin
          key={thread.id}
          thread={thread}
          left={Math.min(at.x, size.width - 28)}
          top={pinTop(at)}
          open={thread.id === openId}
          unread={isUnread(thread, reads[thread.id], meId)}
          onPoint={(on) => setPointed((id) => (on ? thread.id : id === thread.id ? null : id))}
          onOpen={() => {
            opener.current = thread.id;
            session.openThread(thread.id === openId ? null : thread.id);
          }}
        />
      ))}
      {open && (
        <div className="ev-popover pointer-events-auto absolute" style={{ width: CARD, ...besideComment(open.at, open.at.area, size, CARD) }} role="dialog" aria-label="Comment thread">
          <ThreadView
            thread={open.thread}
            meId={meId}
            moderate={role === 'owner' || role === 'editor'}
            people={people}
            onClose={() => session.openThread(null)}
            onReply={(body) => session.reply(open.thread.id, body)}
            onResolve={(resolved) => session.setResolved(open.thread.id, resolved)}
            onDelete={() => session.deleteThread(open.thread.id)}
            onEdit={(comment, body) => session.editComment(comment.id, body)}
            onDeleteComment={(comment) => session.deleteComment(open.thread.id, comment.id)}
            onReact={(comment, emoji) => session.react(comment.id, emoji)}
            onCopyLink={access.prototypeOnly ? undefined : () => copyCommentLink(access.docId, open.thread.id)}
          />
        </div>
      )}
      {draft && writing && (
        <>
          {areaOf(draft) && writing.area && <CommentArea rect={writing.area} zoom={1} />}
          <span aria-hidden="true" className="absolute h-7 w-7 shadow-[var(--ev-shadow-pop)]" style={{ left: writing.x, top: pinTop(writing), borderRadius: '14px 14px 14px 2px', background: 'var(--ev-accent)' }} />
          <div className="ev-popover pointer-events-auto absolute p-2.5" style={{ width: CARD, ...besideComment(writing, writing.area, size, CARD) }} role="dialog" aria-label="New comment">
            <CommentComposer
              key={`${draft.nodeId}:${draft.x}:${draft.y}`}
              people={people}
              label="Comment"
              placeholder="Add a comment"
              submitLabel="Post comment"
              autoFocus
              onCancel={() => session.setDraft(null)}
              onSubmit={async (body) => {
                opener.current = (await session.postThread(draft, body)).id;
              }}
            />
          </div>
        </>
      )}
      <div className="ev-popover pointer-events-auto absolute flex -translate-x-1/2 items-center gap-2 py-1 pl-3 pr-1 text-[11.5px]" style={{ left: '50%', top: (view?.seen.y ?? 0) + 8 }}>
        <span role={failed ? 'alert' : 'status'} className={failed ? 'text-danger' : 'text-dim'}>
          {failed ?? `Click the screen, or drag over an area, to comment.${access.prototypeOnly ? ' You see the comments you take part in.' : ''}`}
        </span>
        <button type="button" className="ev-button !h-6 !px-2 text-[11px]" onClick={onHide}>
          Done
        </button>
      </div>
    </div>
  );
}

interface PinProps {
  thread: Thread;
  left: number;
  top: number;
  open: boolean;
  unread: boolean;
  onPoint: (on: boolean) => void;
  onOpen: () => void;
}

function Pin({ thread, left, top, open, unread, onPoint, onOpen }: PinProps) {
  const first = thread.comments[0];
  if (!first) return null;
  const words = plainBody(first.body);
  return (
    <button
      type="button"
      data-thread={thread.id}
      className="pointer-events-auto absolute flex h-7 w-7 items-center justify-center border-0 p-0.5 shadow-[var(--ev-shadow-pop)] transition-transform duration-100 hover:scale-110"
      style={{ left, top, borderRadius: '14px 14px 14px 2px', background: thread.resolved ? 'var(--ev-field-strong)' : open ? 'var(--ev-accent)' : 'var(--ev-elevated)', outline: unread && !open ? '2px solid var(--ev-accent)' : undefined }}
      aria-label={`Comment by ${first.author.name}${unread ? ' (unread)' : ''}: ${words}`}
      aria-description={areaOf(thread) ? 'On an area' : undefined}
      aria-expanded={open}
      title={`${first.author.name}: ${words.slice(0, 120)}`}
      onPointerEnter={() => onPoint(true)}
      onPointerLeave={() => onPoint(false)}
      onFocus={() => onPoint(true)}
      onBlur={() => onPoint(false)}
      onClick={onOpen}
    >
      <PinFace thread={thread} />
    </button>
  );
}
