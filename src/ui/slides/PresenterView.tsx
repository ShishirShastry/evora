import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { settlePolls, adjacentSlide, settleSlideNumbers, shownSlides, slideNumber, slideSteps, slideOf, type Document, type NodeId } from '../../core';
import { dateLocale } from '../../i18n/translate';
import { ImageCache } from '../../engine/images/imageCache';
import type { StoredAsset } from '../../persistence/storage';
import { Icon } from '../components/Icon';
import { PresenterPolls, useLivePolls, useShowPolls } from './PollViews';
import { createShowKeys, keyIsForControl, showChannelName, type ShowCommand, type ShowMessage, type ShowState } from './showControl';
import { SlidePicture } from './SlidePicture';

/** How wide a slide can be drawn in a box, so that it fits its height too. */
function useFit(ratio: number): [RefObject<HTMLDivElement | null>, number] {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setRoom({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [box, Math.floor(Math.min(room.width, room.height * ratio))];
}

const ratioOf = (doc: Document, id: NodeId | undefined): number => {
  const slide = slideOf(doc, id);
  return slide && slide.height > 0 ? slide.width / slide.height : 16 / 9;
};

/** "4:05", or "1:04:05" past an hour. */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const two = (value: number): string => String(value).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds % 60)}` : `${minutes}:${two(seconds % 60)}`;
}

/**
 * The presenter's own window beside a slide show: the slide showing, the next
 * one, the speaker notes, a timer and every slide to jump to. It follows the
 * show, and steers it: whatever is pressed here happens there.
 */
export function PresenterView({ doc: opened, pageId, session, loadAsset, sharedId }: { doc: Document; pageId: NodeId; session: string; /** The shared file, whose polls are live; null for a file on this device. */ sharedId: string | null; loadAsset: (hash: string) => Promise<StoredAsset | null> }) {
  const still = useMemo(() => settlePolls(settleSlideNumbers(opened)), [opened]);
  const polls = useShowPolls(sharedId, still);
  const doc = useLivePolls(still, polls);
  const deck = useMemo(() => shownSlides(doc, pageId), [doc, pageId]);
  const images = useMemo(() => new ImageCache(loadAsset), [loadAsset]);
  const [show, setShow] = useState<ShowState | null>(null);
  const [closed, setClosed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  /** The timer: counting since `from`, or stopped at `at`. */
  const [timer, setTimer] = useState<{ from: number; at: number | null } | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const strip = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const opened = new BroadcastChannel(showChannelName(session));
    channel.current = opened;
    let heard = false;
    opened.onmessage = (event: MessageEvent<ShowMessage>) => {
      if (event.data.type === 'state') {
        const { state } = event.data;
        heard = true;
        setClosed(false);
        setShow(state);
        setTimer((current) => current ?? { from: state.startedAt, at: null });
      } else if (event.data.type === 'bye') setClosed(true);
    };
    opened.postMessage({ type: 'hello' } satisfies ShowMessage);
    // Opened from an old address, with no show to follow.
    const alone = setTimeout(() => !heard && setClosed(true), 2000);
    return () => {
      clearTimeout(alone);
      opened.close();
      channel.current = null;
    };
  }, [session]);

  const send = useCallback((command: ShowCommand): void => channel.current?.postMessage({ type: 'command', command } satisfies ShowMessage), []);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    const read = createShowKeys();
    const onKey = (event: KeyboardEvent): void => {
      if (keyIsForControl(event)) return;
      const command = read(event);
      // Full screen and leaving are the show's own window's.
      if (!command || command.do === 'leave' || command.do === 'full-screen') return;
      event.preventDefault();
      send(command);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [send]);

  useEffect(() => {
    document.title = `${doc.name} – Presenter view`;
  }, [doc.name]);

  const current = show?.slideId;
  const step = show?.step ?? 0;
  const steps = useMemo(() => (current === undefined ? 0 : slideSteps(doc, current).length), [doc, current]);
  // What the next press brings: another part of this slide, or the next slide before any of its parts.
  const more = current !== undefined && !show?.ended && step < steps;
  const next = current === undefined || show?.ended ? null : more ? slideOf(doc, current) : adjacentSlide(doc, pageId, current, 1);
  const [mainBox, mainWidth] = useFit(ratioOf(doc, current));
  const [nextBox, nextWidth] = useFit(ratioOf(doc, next?.id));
  useEffect(() => {
    if (current !== undefined) strip.current?.querySelector(`[data-slide="${current}"]`)?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [current]);

  const notes = slideOf(doc, current)?.slideNotes ?? '';
  const number = current === undefined ? 1 : slideNumber(doc, pageId, current);
  const elapsed = timer ? (timer.at ?? now) - timer.from : 0;

  return (
    <main className="flex h-full flex-col gap-3 bg-bg p-3">
      <header className="flex flex-none items-center gap-3">
        <span className="min-w-0 flex-1 truncate font-semibold text-ink">{doc.name}</span>
        <span role="timer" aria-label="Time since the start" className="text-[20px] font-semibold tabular-nums text-ink">
          {formatElapsed(elapsed)}
        </span>
        <button type="button" className="ev-button" disabled={!timer} onClick={() => timer && setTimer(timer.at === null ? { ...timer, at: Date.now() } : { from: timer.from + Date.now() - timer.at, at: null })}>
          {timer && timer.at !== null ? 'Resume timer' : 'Pause timer'}
        </button>
        <button type="button" className="ev-button" disabled={!timer} onClick={() => setTimer({ from: Date.now(), at: timer && timer.at !== null ? Date.now() : null })}>
          Reset timer
        </button>
        <span aria-label="Time now" className="tabular-nums text-dim">
          {new Date(now).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })}
        </span>
      </header>
      {closed && (
        <div role="alert" className="ev-panel flex flex-none items-center gap-3 px-3 py-2">
          <span className="flex-1">The slide show is closed.</span>
          <button type="button" className="ev-button" onClick={() => window.close()}>
            Close this window
          </button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 gap-3">
        <section aria-label="Current slide" className="flex min-w-0 flex-[3] flex-col gap-2">
          <div ref={mainBox} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg bg-black">
            {current !== undefined && mainWidth > 0 && (
              <div className={show?.ended || show?.blank ? 'opacity-30' : ''}>
                <SlidePicture doc={doc} id={current} width={mainWidth} images={images} step={step} label={doc.nodes[current]?.name} />
              </div>
            )}
            {(show?.ended || show?.blank) && <p className="absolute m-0 rounded-md bg-black/70 px-3 py-1.5 text-white">{show.ended ? 'End of the slide show' : 'The screen is black'}</p>}
          </div>
          <div className="flex flex-none items-center justify-center gap-2">
            <button type="button" className="ev-button !gap-1" disabled={closed} onClick={() => send({ do: 'previous' })}>
              <Icon name="chevronLeft" />
              Previous
            </button>
            <span role="status" aria-label="Slide number" className="min-w-[96px] text-center tabular-nums text-ink">
              Slide {number} of {deck.length}
            </span>
            {steps > 0 && (
              <span role="status" aria-label="Step" className="tabular-nums text-dim">
                Step {step} of {steps}
              </span>
            )}
            <button type="button" className="ev-button ev-button-primary !gap-1" disabled={closed} onClick={() => send({ do: 'next' })}>
              Next
              <Icon name="chevronRight" />
            </button>
            <button type="button" className="ev-button" aria-pressed={show?.blank === true} disabled={closed} title="Make the screen black, or show the slide again (B)" onClick={() => send({ do: 'blank' })}>
              Black screen
            </button>
          </div>
          <PresenterPolls doc={doc} slideId={current} polls={polls} />
        </section>
        <div className="flex min-w-0 flex-[2] flex-col gap-3">
          <section aria-label="Next slide" className="flex min-h-0 flex-[2] flex-col gap-1">
            <h2 className="ev-section-title">Next</h2>
            <div ref={nextBox} className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg bg-black/40">
              {next ? nextWidth > 0 && <SlidePicture doc={doc} id={next.id} width={nextWidth} images={images} step={more ? step + 1 : 0} label={next.name} /> : <p className="m-0 text-dim">{show?.ended ? 'The show is over' : 'This is the last slide'}</p>}
            </div>
          </section>
          <section aria-label="Speaker notes" className="ev-panel flex min-h-0 flex-[3] flex-col gap-1 p-3">
            <h2 className="ev-section-title">Notes</h2>
            <p tabIndex={0} className={`m-0 min-h-0 flex-1 select-text overflow-y-auto whitespace-pre-wrap text-[16px] leading-[1.55] outline-none ${notes ? 'text-ink' : 'text-dim'}`}>
              {notes || 'No notes for this slide.'}
            </p>
          </section>
        </div>
      </div>
      <ul ref={strip} aria-label="All slides" className="m-0 flex flex-none list-none gap-2 overflow-x-auto p-0.5">
        {deck.map((slide, index) => (
          <li key={slide.id} data-slide={slide.id} className="flex-none">
            <button
              type="button"
              disabled={closed}
              aria-label={`Go to slide ${index + 1}: ${slide.name}`}
              aria-current={slide.id === current ? 'true' : undefined}
              className={`block overflow-hidden rounded-[4px] border-0 bg-transparent p-0 ring-2 ${slide.id === current ? 'ring-accent' : 'ring-line'}`}
              onClick={() => send({ do: 'slide', id: slide.id })}
            >
              <SlidePicture doc={doc} id={slide.id} width={112} images={images} />
            </button>
          </li>
        ))}
      </ul>
    </main>
  );
}
