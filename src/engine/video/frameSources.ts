import {
  DEVICE_SIZES,
  documentAt,
  getDescendantIds,
  getPageIdOf,
  getWorldBounds,
  hasSound,
  isLayer,
  isPage,
  motionTime,
  Player,
  STAGE_ID,
  type Document,
  type MediaCommand,
  type Motion,
  type NodeId,
  type Point,
  type Rect,
  type RGB,
  type Size,
  type TextMeasurer,
} from '../../core';
import { screenSize } from '../../core/prototype/devices';

/**
 * What an animation export paints, frame by frame. Time is the export's own
 * clock (milliseconds from the first frame), never the wall clock, so the
 * same file gives the same frames whatever the computer is doing:
 *
 * - a frame: its Motion timeline sampled at each moment, with shader fills
 *   and videos at that moment (`frameStepper`);
 * - a prototype from a start frame, played by the real `Player`, with clicks
 *   on its interactions made for it one after another (`autoFlowScript`) or
 *   the clicks, keys and scrolls of a session recorded in the viewer
 *   (`RecordedSession`), each given to the player at its moment
 *   (`prototypeStepper`).
 */

/** One thing done in the prototype viewer, `at` milliseconds after recording began; points on the screen, in its units. */
export interface RecordedEvent {
  at: number;
  type: 'move' | 'down' | 'up' | 'leave' | 'wheel' | 'key';
  x?: number;
  y?: number;
  dx?: number;
  dy?: number;
  key?: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
}

export interface RecordedSession {
  version: 1;
  startId: NodeId;
  /** The screen it was recorded on (null: as big as the frame shown). */
  viewport: Size | null;
  /** Milliseconds from the start to when recording stopped. */
  duration: number;
  events: RecordedEvent[];
  /** ISO time. */
  recordedAt: string;
}

export type AnimationSource =
  | { kind: 'FRAME'; frameId: NodeId }
  | { kind: 'PROTOTYPE'; startId: NodeId; hold?: number }
  | { kind: 'SESSION'; session: RecordedSession };

/** What to paint for one moment. */
export interface FrameState {
  doc: Document;
  pageId: NodeId;
  /** Paint only these (a frame and what is in it); undefined: the whole page (the prototype's stage). */
  roots?: NodeId[];
  /** The part of the page shown, in its units. */
  bounds: Rect;
  /** What lies under everything (videos and GIFs have no transparency). */
  background: RGB;
  /** Seconds, for shader fills that play. */
  seconds: number;
  /** The layer the videos and GIFs are under. */
  mediaRoot: NodeId;
  /** Whether videos play by themselves from when they appear (a frame), or only as the prototype says. */
  playAll: boolean;
  /** Video actions the prototype asked for since the last moment. */
  commands: MediaCommand[];
  /** Recent taps, for drawing a mark where the pointer went down: where, and how long ago (ms). */
  taps: { point: Point; age: number }[];
}

/** A timeline with sound that plays: `key` says which playing of it. */
export interface SoundClock {
  key: string;
  motion: Motion;
  /** Milliseconds since it started; negative while it waits. */
  elapsed: number;
}

export interface FrameStepper {
  /** The size of what is shown, in design units. */
  size: Size;
  /** A natural length for the animation (ms). */
  duration: number;
  /** Moves to `time` (ms, never backwards) and says what to paint. */
  step(time: number): FrameState;
  /** The timelines with sound at the moment last stepped to, and how long ago each started (ms). */
  sounds(): SoundClock[];
  /** Hands a video event back to the prototype (its video triggers). */
  mediaEvent?(nodeId: NodeId, event: Parameters<Player['mediaEvent']>[1]): void;
}

/** How many frames `duration` milliseconds make at `fps`: at least one. */
export function frameCount(duration: number, fps: number): number {
  return Math.max(1, Math.round((Math.max(0, duration) * fps) / 1000));
}

/** When frame `index` is shown, in milliseconds. */
export function frameTime(index: number, fps: number): number {
  return (index * 1000) / fps;
}

const WHITE: RGB = { r: 1, g: 1, b: 1 };

function pageBackground(doc: Document, id: NodeId): RGB {
  const pageId = getPageIdOf(doc, id);
  const page = pageId === null ? undefined : doc.nodes[pageId];
  return isPage(page) ? page.backgroundColor : WHITE;
}

/** Whether a frame has anything that moves (a timeline, a shader fill that plays, a video or GIF fill) or is heard. */
export function frameAnimates(doc: Document, frameId: NodeId): { motion: boolean; fills: boolean; sound: boolean } {
  const frame = doc.nodes[frameId];
  const motion = isLayer(frame) && frame.type === 'FRAME' && !!frame.motion && frame.motion.tracks.length > 0;
  const sound = isLayer(frame) && frame.type === 'FRAME' && hasSound(frame.motion);
  let fills = false;
  for (const id of [frameId, ...getDescendantIds(doc, frameId)]) {
    const node = doc.nodes[id];
    if (!isLayer(node)) continue;
    if (node.fills.some((paint) => paint.visible && ((paint.type === 'SHADER' && paint.animated) || (paint.type === 'IMAGE' && (!!paint.video || doc.assets[paint.imageHash]?.mimeType === 'image/gif'))))) {
      fills = true;
      break;
    }
  }
  return { motion, fills, sound };
}

/** A frame over time: its timeline (looping or held at its end, as set), shader fills, videos and GIFs. */
export function frameStepper(doc: Document, frameId: NodeId): FrameStepper {
  const frame = doc.nodes[frameId];
  if (!isLayer(frame)) throw new Error('There is no such layer.');
  const pageId = getPageIdOf(doc, frameId);
  if (pageId === null) throw new Error('The layer is not on a page.');
  const bounds = getWorldBounds(doc, frameId);
  const motion = frame.type === 'FRAME' ? frame.motion : undefined;
  const background = pageBackground(doc, frameId);
  let now = 0;
  return {
    size: { width: bounds.width, height: bounds.height },
    duration: motion ? motion.duration : 3000,
    sounds: () => (motion && hasSound(motion) && !(now >= motion.duration && !motion.loop) ? [{ key: frameId, motion, elapsed: now }] : []),
    step(time) {
      now = time;
      const shown = motion ? documentAt(doc, frameId, motionTime(motion, time)) : doc;
      return { doc: shown, pageId, roots: [frameId], bounds, background, seconds: time / 1000, mediaRoot: frameId, playAll: true, commands: [], taps: [] };
    },
  };
}

/** The screen a prototype plays on: its page's device, or as big as the frame. */
export function prototypeViewport(doc: Document, startId: NodeId): Size | null {
  const pageId = getPageIdOf(doc, startId);
  const page = pageId === null ? undefined : doc.nodes[pageId];
  if (!isPage(page)) return null;
  if (page.prototypeSettings) return screenSize(page.prototypeSettings);
  return page.prototypeDevice === 'NONE' ? null : DEVICE_SIZES[page.prototypeDevice];
}

function dispatch(player: Player, event: RecordedEvent): void {
  const point = { x: event.x ?? 0, y: event.y ?? 0 };
  switch (event.type) {
    case 'move':
      player.pointerMove(point);
      break;
    case 'down':
      player.pointerDown(point);
      break;
    case 'up':
      player.pointerUp(point);
      break;
    case 'leave':
      player.pointerLeave();
      break;
    case 'wheel':
      player.wheel(point, event.dx ?? 0, event.dy ?? 0);
      break;
    case 'key':
      if (event.key) player.key(event.key, { ctrlKey: event.ctrlKey, altKey: event.altKey, shiftKey: event.shiftKey, metaKey: event.metaKey });
      break;
  }
}

function newPlayer(doc: Document, startId: NodeId, measurer: TextMeasurer, viewport: Size | null): Player {
  const player = new Player({ doc, startId, measurer, viewport });
  player.advance(0);
  player.restart();
  return player;
}

const TAP_MS = 450;

/** A prototype played from `startId` with `events` given to it at their moments. */
export function prototypeStepper(doc: Document, startId: NodeId, events: readonly RecordedEvent[], duration: number, measurer: TextMeasurer, viewport: Size | null = prototypeViewport(doc, startId)): FrameStepper {
  const player = newPlayer(doc, startId, measurer, viewport);
  const sorted = [...events].sort((a, b) => a.at - b.at);
  let next = 0;
  const taps: { point: Point; at: number }[] = [];
  const size = player.size;
  return {
    size,
    duration,
    step(time) {
      while (next < sorted.length && (sorted[next] as RecordedEvent).at <= time) {
        const event = sorted[next++] as RecordedEvent;
        player.advance(event.at);
        dispatch(player, event);
        if (event.type === 'down') taps.push({ point: { x: event.x ?? 0, y: event.y ?? 0 }, at: event.at });
      }
      player.advance(time);
      const stage = player.stage();
      const stagePage = stage.nodes[STAGE_ID];
      return {
        doc: stage,
        pageId: STAGE_ID,
        bounds: { x: 0, y: 0, width: player.size.width, height: player.size.height },
        background: isPage(stagePage) ? stagePage.backgroundColor : WHITE,
        seconds: time / 1000,
        mediaRoot: STAGE_ID,
        playAll: false,
        commands: player.media.splice(0),
        taps: taps.filter((tap) => time - tap.at < TAP_MS).map((tap) => ({ point: tap.point, age: time - tap.at })),
      };
    },
    sounds: () => player.sounds().map(({ frameId, motion, elapsed }) => ({ key: frameId, motion, elapsed })),
    mediaEvent(nodeId, event) {
      player.mediaEvent(nodeId, event);
    },
  };
}

const CLICKS = new Set(['ON_CLICK', 'MOUSE_UP', 'MOUSE_DOWN']);

/**
 * A walk through a prototype made for it: on each screen (after its own
 * animations and a pause of `hold` ms), a click on the next interaction
 * not yet used, top layer first, until none is left or `maxSteps` were
 * made. Returns the events and how long the whole walk lasts.
 */
export function autoFlowScript(doc: Document, startId: NodeId, measurer: TextMeasurer, options: { hold?: number; maxSteps?: number; viewport?: Size | null } = {}): { events: RecordedEvent[]; duration: number; steps: number } {
  const hold = options.hold ?? 1200;
  const maxSteps = options.maxSteps ?? 12;
  const viewport = options.viewport === undefined ? prototypeViewport(doc, startId) : options.viewport;
  const player = newPlayer(doc, startId, measurer, viewport);
  const events: RecordedEvent[] = [];
  const used = new Set<string>();
  let time = 0;
  let steps = 0;
  /** Lets what moves come to rest (at most 4 s: a timeline that loops never does), then waits `hold`. */
  const settle = (): void => {
    const until = time + 4000;
    while (player.busy && time < until) {
      time += 50;
      player.advance(time);
    }
    time += hold;
    player.advance(time);
  };
  settle();
  while (steps < maxSteps) {
    const stage = player.stage();
    const top = player.overlays.length > 0 ? (player.overlays[player.overlays.length - 1] as NodeId) : player.screenId;
    let clicked = false;
    for (const id of [top, ...getDescendantIds(stage, top)]) {
      const node = stage.nodes[id];
      if (!isLayer(node) || !node.visible) continue;
      const reaction = player.reactionsOf(id).find((entry) => CLICKS.has(entry.trigger.type) && !used.has(`${id}\n${entry.id}`) && entry.actions.some((action) => action.type !== 'OPEN_LINK'));
      if (!reaction) continue;
      used.add(`${id}\n${reaction.id}`);
      const box = getWorldBounds(stage, id);
      const point = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
      const sceneBefore = player.scene;
      const docBefore = player.doc;
      const press: RecordedEvent[] = [
        { at: time, type: 'move', ...point },
        { at: time, type: 'down', ...point },
        { at: time + 100, type: 'up', ...point },
      ];
      for (const event of press) {
        player.advance(event.at);
        dispatch(player, event);
      }
      events.push(...press);
      time += 100;
      player.advance(time);
      if (player.scene !== sceneBefore || player.doc !== docBefore || player.busy) {
        clicked = true;
        steps++;
        break;
      }
    }
    if (!clicked) break;
    settle();
  }
  return { events, duration: time, steps };
}
