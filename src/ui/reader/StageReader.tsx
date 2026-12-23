import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { NodeId, Player, ReadItem } from '../../core';
import { getCommand } from '../../state/commands';
import { readerOn, setReader } from '../../state/reader';
import { useReaderOn } from './useReader';

/** How often what is on the stage is looked at again, and how long a stage that keeps moving is let be, in milliseconds. */
const LOOK_MS = 120;
const MOVING_MS = 1000;

interface Reading {
  rootId: NodeId;
  overlay: boolean;
  name: string;
  items: ReadItem[];
}

const read = (player: Player): Reading => {
  const reading = player.reading();
  return { ...reading, name: player.doc.nodes[reading.rootId]?.name ?? '' };
};

/** The shortcut that turns screen reader support on and off, where there is no editor to have it. */
export function useReaderShortcut(): boolean {
  useEffect(() => {
    const keys = getCommand('view.screenReader')?.keys ?? [];
    const onKey = (event: KeyboardEvent): void => {
      if (!keys.some((key) => key.code === event.code) || !(event.ctrlKey || event.metaKey) || !event.altKey || event.shiftKey) return;
      event.preventDefault();
      event.stopPropagation();
      setReader(!readerOn());
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return useReaderOn();
}

/** What the stage's own canvas is given: found by a screen reader while support is off, stood in for by StageReader while it is on. */
export function stageAttributes(reading: boolean): { 'aria-hidden'?: true; tabIndex: number; 'aria-keyshortcuts': string; 'aria-description': string } {
  return {
    ...(reading ? { 'aria-hidden': true as const } : {}),
    tabIndex: reading ? -1 : 0,
    'aria-keyshortcuts': 'Control+Alt+Z',
    'aria-description': 'Press Ctrl+Alt+Z to turn on screen reader support, which lets the screen be read and its buttons be reached with Tab',
  };
}

/**
 * A prototype's screen or a slide for a screen reader and the keyboard: its
 * texts, headings and named pictures in reading order, and a real button for
 * everything that can be pressed, laid over the stage and not drawn, but for
 * the ring of the one with the focus. While an overlay is open, that is all
 * there is, as a dialog; when it closes, the focus goes back.
 */
export function StageReader({ player, scale, onPress, instead }: { player: Player; scale: number; onPress?: (item: ReadItem) => void; instead?: (item: ReadItem) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [reading, setReading] = useState<Reading>(() => read(player));
  /** What had the focus on the screen, and on each overlay, for coming back to it. */
  const places = useRef(new Map<NodeId, NodeId>());
  const hadFocus = box.current?.contains(document.activeElement) ?? false;

  useEffect(() => {
    let last: unknown = null;
    let lookedAt = -Infinity;
    let known = '';
    const look = (): void => {
      // A stage that moves is looked at when it is there, or once a second when it never is.
      if (player.busy && performance.now() - lookedAt < MOVING_MS) return;
      const stage = player.stage();
      if (stage === last) return;
      last = stage;
      lookedAt = performance.now();
      const next = read(player);
      const text = JSON.stringify(next);
      if (text === known) return;
      known = text;
      setReading(next);
    };
    look();
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [player]);

  // The focus follows the screen: into an overlay that opens, back to what opened it, to the start of another screen.
  const shown = useRef(reading.rootId);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const changed = shown.current !== reading.rootId;
    shown.current = reading.rootId;
    if (!hadFocus || (!changed && element.contains(document.activeElement))) return;
    const before = places.current.get(reading.rootId);
    const buttons = [...element.querySelectorAll<HTMLElement>('button')];
    (buttons.find((button) => button.dataset.stageItem === before) ?? (reading.overlay ? buttons[0] : undefined) ?? element).focus({ preventScroll: true });
  });

  // From the canvas, which is hidden from the keyboard now, and when support is turned on.
  useEffect(() => {
    if (document.activeElement === document.body || document.activeElement instanceof HTMLCanvasElement) box.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div
      ref={box}
      role={reading.overlay ? 'dialog' : 'group'}
      aria-modal={reading.overlay ? true : undefined}
      aria-label={reading.name}
      tabIndex={-1}
      data-stage-reader
      className="pointer-events-none absolute inset-0 overflow-hidden outline-none"
    >
      {reading.items.map((item) => {
        const style = { left: item.box.x * scale - 3, top: item.box.y * scale - 3, width: item.box.width * scale + 6, height: item.box.height * scale + 6 };
        const key = `${item.kind === 'BUTTON' || item.kind === 'LINK' ? 'press' : 'read'}:${item.id}`;
        if (item.kind === 'TEXT') return <p key={key} className="sr-only">{item.text}</p>;
        if (item.kind === 'HEADING') return <div key={key} role="heading" aria-level={item.level} className="sr-only">{item.text}</div>;
        if (item.kind === 'IMAGE') return <div key={key} role="img" aria-label={item.text} className="sr-only" />;
        return (
          <button
            key={key}
            type="button"
            role={item.kind === 'LINK' ? 'link' : undefined}
            aria-label={item.text}
            data-stage-item={item.id}
            className="ev-mirror-focus border-0 bg-transparent p-0"
            style={style}
            onFocus={(event) => {
              places.current.set(reading.rootId, item.id);
              const parent = event.currentTarget.parentElement;
              if (parent) parent.scrollLeft = parent.scrollTop = 0;
              // One scrolled out of view, in the screen or in a list on it, is scrolled to.
              if (event.currentTarget.matches(':focus-visible')) player.reveal(item.id);
            }}
            onClick={(event) => {
              event.stopPropagation();
              places.current.set(reading.rootId, item.id);
              // Comments are on: it is commented on rather than pressed.
              if (instead) {
                instead(item);
                return;
              }
              onPress?.(item);
              player.activate(item.id);
            }}
          />
        );
      })}
    </div>
  );
}

/** Whether a key pressed on something of the stage's reader is for the prototype: all but those that press a button, unless it is typing. */
export function keyForStage(event: KeyboardEvent, player: Player | null): boolean {
  if (!(event.target instanceof HTMLElement) || event.target.closest('[data-stage-reader]') === null) return false;
  return player?.input != null || (event.key !== 'Enter' && event.key !== ' ');
}
