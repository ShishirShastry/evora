import type { StoreApi } from 'zustand/vanilla';
import { getAncestorIds, isLayer, isPage, poseDocument, recordEdit, type Document, type FrameNode, type NodeId } from '../core';
import type { EditorActions, EditorState, EditorStore } from './editorStore';
import { getTimeline, setTimeline, subscribeTimeline } from './timeline';

/**
 * The Timeline's animation on the canvas, and auto-keyframing.
 *
 * The document always holds the design. While an animation plays, or its
 * playhead is dragged, the canvas paints a pose of it: the document with the
 * frame's layers as they are at that moment (`paintedDocument`). With
 * auto-keyframing on, the canvas and the Design panel also work on the pose
 * at the playhead: they are given a view of the editor store whose document
 * is the pose (`posedStore`), and the real store turns what an edit changed
 * there into keyframes (`editPosed`).
 */

/** The frame whose timeline the selection shows: the outermost frame on the page that holds it. */
export function timelineFrameOf(doc: Document, selection: readonly NodeId[]): FrameNode | null {
  const id = selection[0];
  if (id === undefined) return null;
  const chain = [id, ...getAncestorIds(doc, id)].filter((entry) => {
    const node = doc.nodes[entry];
    return isLayer(node) && node.type === 'FRAME';
  });
  const top = chain.find((entry) => isPage(doc.nodes[doc.nodes[entry]?.parentId ?? '']));
  const frame = doc.nodes[top ?? chain[chain.length - 1] ?? ''];
  return isLayer(frame) && frame.type === 'FRAME' ? frame : null;
}

/** The frame the Timeline is on: the selection's, or with nothing selected the one it was on. */
export function activeTimelineFrame(doc: Document, selection: readonly NodeId[]): FrameNode | null {
  if (selection.length > 0) return timelineFrameOf(doc, selection);
  const kept = doc.nodes[getTimeline().frameId ?? ''];
  return isLayer(kept) && kept.type === 'FRAME' ? kept : null;
}

const poses = new WeakMap<Document, { frameId: NodeId; time: number; posed: Document }>();
const bases = new WeakMap<Document, Document>();

/** `poseDocument`, giving the same object again for the same moment. */
function pose(doc: Document, frameId: NodeId, time: number): Document {
  const known = poses.get(doc);
  if (known && known.frameId === frameId && known.time === time) return known.posed;
  const posed = poseDocument(doc, frameId, time);
  poses.set(doc, { frameId, time, posed });
  if (posed !== doc) bases.set(posed, doc);
  return posed;
}

/** Keyframes are at whole milliseconds, so the pose edited is the one at them. */
const editTime = (): number => Math.round(getTimeline().time);

/** The document as the canvas paints it: at the playhead while the animation plays, is scrubbed or is being recorded. Takes the design or a pose of it. */
export function paintedDocument(shown: Document, selection: readonly NodeId[]): Document {
  const { open, playing, scrubbing, autoKey, time } = getTimeline();
  if (!open || !(playing || scrubbing || autoKey)) return shown;
  const doc = bases.get(shown) ?? shown;
  const frame = activeTimelineFrame(doc, selection);
  return frame ? pose(doc, frame.id, playing || scrubbing ? time : editTime()) : doc;
}

/** Whether edits are being recorded as keyframes. */
export function isRecording(): boolean {
  const { open, autoKey } = getTimeline();
  return open && autoKey;
}

/**
 * Runs an edit of the document. While recording, a function that takes the
 * document is given the pose at the playhead; one that takes none has worked
 * its result out from the design itself. Either way, what it changed on the
 * selected layers (and what is in them) becomes keyframes.
 */
export function editPosed(doc: Document, selection: readonly NodeId[], fn: (doc: Document) => Document): Document {
  const frame = isRecording() ? activeTimelineFrame(doc, selection) : null;
  if (!frame) return fn(doc);
  // An edit made while it plays stops it there.
  if (getTimeline().playing) setTimeline({ playing: false, time: editTime() });
  const time = editTime();
  const posed = fn.length === 0 ? doc : pose(doc, frame.id, time);
  const edited = fn(posed);
  const chosen = new Set(selection);
  return recordEdit(doc, posed, edited, { frameId: frame.id, time, records: (id) => chosen.has(id) || getAncestorIds(edited, id).some((ancestor) => chosen.has(ancestor)) });
}

type State = EditorState & EditorActions;

const views = new WeakMap<EditorStore, EditorStore>();
const sources = new WeakMap<EditorStore, EditorStore>();

/** The editor's own store, given it or the posed view of it: for telling whether two are the same editor. */
export function sourceStore(store: EditorStore): EditorStore {
  return sources.get(store) ?? store;
}

/**
 * A view of the editor store for the canvas and the Design panel. While
 * recording, its document (and that of a gesture in progress) is the pose at
 * the playhead, so that what is shown, hit and dragged is where it is seen.
 * Otherwise it gives the store's own state.
 */
export function posedStore(store: EditorStore): EditorStore {
  // A view is not posed again: what the canvas is given is already the pose.
  if (sources.has(store)) return store;
  const known = views.get(store);
  if (known) return known;
  let last: { state: State; doc: Document; gestureDoc: Document | null; view: State } | null = null;

  const viewOf = (state: State): State => {
    if (!isRecording() || getTimeline().playing) return state;
    const frame = activeTimelineFrame(state.doc, state.selection);
    if (!frame) return state;
    const time = editTime();
    const doc = pose(state.doc, frame.id, time);
    const gestureDoc = state.gesture ? pose(state.gesture.doc, frame.id, time) : null;
    if (last && last.state === state && last.doc === doc && last.gestureDoc === gestureDoc) return last.view;
    // Tools here work out their results from the pose they were given, even in functions that take no document.
    const fromPose = (fn: (doc: Document) => Document) => (given: Document): Document => (fn.length === 0 ? (fn as () => Document)() : fn(given));
    const view: State = {
      ...state,
      doc,
      gesture: state.gesture && gestureDoc ? { ...state.gesture, doc: gestureDoc } : state.gesture,
      apply: (label, fn, options) => state.apply(label, fromPose(fn), options),
      updateGesture: (fn, select) => state.updateGesture(fromPose(fn), select),
    };
    last = { state, doc, gestureDoc, view };
    return view;
  };

  const view: StoreApi<State> = {
    ...store,
    getState: () => viewOf(store.getState()),
    subscribe: (listener) => {
      let previous = viewOf(store.getState());
      const tell = (): void => {
        const next = viewOf(store.getState());
        if (next === previous) return;
        const before = previous;
        previous = next;
        listener(next, before);
      };
      const stops = [store.subscribe(tell), subscribeTimeline(tell)];
      return () => stops.forEach((stop) => stop());
    },
  };
  views.set(store, view);
  sources.set(view, store);
  return view;
}
