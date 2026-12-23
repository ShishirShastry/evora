import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { linkOrigin } from '../../collab/endpoint';
import { pollsOn, settlePolls, adjacentSlide, approximateMeasurer, createId, Player, settleSlideNumbers, shownSlides, slideNumber, slideOf, STAGE_ID, StepProgress, type Document, type NodeId, type Transition } from '../../core';
import { ImageCache } from '../../engine/images/imageCache';
import { MediaPlayback, type VideoControlState } from '../../engine/media/playback';
import { renderBudget } from '../../engine/perf/budget';
import { hasAnimatedFills, renderScene } from '../../engine/render/scene';
import { getBrowserMeasurer } from '../../engine/text/measure';
import { Icon } from '../components/Icon';
import { copyPrototypeLink, planPrototypeLink, presentOptions } from '../prototype/links';
import { codeOnStage, PrototypeCode, samePlaces, type StageCode } from '../prototype/PrototypeCode';
import type { PresentationProps } from '../prototype/PrototypeScreen';
import { useStageComments } from '../prototype/StageComments';
import { SoundButton, usePresentedSound } from '../prototype/SoundButton';
import { sameControls, VideoControls } from '../prototype/VideoControls';
import { changedLayers, pollsOnStage, PollRunButtons, PollStage, samePollPlaces, useLivePolls, useShowPolls, type PollPlace } from './PollViews';
import { keyForStage, stageAttributes, StageReader, useReaderShortcut } from '../reader/StageReader';
import { createShowKeys, keyIsForControl, presenterAddress, showChannelName, type ShowCommand, type ShowMessage, type ShowState } from './showControl';

/** How long the controls and the pointer stay after the pointer last moved. */
const CONTROLS_MS = 2500;
/** How far the pointer may slip between press and release for it to be a click still. */
const CLICK_SLIP = 6;

const opensOutside = (url: string): boolean => /^(https?:\/\/|mailto:)/i.test(url);

/**
 * A slide show: the slides of a page one after another, each filling the
 * window, with the transition of the slide being left. The slides are played
 * by the prototype player, so interactions, motion and videos on them work; a
 * click that finds nothing to do goes to the next slide.
 */
export function SlideShow({ loadAsset, doc: opened, pageId, startId, onExit, exitLabel, target, offline = false, comments: access }: PresentationProps & { pageId: NodeId }) {
  const doc = useMemo(() => settlePolls(settleSlideNumbers(opened)), [opened]);
  const deck = useMemo(() => shownSlides(doc, pageId), [doc, pageId]);
  const start = slideOf(doc, startId)?.id ?? deck[0]?.id ?? null;
  const options = useMemo(() => presentOptions(window.location.hash), []);
  const images = useMemo(() => new ImageCache(loadAsset), [loadAsset]);
  const media = useMemo(() => new MediaPlayback({ images, load: loadAsset }), [images, loadAsset]);
  useEffect(() => () => media.dispose(), [media]);
  const measurer = useMemo(() => getBrowserMeasurer() ?? undefined, []);
  const player = useMemo(() => {
    if (start === null) return null;
    const made = new Player({ doc, startId: start, measurer: measurer ?? approximateMeasurer, viewport: null });
    made.advance(performance.now());
    made.restart();
    return made;
  }, [doc, start, measurer]);

  const sound = usePresentedSound(doc, loadAsset);
  const soundRef = useRef(sound);
  soundRef.current = sound;

  // The parts of the slides that appear one by one. A slide shown from its start has none of them yet.
  const steps = useMemo(() => {
    const made = new StepProgress(doc);
    if (start !== null) made.set(start, 0);
    return made;
  }, [doc, start]);
  /** How many of the current slide's have come; `steps` is what counts, this is for drawing. */
  const [step, setStep] = useState(0);

  // The polls: their results are laid over the slides as they come in, without starting the slide again.
  const polls = useShowPolls(target.kind === 'shared' ? target.docId : null, doc);
  const live = useLivePolls(doc, polls);
  const [pollPlaces, setPollPlaces] = useState<PollPlace[]>([]);
  useEffect(() => player?.setLook(changedLayers(doc, live)), [player, doc, live]);

  /** The slide showing. A link on a slide may lead to a frame that is no slide: the show goes on from the slide it was on. */
  const [slideId, setSlideId] = useState<NodeId | null>(start);
  const [ended, setEnded] = useState(false);
  const [blank, setBlank] = useState(false);
  const [size, setSize] = useState(() => player?.size ?? { width: 1, height: 1 });
  const [room, setRoom] = useState({ width: 1, height: 1 });
  const [videoControls, setVideoControls] = useState<VideoControlState[]>([]);
  const [codeLayers, setCodeLayers] = useState<StageCode[]>([]);
  const [fullScreen, setFullScreen] = useState(false);
  const [awake, setAwake] = useState(true);
  const [notice, setNotice] = useState<{ text: string; share?: () => void } | null>(null);
  const [session] = useState(createId);
  const [startedAt] = useState(() => Date.now());

  const reading = useReaderShortcut();
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scale = Math.min(room.width / size.width, room.height / size.height);
  // The loop below works out the scale itself, from the size of what it paints: the screen may have changed since React last drew.
  const scaleRef = useRef(scale);
  const comments = useStageComments({ access: options.hideUi ? undefined : access, doc, player, canvas, root, scale: scaleRef, covered: ended || blank });
  const commentsRef = useRef(comments);
  commentsRef.current = comments;
  const roomRef = useRef(room);
  roomRef.current = room;

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const measure = (): void => setRoom({ width: Math.max(1, element.clientWidth), height: Math.max(1, element.clientHeight) });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // ------------------------------------------------------------- steering

  const state = useRef({ slideId, ended, blank });
  state.current = { slideId, ended, blank };

  const run = useCallback(
    (command: ShowCommand): void => {
      const { slideId: current, ended: over, blank: black } = state.current;
      const go = (id: NodeId | undefined, transition?: Transition, complete = false): void => {
        if (id === undefined || !player) return;
        // Known at once, so that a second press before the screen is drawn again goes one further.
        state.current = { slideId: id, ended: false, blank: false };
        setEnded(false);
        setBlank(false);
        setSlideId(id);
        steps.set(id, complete ? steps.total(id) : 0);
        setStep(steps.at(id));
        player.goTo(id, transition);
      };
      if (command.do === 'leave') onExit();
      else if (command.do === 'full-screen') {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void root.current?.requestFullscreen?.().catch(() => undefined);
      } else if (command.do === 'blank') setBlank(!black);
      else if (black && (command.do === 'next' || command.do === 'previous')) setBlank(false);
      else if (command.do === 'next') {
        if (over || current === null) return;
        if (player?.screenId === current && steps.at(current) < steps.total(current)) {
          steps.set(current, steps.at(current) + 1, performance.now());
          setStep(steps.at(current));
          return;
        }
        const next = adjacentSlide(doc, pageId, current, 1);
        // The transition is that of the slide being left, as in the editor's panel.
        if (next) go(next.id, slideOf(doc, current)?.slideTransition);
        else setEnded(true);
      } else if (command.do === 'previous') {
        if (over) setEnded(false);
        else if (current !== null && player?.screenId === current && steps.at(current) > 0) {
          steps.set(current, steps.at(current) - 1);
          setStep(steps.at(current));
        }
        // Back on a slide, everything on it is there, as it was left.
        else if (current !== null) go(player?.screenId === current ? adjacentSlide(doc, pageId, current, -1)?.id : current, undefined, true);
      } else if (command.do === 'first') go(deck[0]?.id);
      else if (command.do === 'last') go(deck[deck.length - 1]?.id);
      else if (command.do === 'number') go(deck[Math.min(command.number, deck.length) - 1]?.id);
      else if (command.do === 'slide') go(command.id);
    },
    [player, doc, pageId, deck, steps, onExit],
  );

  // Keys go to what is on the slide first, then to the show.
  useEffect(() => {
    const read = createShowKeys();
    const onKey = (event: KeyboardEvent): void => {
      if (commentsRef.current.onKey(event)) return;
      if (keyIsForControl(event) && !keyForStage(event, player)) return;
      if (event.key === 'Control' || event.key === 'Alt' || event.key === 'Shift' || event.key === 'Meta' || event.key === 'AltGraph') return;
      const { ended: over, blank: black } = state.current;
      if (!over && !black && !commentsRef.current.on && player?.key(event.key, event)) {
        event.preventDefault();
        return;
      }
      const command = read(event);
      if (!command) {
        if (event.key.toLowerCase() === 'c' && !event.ctrlKey && !event.metaKey && !event.altKey) commentsRef.current.toggle();
        return;
      }
      event.preventDefault();
      run(command);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [player, run]);

  // --------------------------------------------------- the presenter view

  const channel = useRef<BroadcastChannel | null>(null);
  const report = useCallback((): void => {
    const now = state.current;
    if (now.slideId === null) return;
    const message: ShowMessage = { type: 'state', state: { slideId: now.slideId, step: steps.at(now.slideId), ended: now.ended, blank: now.blank, startedAt } satisfies ShowState };
    channel.current?.postMessage(message);
  }, [startedAt, steps]);
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const opened = new BroadcastChannel(showChannelName(session));
    channel.current = opened;
    opened.onmessage = (event: MessageEvent<ShowMessage>) => {
      if (event.data.type === 'hello') report();
      // Leaving and full screen are this window's own.
      else if (event.data.type === 'command' && event.data.command.do !== 'leave' && event.data.command.do !== 'full-screen') runRef.current(event.data.command);
    };
    const bye = (): void => opened.postMessage({ type: 'bye' } satisfies ShowMessage);
    window.addEventListener('pagehide', bye);
    return () => {
      window.removeEventListener('pagehide', bye);
      bye();
      opened.close();
      channel.current = null;
    };
  }, [session, report]);
  useEffect(report, [report, slideId, step, ended, blank]);

  // The notes are not sent to someone who may only watch the prototype, and an embed has no window of its own to open.
  const canPresent = exitLabel === undefined && typeof BroadcastChannel !== 'undefined';
  const openPresenter = (): void => {
    const opened = window.open(presenterAddress(window.location.href, session), `evora-presenter-${session}`, 'popup,width=1100,height=760');
    if (!opened) setNotice({ text: 'The browser blocked the presenter view. Allow this site to open windows, then try again.' });
  };

  // --------------------------------------------------------------- picture

  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext('2d');
    if (!player || !element || !ctx) return;
    let frame = 0;
    let painted: { stage: Document; scale: number; dpr: number } | null = null;
    let screenId = player.screenId;
    const started = performance.now();
    const unsubscribe = images.onChange(() => {
      painted = null;
    });
    // The browser may take a canvas's memory away (the computer slept, say) and give it back empty.
    const repaint = (): void => {
      painted = null;
    };
    element.addEventListener('contextrestored', repaint);
    const tick = (): void => {
      frame = requestAnimationFrame(tick);
      player.advance(performance.now());
      for (const url of player.links.splice(0)) if (opensOutside(url)) window.open(url, '_blank', 'noopener,noreferrer');
      if (player.openHere !== null) {
        const url = player.openHere;
        player.openHere = null;
        if (opensOutside(url)) window.location.assign(url);
      }
      // An interaction on a slide went somewhere.
      if (player.screenId !== screenId) {
        screenId = player.screenId;
        if (slideOf(doc, screenId)?.id === screenId && screenId !== state.current.slideId) {
          setSlideId(screenId);
          steps.set(screenId, 0);
          setStep(0);
        }
      }
      player.setVeil(steps.veil(performance.now()));
      // Nothing is heard of a slide that is not seen.
      soundRef.current.sync(state.current.ended || state.current.blank ? [] : player.sounds().map(({ frameId, motion, elapsed }) => ({ key: frameId, motion, elapsed })));
      const stage = player.stage();
      media.sync(stage);
      for (const command of player.media.splice(0)) media.apply(command);
      for (const { nodeId, event } of media.poll()) player.mediaEvent(nodeId, event);
      const controls = media.controls();
      setVideoControls((current) => (sameControls(current, controls) ? current : controls));
      const shownCode = codeOnStage(stage);
      setCodeLayers((current) => (samePlaces(current, shownCode) ? current : shownCode));
      const shownPolls = pollsOnStage(stage, doc, player.screenId);
      setPollPlaces((current) => (samePollPlaces(current, shownPolls) ? current : shownPolls));
      const now = player.size;
      setSize((current) => (current.width === now.width && current.height === now.height ? current : now));
      const dpr = window.devicePixelRatio || 1;
      const zoom = Math.min(roomRef.current.width / now.width, roomRef.current.height / now.height);
      scaleRef.current = zoom;
      const playing = hasAnimatedFills(stage) && !renderBudget().pauseAnimation;
      if (!playing && !media.animating() && painted && painted.stage === stage && painted.scale === zoom && painted.dpr === dpr) return;
      const width = Math.max(1, Math.round(now.width * zoom));
      const height = Math.max(1, Math.round(now.height * zoom));
      if (element.width !== Math.round(width * dpr) || element.height !== Math.round(height * dpr)) {
        element.width = Math.round(width * dpr);
        element.height = Math.round(height * dpr);
        element.style.width = `${width}px`;
        element.style.height = `${height}px`;
      }
      renderScene(ctx, stage, STAGE_ID, {
        size: { width, height },
        dpr,
        viewport: { x: 0, y: 0, zoom },
        measurer,
        images: media,
        time: playing ? (performance.now() - started) / 1000 : undefined,
        createCanvas: (w, h) => {
          const scratch = document.createElement('canvas');
          scratch.width = w;
          scratch.height = h;
          return scratch;
        },
      });
      painted = { stage, scale: zoom, dpr };
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener('contextrestored', repaint);
      unsubscribe();
    };
  }, [player, images, media, measurer, doc, steps]);

  // -------------------------------------------------------------- controls

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const wake = (): void => {
      setAwake(true);
      clearTimeout(timer);
      timer = setTimeout(() => setAwake(false), CONTROLS_MS);
    };
    wake();
    window.addEventListener('pointermove', wake);
    window.addEventListener('pointerdown', wake);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('pointerdown', wake);
    };
  }, []);

  useEffect(() => {
    const onChange = (): void => setFullScreen(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  useEffect(() => {
    document.title = `${doc.name} – Slide show`;
    return () => {
      document.title = 'Evora';
    };
  }, [doc.name]);

  const copyLink = (): void => {
    const plan = planPrototypeLink({ sharedId: target.kind === 'shared' ? target.docId : null, linkAccess: target.kind === 'shared' ? target.linkAccess : null, startId: slideId, origin: linkOrigin() });
    void copyPrototypeLink(plan, {
      writeText: navigator.clipboard?.writeText ? (text) => navigator.clipboard.writeText(text) : undefined,
      said: (url, audience, copied) => setNotice({ text: `${copied ? 'Link copied' : 'Copy this link'}: ${url} ${audience}` }),
      shareFirst: (reason) => setNotice({ text: reason, share: target.kind === 'local' ? target.onShare : undefined }),
    });
  };

  const at = (event: { clientX: number; clientY: number }): { x: number; y: number } => {
    const box = (canvas.current as HTMLCanvasElement).getBoundingClientRect();
    return { x: (event.clientX - box.left) / scaleRef.current, y: (event.clientY - box.top) / scaleRef.current };
  };
  /** The press under way: where, and whether it already did something on the slide. */
  const press = useRef<{ x: number; y: number; used: boolean } | null>(null);

  if (start === null || !player || slideId === null) {
    return (
      <main className="flex h-full flex-col items-center justify-center gap-4 bg-bg text-center">
        <p className="m-0 text-dim">There is no slide to show: every slide is skipped, or there are none.</p>
        <button type="button" className="ev-button" onClick={onExit}>
          {exitLabel ?? 'Back to the editor'}
        </button>
      </main>
    );
  }

  const number = slideNumber(doc, pageId, slideId);
  const name = doc.nodes[slideId]?.name ?? '';
  const total = steps.total(slideId);
  return (
    <div ref={root} className={`relative flex h-full items-center justify-center overflow-hidden bg-black ${awake || comments.on ? '' : 'cursor-none'}`} onClick={(event) => event.target === event.currentTarget && !comments.on && run({ do: 'next' })}>
      <p role="status" aria-label="Current slide" className="sr-only">
        {ended ? 'End of the slide show' : `Slide ${number} of ${deck.length}: ${name}${total > 0 ? `, step ${step} of ${total}` : ''}`}
      </p>
      <div className="relative flex-none">
        <canvas
          ref={canvas}
          role="application"
          aria-label="Slide show"
          {...stageAttributes(reading)}
          className="block touch-none outline-none"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            const { scene, doc: before } = player;
            player.pointerDown(at(event));
            press.current = { x: event.clientX, y: event.clientY, used: player.scene !== scene || player.doc !== before };
          }}
          onPointerMove={(event) => player.pointerMove(at(event))}
          onPointerUp={(event) => {
            const down = press.current;
            press.current = null;
            if (!down) return;
            const point = at(event);
            const done = player.pointerUp(point);
            const slipped = Math.hypot(event.clientX - down.x, event.clientY - down.y) > CLICK_SLIP;
            const interactive = player.hotspots().some((spot) => point.x >= spot.x && point.x <= spot.x + spot.width && point.y >= spot.y && point.y <= spot.y + spot.height);
            if (!done && !down.used && !slipped && !interactive) run({ do: 'next' });
          }}
          onPointerCancel={() => {
            press.current = null;
          }}
          onPointerLeave={() => player.pointerLeave()}
          onWheel={(event) => player.wheel(at(event), event.deltaX / scaleRef.current, event.deltaY / scaleRef.current)}
        />
        {reading && !blank && !ended && <StageReader player={player} scale={scale} instead={comments.on ? comments.commentOn : undefined} />}
        <PrototypeCode layers={codeLayers} scale={scale} />
        <PollStage places={pollPlaces} doc={doc} polls={polls} scale={scale} onShare={target.kind === 'local' ? target.onShare : undefined} />
        <VideoControls controls={videoControls} scale={scale} onCommand={(command) => media.apply(command)} />
        {comments.surface}
      </div>
      {blank && <div data-blank className="absolute inset-0 bg-black" onClick={() => run({ do: 'next' })} />}
      {ended && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black text-white">
          <p className="m-0 text-[15px]">End of the slide show</p>
          <div className="flex gap-2">
            <button type="button" className="ev-button" onClick={() => run({ do: 'first' })}>
              Start again
            </button>
            <button type="button" className="ev-button" onClick={onExit}>
              {exitLabel ?? 'Back to the editor'}
            </button>
          </div>
        </div>
      )}
      {options.hideUi && <SoundButton sound={sound} floating />}
      {!options.hideUi && (
        <header
          aria-label="Slide show controls"
          className={`ev-dock absolute bottom-4 left-1/2 flex max-w-[calc(100%-24px)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 !p-1.5 transition-opacity focus-within:opacity-100 hover:opacity-100 ${awake ? 'opacity-100' : 'opacity-0'}`}
        >
          <button type="button" className="ev-button !h-7 !px-2.5" onClick={onExit}>
            {exitLabel ?? 'Back to the editor'}
          </button>
          <button type="button" className="ev-icon-button" aria-label="Previous slide" title="Previous slide (Left arrow)" onClick={() => run({ do: 'previous' })}>
            <Icon name="chevronLeft" />
          </button>
          <span className="min-w-[52px] text-center tabular-nums text-ink">
            {number} / {deck.length}
          </span>
          <button type="button" className="ev-icon-button" aria-label="Next slide" title="Next slide (Right arrow)" onClick={() => run({ do: 'next' })}>
            <Icon name="chevronRight" />
          </button>
          <SoundButton sound={sound} />
          {comments.button}
          <PollRunButtons nodes={pollsOn(doc, slideId)} polls={polls} />
          {offline && (
            <span role="status" aria-label="Offline" title="The server cannot be reached, so this may not be the latest version of the file." className="rounded-[6px] bg-hover px-2 py-0.5 text-[11px] text-dim">
              Offline copy
            </span>
          )}
          {canPresent && (
            <button type="button" className="ev-button !h-7 !px-2.5" title="Your notes, the next slide and a timer, in a window of their own" onClick={openPresenter}>
              Presenter view
            </button>
          )}
          <button type="button" className="ev-button !h-7 !px-2.5" onClick={copyLink}>
            Copy link
          </button>
          <button type="button" className="ev-button !h-7 !gap-1 !px-2.5" title={fullScreen ? 'Leave full screen (F)' : 'Full screen (F)'} onClick={() => run({ do: 'full-screen' })}>
            <Icon name="corners" size={14} />
            {fullScreen ? 'Leave full screen' : 'Full screen'}
          </button>
        </header>
      )}
      {comments.layer}
      {notice && (
        <div role="alert" className="ev-popover absolute left-1/2 top-4 flex w-[min(720px,calc(100%-24px))] -translate-x-1/2 items-center gap-2 py-1.5 pl-3 pr-1.5 text-ink">
          <span className="min-w-0 flex-1 select-text break-words leading-[1.4]">{notice.text}</span>
          {notice.share && (
            <button type="button" className="ev-button ev-button-primary flex-none" onClick={notice.share}>
              Share this file…
            </button>
          )}
          <button type="button" className="ev-button flex-none" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
