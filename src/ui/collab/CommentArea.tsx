import { useEffect, useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { Rect } from '../../core';

/** The Comment tool's pointer: a speech bubble whose tip is the place clicked. */
export const COMMENT_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M2 22V12a10 10 0 1 1 10 10z" fill="#0d99ff" stroke="#fff" stroke-width="1.5"/><path d="M8 12h8M12 8v8" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/></svg>',
)}") 2 22, crosshair`;

/** How long after the last arrow key a moved or resized area is kept, in milliseconds. */
const KEYS_MS = 400;
/** How wide the edge that can be taken hold of is, in pixels. */
const EDGE = 8;
/** The smallest side an area can be resized to, in pixels. */
const LEAST_PX = 8;

interface CommentAreaProps {
  /** Where the area is, in pixels of the layer it is drawn in. */
  rect: Rect;
  /** Pixels for one unit of the page. */
  zoom: number;
  /** Moves and resizes it: called while it goes on, and with `done` at its end. Missing: it is only shown. */
  onEdit?: (rect: Rect, done: boolean) => void;
}

type Hold = { left: boolean; top: boolean; right: boolean; bottom: boolean };
const WHOLE: Hold = { left: true, top: true, right: true, bottom: true };
const CORNERS: { hold: Hold; cursor: string; style: { left: string | number; top: string | number } }[] = [
  { hold: { left: true, top: true, right: false, bottom: false }, cursor: 'nwse-resize', style: { left: -5, top: -5 } },
  { hold: { left: false, top: true, right: true, bottom: false }, cursor: 'nesw-resize', style: { left: 'calc(100% - 5px)', top: -5 } },
  { hold: { left: true, top: false, right: false, bottom: true }, cursor: 'nesw-resize', style: { left: -5, top: 'calc(100% - 5px)' } },
  { hold: { left: false, top: false, right: true, bottom: true }, cursor: 'nwse-resize', style: { left: 'calc(100% - 5px)', top: 'calc(100% - 5px)' } },
];

/** A rectangle with the sides that are held moved by dx and dy; a side stops before it reaches the other. */
export function dragged(rect: Rect, hold: Hold, dx: number, dy: number): Rect {
  const both = (a: boolean, b: boolean, start: number, size: number, by: number): [number, number] => {
    if (a && b) return [start + by, size];
    if (a) return [start + Math.min(by, size - LEAST_PX), Math.max(LEAST_PX, size - by)];
    return b ? [start, Math.max(LEAST_PX, size + by)] : [start, size];
  };
  const [x, width] = both(hold.left, hold.right, rect.x, rect.width, dx);
  const [y, height] = both(hold.top, hold.bottom, rect.y, rect.height, dy);
  return { x, y, width, height };
}

/**
 * The area a comment is about, as a tinted rectangle that lets clicks through.
 * Its edge moves it and its corners resize it, for whoever may edit the
 * comment; from the keyboard, the arrow keys on its two handles do (with
 * Shift, ten at a time).
 */
export function CommentArea({ rect, zoom, onEdit }: CommentAreaProps) {
  /** What the arrow keys made of it that is not kept yet. */
  const typed = useRef<{ rect: Rect; timer: ReturnType<typeof setTimeout> } | null>(null);
  const edit = useRef(onEdit);
  edit.current = onEdit;
  const keep = (): void => {
    const last = typed.current;
    if (!last) return;
    clearTimeout(last.timer);
    typed.current = null;
    edit.current?.(last.rect, true);
  };
  useEffect(() => keep, []);

  const onPointerDown = (hold: Hold) => (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    keep();
    const target = event.currentTarget;
    const from = { x: event.clientX, y: event.clientY };
    let now = rect;
    target.setPointerCapture(event.pointerId);
    const onMove = (move: PointerEvent): void => {
      now = dragged(rect, hold, move.clientX - from.x, move.clientY - from.y);
      edit.current?.(now, false);
    };
    const end = (): void => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', end);
      target.removeEventListener('pointercancel', end);
      if (now !== rect) edit.current?.(now, true);
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
  };
  const onKeyDown = (hold: Hold) => (event: KeyboardEvent<HTMLElement>) => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!by) return;
    event.preventDefault();
    event.stopPropagation();
    const step = (event.shiftKey ? 10 : 1) * zoom;
    const next = dragged(rect, hold, (by[0] as number) * step, (by[1] as number) * step);
    if (typed.current) clearTimeout(typed.current.timer);
    typed.current = { rect: next, timer: setTimeout(keep, KEYS_MS) };
    edit.current?.(next, false);
  };

  const handle = 'pointer-events-auto absolute h-2.5 w-2.5 touch-none rounded-[3px] border border-white bg-accent p-0';
  return (
    <div data-comment-area className="absolute rounded-[3px]" style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height, background: 'color-mix(in srgb, var(--ev-accent) 14%, transparent)', boxShadow: 'inset 0 0 0 1.5px var(--ev-accent)' }}>
      {onEdit && (
        <>
          {[
            { left: -EDGE / 2, right: -EDGE / 2, top: -EDGE / 2, height: EDGE },
            { left: -EDGE / 2, right: -EDGE / 2, bottom: -EDGE / 2, height: EDGE },
            { top: -EDGE / 2, bottom: -EDGE / 2, left: -EDGE / 2, width: EDGE },
            { top: -EDGE / 2, bottom: -EDGE / 2, right: -EDGE / 2, width: EDGE },
          ].map((style, index) => (
            <div key={index} aria-hidden="true" className="pointer-events-auto absolute cursor-move touch-none" style={style} onPointerDown={onPointerDown(WHOLE)} />
          ))}
          <button type="button" aria-label="Move comment area" aria-description="Use the arrow keys, with Shift for bigger steps" className={`${handle} cursor-move !w-5`} style={{ left: 'calc(50% - 10px)', top: -5 }} onPointerDown={onPointerDown(WHOLE)} onKeyDown={onKeyDown(WHOLE)} />
          {CORNERS.map(({ hold, cursor, style }, index) =>
            index === 3 ? (
              <button key={index} type="button" aria-label="Resize comment area" aria-description="Use the arrow keys, with Shift for bigger steps" className={handle} style={{ ...style, cursor }} onPointerDown={onPointerDown(hold)} onKeyDown={onKeyDown(hold)} />
            ) : (
              <div key={index} aria-hidden="true" className={handle} style={{ ...style, cursor }} onPointerDown={onPointerDown(hold)} />
            ),
          )}
        </>
      )}
    </div>
  );
}

/** Where a thread's card goes: beside its pin, and beside its area rather than over it when there is room. */
export function besideComment(pin: { x: number; y: number }, area: Rect | null, size: { width: number; height: number }, card: number): { left: number; top: number } {
  const last = size.width - card - 8;
  let left = pin.x + 22;
  if (area) {
    if (area.x + area.width + 12 <= last) left = area.x + area.width + 12;
    else if (area.x - card - 12 >= 8) left = area.x - card - 12;
    // No room on either side: as little over the area as can be.
    else left = Math.max(left, last);
  }
  return { left: Math.max(8, Math.min(left, last)), top: Math.max(8, Math.min(pin.y - 28, size.height - 200)) };
}
