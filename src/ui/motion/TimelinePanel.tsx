import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  addMotionSound,
  buildStage,
  createId,
  deleteKeyframe,
  getPageIdOf,
  isLayer,
  keyframeWithStart,
  isPage,
  moveKeyframe,
  patchNodes,
  setDuration,
  setKeyframe,
  setSegmentEasing,
  bindMotionTiming,
  bindSegmentEasing,
  keyframeTime,
  newMotionSound,
  SOUND_ACCEPT,
  STAGE_ID,
  valueAt,
  MOTION_PROPERTIES,
  type Document,
  type FrameNode,
  type LayerNode,
  type Motion,
  type MotionProperty,
  type MotionTrigger,
  type NodeId,
  type RGB,
} from '../../core';
import { currentValue, documentAt, MOTION_PROPERTY_LABELS } from '../../core/prototype/motion';
import { DEFAULT_MOTION } from '../../core/document/motionTypes';
import { renderScene } from '../../engine/render/scene';
import { getBrowserMeasurer } from '../../engine/text/measure';
import { ColorField } from '../components/ColorField';
import { NumberField } from '../components/Fields';
import { Icon } from '../components/Icon';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { activeTimelineFrame } from '../../state/motionPose';
import { importSound, soundBankOf } from '../../state/sounds';
import { SoundError, SoundPlayback } from '../../engine/media/sounds';
import { pickFile } from '../../persistence/diskIO';
import { EasingEditor, VariableSelect } from './EasingEditor';
import { PresetBar } from './PresetBar';
import { SoundRows } from './SoundRows';
import { SplitRow, withRoomForSplits } from './SplitRow';
import { StyleUses } from './StyleUses';
import { getTimeline, setTimeline, subscribeTimeline, type TimelineState } from '../../state/timeline';

/** The Timeline panel's state, kept up to date. */
function useTimeline(): TimelineState {
  return useSyncExternalStore(subscribeTimeline, getTimeline, getTimeline);
}

/**
 * The Timeline panel (1.1): Figma Motion's timeline under the canvas, for the
 * top-level frame of the selection. One track per layer and property, with
 * keyframes as diamonds on it: add one at the playhead for the selected
 * layer, drag one to move it, select one to change its value and the easing
 * of the segment that starts at it, or delete it. The playhead scrubs and
 * plays a preview of the frame beside the tracks; duration, loop and when
 * the animation starts in a prototype are set at the top. Playing and
 * scrubbing show on the canvas too. Presets add ready-made keyframes, and
 * auto-keyframing records what is changed on the canvas or in the Design
 * panel at the playhead (see `state/motionPose.ts`).
 */

/** A moment, which can fall between milliseconds when the duration follows a variable. */
const shownTime = (ms: number): number => Math.round(ms * 10) / 10;
const TRIGGER_LABELS: Record<MotionTrigger, string> = { NONE: 'On "Play animation"', ON_LOAD: 'On load', AFTER_DELAY: 'After delay' };

type Selected = { nodeId: NodeId; property: MotionProperty; time: number } | null;

export function TimelinePanel() {
  const { store, storage } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const pageId = useEditor((s) => s.pageId);
  const readOnly = useEditor((s) => s.readOnly);
  const { time, playing, autoKey } = useTimeline();
  const active = activeTimelineFrame(doc, selection);
  const frame = active && getPageIdOf(doc, active.id) === pageId ? active : null;
  const motion: Motion = frame?.motion ?? { ...DEFAULT_MOTION, tracks: [] };
  const [property, setProperty] = useState<MotionProperty>('x');
  const [selected, setSelected] = useState<Selected>(null);
  const lane = useRef<HTMLDivElement>(null);
  const [presets, setPresets] = useState(false);
  const bank = useMemo(() => soundBankOf(storage), [storage]);
  const playback = useMemo(() => new SoundPlayback(bank), [bank]);
  useEffect(() => () => playback.dispose(), [playback]);
  const [soundId, setSoundId] = useState<string | null>(null);
  const [soundNote, setSoundNote] = useState<{ text: string; wrong: boolean } | null>(null);
  const motionNow = useRef(motion);
  motionNow.current = motion;

  // The panel stays on its frame while nothing is selected; without the panel nothing plays or records.
  const frameId = frame?.id ?? null;
  useEffect(() => setTimeline({ frameId }), [frameId]);
  useEffect(() => () => setTimeline({ playing: false, scrubbing: false, autoKey: false }), []);

  const write = (title: string, next: Motion | undefined): void => {
    if (!frame) return;
    store.getState().apply(title, (d) => patchNodes(d, { [frame.id]: { motion: next } as Partial<FrameNode> }));
  };

  const sounding = (motion.sounds ?? []).length > 0;
  // Playing: the playhead moves with the clock, round again when it loops.
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let handle = 0;
    let gone = false;
    /** How often it has gone round, for the sound, which knows no playhead. */
    let rounds = 0;
    const step = (now: number): void => {
      // The latest playhead, read without making the effect start again.
      let next = getTimeline().time + (now - last);
      last = now;
      if (next >= motion.duration) {
        if (motion.loop) {
          rounds += Math.floor(next / motion.duration);
          next %= motion.duration;
        } else {
          setTimeline({ time: motion.duration, playing: false });
          return;
        }
      }
      setTimeline({ time: next });
      if (sounding) playback.sync([{ key: 'timeline', motion: motionNow.current, elapsed: rounds * motion.duration + next }]);
      handle = requestAnimationFrame(step);
    };
    const start = (): void => {
      if (gone) return;
      last = performance.now();
      handle = requestAnimationFrame(step);
    };
    // The picture waits a moment for its sound, so that they start together.
    if (sounding) void playback.prepare(motionNow.current).then(start);
    else start();
    return () => {
      gone = true;
      cancelAnimationFrame(handle);
      if (sounding) playback.stop();
    };
  }, [playing, motion.duration, motion.loop, sounding, playback]);

  if (!frame) {
    return (
      <section aria-label="Timeline" className="ev-panel flex h-[220px] flex-none items-center justify-center text-dim">
        Select a frame, or a layer in one, to animate it.
        <button type="button" className="ev-icon-button ml-2" aria-label="Close timeline" onClick={() => setTimeline({ open: false, playing: false })}>
          <Icon name="close" />
        </button>
      </section>
    );
  }

  const layerId = selection[0] ?? frame.id;
  const layer = doc.nodes[layerId];
  const pct = (ms: number): string => `${(ms / Math.max(1, motion.duration)) * 100}%`;
  const timeAt = (clientX: number): number => {
    const box = lane.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return 0;
    return Math.round(Math.min(1, Math.max(0, (clientX - box.left) / box.width)) * motion.duration);
  };
  const addKeyframe = (): void => {
    if (!isLayer(layer)) return;
    // While recording the canvas shows the animated value, so that is the one kept; otherwise the design's is.
    const value = autoKey ? valueAt(doc, frame.id, layerId, property, time) : currentValue(layer, property);
    if (value === undefined) return;
    write('Add keyframe', autoKey ? keyframeWithStart(frame.motion, layerId, property, time, value, currentValue(layer, property)) : setKeyframe(frame.motion, layerId, property, time, value));
    setSelected({ nodeId: layerId, property, time: keyframeTime(frame.motion, layerId, property, time) });
  };
  const addSound = async (file: File): Promise<void> => {
    setSoundNote({ text: `Reading “${file.name}”…`, wrong: false });
    try {
      const made = await importSound(storage, bank, file);
      store.getState().addAssets({ [made.hash]: made.info });
      const id = createId();
      // The timeline as it is now: reading the file took a while.
      store.getState().apply('Add sound', (d) => {
        const now = d.nodes[frame.id];
        if (!isLayer(now) || now.type !== 'FRAME') return d;
        const before = now.motion ?? { ...DEFAULT_MOTION, tracks: [] };
        return patchNodes(d, { [frame.id]: { motion: addMotionSound(before, newMotionSound(id, made.hash, file.name, made.seconds, Math.min(getTimeline().time, before.duration - 1))) } as Partial<FrameNode> });
      });
      setSoundId(id);
      setSoundNote(null);
    } catch (error) {
      setSoundNote({ text: error instanceof SoundError ? error.message : 'The sound could not be added.', wrong: true });
    }
  };
  const chosen = selected ? motion.tracks.find((track) => track.nodeId === selected.nodeId && track.property === selected.property)?.keyframes.find((frameAt) => frameAt.time === selected.time) : undefined;

  return (
    <section aria-label="Timeline" data-recording={autoKey || undefined} className={`ev-panel flex ${presets ? 'h-[310px]' : 'h-[240px]'} flex-none flex-col overflow-hidden ${autoKey ? '!border-t-2 !border-t-[#e5484d]' : ''}`}>
      <header className="flex flex-none flex-wrap items-center gap-2 border-b border-line px-3 py-1.5">
        <strong className="truncate">Timeline · {frame.name}</strong>
        <button type="button" className="ev-button !h-7 !px-2.5" aria-label={playing ? 'Pause' : 'Play'} onClick={() => setTimeline({ playing: !playing, time: !playing && time >= motion.duration ? 0 : time })}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <button
          type="button"
          className={`ev-button !h-7 !px-2.5 ${autoKey ? '!border-[#e5484d] !text-[#e5484d]' : ''}`}
          aria-pressed={autoKey}
          disabled={readOnly}
          title="Record changes to layers as keyframes at the playhead"
          onClick={() => setTimeline({ autoKey: !autoKey, time: Math.round(time) })}
        >
          Auto-keyframe
        </button>
        <span role="status" aria-label="Playhead time" className="w-16 tabular-nums text-dim">
          {Math.round(time)} ms
        </span>
        <div className="w-28">
          <NumberField label="Animation duration" prefix="Length" suffix="ms" value={motion.duration} min={1} max={600000} onCommit={(duration) => write('Change animation duration', setDuration(motion, duration))} />
        </div>
        <VariableSelect doc={doc} type="TIMING" label="Duration variable" value={motion.durationVariable} disabled={readOnly} onChange={(id) => write(id ? 'Bind animation duration' : 'Unbind animation duration', bindMotionTiming(motion, 'duration', id))} />
        <label className="flex items-center gap-1">
          <input type="checkbox" aria-label="Loop animation" checked={motion.loop} onChange={(event) => write('Change animation loop', { ...motion, loop: event.currentTarget.checked })} />
          Loop
        </label>
        <select aria-label="Animation starts" className="ev-field !w-40" value={motion.trigger} onChange={(event) => write('Change animation trigger', { ...motion, trigger: event.currentTarget.value as MotionTrigger })}>
          {(Object.keys(TRIGGER_LABELS) as MotionTrigger[]).map((entry) => (
            <option key={entry} value={entry}>
              {TRIGGER_LABELS[entry]}
            </option>
          ))}
        </select>
        {motion.trigger === 'AFTER_DELAY' && (
          <>
            <div className="w-24">
              <NumberField label="Animation delay" prefix="Wait" suffix="ms" value={motion.delay} min={0} max={600000} onCommit={(delay) => write('Change animation delay', { ...bindMotionTiming(motion, 'delay', null), delay })} />
            </div>
            <VariableSelect doc={doc} type="TIMING" label="Delay variable" value={motion.delayVariable} disabled={readOnly} onChange={(id) => write(id ? 'Bind animation delay' : 'Unbind animation delay', bindMotionTiming(motion, 'delay', id))} />
          </>
        )}
        <span className="flex-1" />
        <button type="button" className="ev-button !h-7 !px-2.5" disabled={readOnly} title="Add an MP3, WAV, OGG, M4A or FLAC file at the playhead" onClick={() => void pickFile(SOUND_ACCEPT).then((file) => (file ? addSound(file) : undefined))}>
          Add sound
        </button>
        <button type="button" className="ev-button !h-7 !px-2.5" aria-expanded={presets} onClick={() => setPresets(!presets)}>
          Presets
        </button>
        <select aria-label="Keyframe property" className="ev-field !w-32" value={property} onChange={(event) => setProperty(event.currentTarget.value as MotionProperty)}>
          {MOTION_PROPERTIES.map((entry) => (
            <option key={entry} value={entry}>
              {MOTION_PROPERTY_LABELS[entry]}
            </option>
          ))}
        </select>
        <button type="button" className="ev-button ev-button-primary !h-7 !px-2.5" disabled={!isLayer(layer)} title={`Add a keyframe for ${layer?.name ?? 'the layer'} at the playhead`} onClick={addKeyframe}>
          Add keyframe
        </button>
        {frame.motion && (
          <button type="button" className="ev-button !h-7 !px-2.5" onClick={() => write('Remove animation', undefined)}>
            Remove animation
          </button>
        )}
        <button type="button" className="ev-icon-button" aria-label="Close timeline" onClick={() => setTimeline({ open: false, playing: false })}>
          <Icon name="close" />
        </button>
      </header>
      {presets && <PresetBar doc={doc} frame={frame} selection={selection} time={time} disabled={readOnly} onApply={(next, title) => write(title, withRoomForSplits(doc, next))} onEdit={(title, fn) => store.getState().apply(title, fn)} />}
      {soundNote && (
        <div role="status" aria-label="Sound file" className={`flex flex-none items-center gap-2 border-b border-line px-3 py-1 ${soundNote.wrong ? 'text-[#e5484d]' : 'text-dim'}`}>
          <span className="min-w-0 flex-1">{soundNote.text}</span>
          {soundNote.wrong && (
            <button type="button" className="ev-button !h-6 !px-2" onClick={() => setSoundNote(null)}>
              OK
            </button>
          )}
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <MotionPreview doc={doc} frame={frame} time={time} />
        <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
          {/* The ruler: a click or drag scrubs. */}
          <div className="flex flex-none items-center gap-2 px-3 pt-1.5">
            <span className="w-40 flex-none text-[11px] text-faint">Layer · property</span>
            <input
              type="range"
              aria-label="Playhead"
              className="min-w-0 flex-1"
              min={0}
              max={motion.duration}
              step={1}
              value={Math.min(time, motion.duration)}
              onPointerDown={() => {
                if (sounding) playback.unlock();
                setTimeline({ scrubbing: true, playing: false });
              }}
              onPointerUp={() => setTimeline({ scrubbing: false })}
              onPointerCancel={() => setTimeline({ scrubbing: false })}
              onChange={(event) => {
                const to = Number(event.currentTarget.value);
                setTimeline({ time: to, playing: false });
                if (sounding) playback.scrub(motion, to);
              }}
            />
          </div>
          {motion.tracks.length === 0 && !sounding && <p className="px-3 py-2 text-dim">No keyframes yet. Select a layer, choose a property and move the playhead, then “Add keyframe”; change the layer and add another. Or turn on Auto-keyframe and change the layer, or use a preset.</p>}
          <ul className="m-0 list-none p-0">
            {motion.tracks.map((track) => (
              <li key={`${track.nodeId}/${track.property}`} className="flex h-7 items-center gap-2 px-3" aria-label={`Track ${doc.nodes[track.nodeId]?.name ?? track.nodeId} ${MOTION_PROPERTY_LABELS[track.property]}`}>
                <span className="w-40 flex-none truncate text-dim">
                  {doc.nodes[track.nodeId]?.name ?? 'Missing layer'} · {MOTION_PROPERTY_LABELS[track.property]}
                </span>
                <div ref={lane} className="relative h-5 min-w-0 flex-1 rounded-[4px] bg-hover">
                  <div aria-hidden className="pointer-events-none absolute bottom-0 top-0 w-px bg-accent" style={{ left: pct(time) }} />
                  {track.keyframes.map((key) => {
                    const isSelected = selected?.nodeId === track.nodeId && selected.property === track.property && selected.time === key.time;
                    return (
                      <button
                        key={key.time}
                        type="button"
                        aria-label={`Keyframe at ${shownTime(key.time)} ms`}
                        title={key.style ? `From the style ${doc.styles[motion.styles?.find((use) => use.id === key.style)?.styleId ?? '']?.name ?? ''}` : undefined}
                        aria-pressed={isSelected}
                        className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 border ${isSelected ? 'border-white bg-accent' : 'border-accent bg-panel'}`}
                        style={{ left: pct(key.time) }}
                        onPointerDown={(event) => {
                          event.currentTarget.setPointerCapture?.(event.pointerId);
                          setSelected({ nodeId: track.nodeId, property: track.property, time: key.time });
                          setTimeline({ time: key.time, playing: false });
                        }}
                        onPointerUp={(event) => {
                          const to = timeAt(event.clientX);
                          if (Math.abs(to - key.time) < 5) return;
                          write('Move keyframe', moveKeyframe(motion, track.nodeId, track.property, key.time, to));
                          setSelected({ nodeId: track.nodeId, property: track.property, time: Math.min(motion.duration, to) });
                          setTimeline({ time: to });
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Delete' || event.key === 'Backspace') {
                            event.preventDefault();
                            write('Delete keyframe', deleteKeyframe(motion, track.nodeId, track.property, key.time));
                            setSelected(null);
                          }
                        }}
                      />
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
          <SoundRows doc={doc} motion={motion} time={time} bank={bank} disabled={readOnly} selected={soundId} onSelect={setSoundId} onChange={write} />
          <SplitRow doc={doc} frame={frame} motion={motion} selection={selection} disabled={readOnly} onChange={write} />
          <StyleUses doc={doc} motion={motion} nodeIds={selection.length > 0 ? selection : [frame.id]} disabled={readOnly} onChange={write} />
          {selected && chosen && (
            <div className="flex flex-none flex-wrap items-center gap-2 border-t border-line px-3 py-1.5" aria-label="Selected keyframe">
              <span className="text-dim">
                {doc.nodes[selected.nodeId]?.name} · {MOTION_PROPERTY_LABELS[selected.property]} at {shownTime(selected.time)} ms
              </span>
              <div className="w-32">
                {typeof chosen.value === 'number' ? (
                  <NumberField label="Keyframe value" prefix="Value" value={chosen.value} onCommit={(value) => write('Change keyframe', setKeyframe(motion, selected.nodeId, selected.property, selected.time, value))} />
                ) : (
                  <ColorField label="Keyframe colour" value={chosen.value} onChange={(value: RGB, phase) => phase === 'commit' && write('Change keyframe', setKeyframe(motion, selected.nodeId, selected.property, selected.time, value))} />
                )}
              </div>
              <EasingEditor label="Segment easing" value={chosen} disabled={readOnly} onChange={({ easing, ...extra }) => write('Change easing', setSegmentEasing(motion, selected.nodeId, selected.property, selected.time, easing, extra))} />
              <VariableSelect doc={doc} type="EASING" label="Easing variable" value={chosen.easingVariable} disabled={readOnly} onChange={(id) => write(id ? 'Bind easing' : 'Unbind easing', bindSegmentEasing(motion, selected.nodeId, selected.property, selected.time, id))} />
              <button
                type="button"
                className="ev-button !h-7 !px-2.5"
                onClick={() => {
                  write('Delete keyframe', deleteKeyframe(motion, selected.nodeId, selected.property, selected.time));
                  setSelected(null);
                }}
              >
                Delete keyframe
              </button>
              {chosen.style && <span className="text-[11px] text-faint">Written by an animation style. Changing it here takes the layer off the style.</span>}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/** The frame at the playhead, painted small beside the tracks. */
function MotionPreview({ doc, frame, time }: { doc: Document; frame: FrameNode; time: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { images } = useEditorContext();
  const measurer = useMemo(() => getBrowserMeasurer() ?? undefined, []);
  const box = { width: 200, height: 180 };
  const zoom = Math.min(box.width / Math.max(1, frame.width), box.height / Math.max(1, frame.height));
  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext('2d');
    if (!element || !ctx) return;
    const at = documentAt(doc, frame.id, time);
    const pageId = getPageIdOf(doc, frame.id);
    const page = pageId ? doc.nodes[pageId] : undefined;
    const stage = buildStage(at, [{ doc: at, rootId: frame.id, at: { x: 0, y: 0 }, opacity: 1, scroll: {}, screen: true }], { width: frame.width, height: frame.height }, isPage(page) ? page.backgroundColor : { r: 1, g: 1, b: 1 });
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(frame.width * zoom));
    const height = Math.max(1, Math.round(frame.height * zoom));
    element.width = Math.round(width * dpr);
    element.height = Math.round(height * dpr);
    element.style.width = `${width}px`;
    element.style.height = `${height}px`;
    renderScene(ctx, stage, STAGE_ID, { size: { width, height }, dpr, viewport: { x: 0, y: 0, zoom }, measurer, images });
  }, [doc, frame, time, zoom, measurer, images]);
  return (
    <div className="flex w-[216px] flex-none items-center justify-center border-r border-line bg-bg p-2">
      <canvas lang="en" ref={canvas} aria-label="Animation preview" className="block" />
    </div>
  );
}

/** For the Prototype panel: a frame's animation at a glance, and the way to the timeline. */
export function MotionSummary({ layer }: { layer: LayerNode }) {
  const { open } = useTimeline();
  const motion = layer.type === 'FRAME' ? layer.motion : undefined;
  return (
    <div className="flex items-center gap-2">
      <span className="min-w-0 flex-1 text-dim">{motion ? `${motion.tracks.length} track${motion.tracks.length === 1 ? '' : 's'}${(motion.sounds ?? []).length > 0 ? `, ${(motion.sounds ?? []).length} sound${(motion.sounds ?? []).length === 1 ? '' : 's'}` : ''}, ${motion.duration} ms${motion.loop ? ', loops' : ''}` : 'No animation yet'}</span>
      <button type="button" className="ev-button !h-7 !px-2.5" aria-pressed={open} onClick={() => setTimeline({ open: !open, playing: false })}>
        {open ? 'Hide timeline' : 'Open timeline'}
      </button>
    </div>
  );
}

/** Under the canvas in the editor, while the timeline is open (View > Timeline, or the Prototype panel). */
export function TimelineMount() {
  const { open } = useTimeline();
  return open ? <TimelinePanel /> : null;
}
