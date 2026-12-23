import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { changeMotionSound, makeRoomForSound, MIN_SOUND_LENGTH, MOTION_MAX_DURATION, removeMotionSound, soundGainAt, soundSpan, trimSoundStart, type Document, type Motion, type MotionSound } from '../../core';
import { soundPeaks, type SoundBank } from '../../engine/media/sounds';
import { NumberField } from '../components/Fields';

type Drag = { id: string; part: 'MOVE' | 'START' | 'END'; x: number; patch: Partial<MotionSound> } | null;

/** How long a sound's file plays, in milliseconds: what the browser found, or what the document says. */
const fileLength = (doc: Document, bank: SoundBank, sound: MotionSound): number => {
  const seconds = bank.get(sound.hash)?.duration ?? doc.assets[sound.hash]?.duration;
  return seconds === undefined ? sound.trimEnd : Math.max(MIN_SOUND_LENGTH, Math.round(seconds * 1000));
};

/** The sounds on the timeline, each with its waveform: dragged to move, its ends dragged to trim, and the rest set in fields below. */
export function SoundRows({ doc, motion, time, bank, disabled, selected, onSelect, onChange }: { doc: Document; motion: Motion; time: number; bank: SoundBank; disabled: boolean; selected: string | null; onSelect: (id: string | null) => void; onChange: (title: string, motion: Motion) => void }) {
  const [drag, setDrag] = useState<Drag>(null);
  // Drawn again when a file has been read.
  const version = useSyncExternalStore((listener) => bank.onChange(listener), () => bank.version);
  const sounds = motion.sounds ?? [];
  if (sounds.length === 0) return null;
  const pct = (ms: number): string => `${(ms / Math.max(1, motion.duration)) * 100}%`;
  const chosen = sounds.find((sound) => sound.id === selected);
  const chosenLength = chosen ? fileLength(doc, bank, chosen) : 0;
  const set = (title: string, patch: Partial<MotionSound>): void => {
    if (chosen) onChange(title, changeMotionSound(motion, chosen.id, patch, chosenLength));
  };
  /** What a drag of `x` pixels does to a sound. */
  const patchFor = (sound: MotionSound, part: NonNullable<Drag>['part'], x: number, lane: number): Partial<MotionSound> => {
    const by = (x / Math.max(1, lane)) * motion.duration;
    if (part === 'MOVE') return { start: Math.round(Math.min(motion.duration - 1, Math.max(0, sound.start + by))) };
    if (part === 'START') return trimSoundStart(sound, by);
    return { trimEnd: Math.round(Math.min(fileLength(doc, bank, sound), Math.max(sound.trimStart + MIN_SOUND_LENGTH, sound.trimEnd + by))) };
  };
  const handlers = (sound: MotionSound, part: NonNullable<Drag>['part']) => ({
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      onSelect(sound.id);
      if (disabled) return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      setDrag({ id: sound.id, part, x: event.clientX, patch: {} });
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      if (!drag || drag.id !== sound.id || drag.part !== part) return;
      const lane = event.currentTarget.closest('[data-sound-lane]')?.getBoundingClientRect().width ?? 1;
      setDrag({ ...drag, patch: Math.abs(event.clientX - drag.x) < 2 && Object.keys(drag.patch).length === 0 ? {} : patchFor(sound, part, event.clientX - drag.x, lane) });
    },
    onPointerUp: () => {
      if (!drag || drag.id !== sound.id || drag.part !== part) return;
      setDrag(null);
      const moved = changeMotionSound(motion, sound.id, drag.patch, fileLength(doc, bank, sound));
      if (JSON.stringify(moved) !== JSON.stringify(motion)) onChange(part === 'MOVE' ? 'Move sound' : 'Trim sound', moved);
    },
    onPointerCancel: () => setDrag(null),
  });
  const cut = chosen && !chosen.loop && chosen.start + chosen.trimEnd - chosen.trimStart > motion.duration + 0.5;
  return (
    <>
      <ul aria-label="Sounds" className="m-0 list-none p-0">
        {sounds.map((saved) => {
          const sound = drag?.id === saved.id ? { ...saved, ...drag.patch } : saved;
          const { from, to } = soundSpan(sound, motion.duration);
          const isSelected = selected === sound.id;
          return (
            <li key={sound.id} className="flex h-9 items-center gap-2 px-3">
              <span className="flex w-40 flex-none items-center gap-1 text-dim">
                <span aria-hidden>♪</span>
                <span className={`min-w-0 truncate ${sound.muted ? 'line-through opacity-60' : ''}`} title={sound.name}>
                  {sound.name}
                </span>
              </span>
              <div data-sound-lane className="relative h-7 min-w-0 flex-1 rounded-[4px] bg-hover">
                {to > from && (
                  <button
                    type="button"
                    aria-label={`Sound ${sound.name} at ${Math.round(sound.start)} ms`}
                    aria-pressed={isSelected}
                    className={`absolute bottom-0 top-0 cursor-grab touch-none overflow-hidden rounded-[4px] border p-0 ${isSelected ? 'border-accent bg-selected' : 'border-line bg-panel'} ${sound.muted ? 'opacity-50' : ''}`}
                    style={{ left: pct(from), width: pct(to - from), minWidth: 6 }}
                    {...handlers(saved, 'MOVE')}
                    onFocus={() => onSelect(sound.id)}
                    onKeyDown={(event) => {
                      if (disabled) return;
                      const step = event.shiftKey ? 100 : 10;
                      if (event.key === 'Delete' || event.key === 'Backspace') {
                        event.preventDefault();
                        onChange('Delete sound', removeMotionSound(motion, sound.id));
                        onSelect(null);
                      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                        event.preventDefault();
                        onChange('Move sound', changeMotionSound(motion, sound.id, { start: Math.min(motion.duration - 1, sound.start + (event.key === 'ArrowLeft' ? -step : step)) }));
                      }
                    }}
                  >
                    <Waveform sound={sound} duration={motion.duration} bank={bank} version={version} />
                    {!disabled && (
                      <>
                        <span data-trim="start" aria-hidden className="absolute bottom-0 left-0 top-0 w-1.5 cursor-ew-resize touch-none bg-accent/60" {...handlers(saved, 'START')} />
                        {!sound.loop && <span data-trim="end" aria-hidden className="absolute bottom-0 right-0 top-0 w-1.5 cursor-ew-resize touch-none bg-accent/60" {...handlers(saved, 'END')} />}
                      </>
                    )}
                  </button>
                )}
                <div aria-hidden className="pointer-events-none absolute bottom-0 top-0 w-px bg-accent" style={{ left: pct(time) }} />
              </div>
            </li>
          );
        })}
      </ul>
      {chosen && (
        <div role="group" aria-label="Selected sound" className="flex flex-none flex-wrap items-center gap-2 border-t border-line px-3 py-1.5">
          <span className="max-w-40 truncate text-dim">{chosen.name}</span>
          <div className="w-28">
            <NumberField label="Sound start" prefix="Starts" suffix="ms" value={Math.round(chosen.start)} min={0} max={MOTION_MAX_DURATION} disabled={disabled} onCommit={(start) => set('Move sound', { start })} />
          </div>
          <div className="w-28">
            <NumberField label="Sound trim start" prefix="From" suffix="ms" value={Math.round(chosen.trimStart)} min={0} max={Math.max(0, Math.round(chosen.trimEnd) - MIN_SOUND_LENGTH)} disabled={disabled} onCommit={(trimStart) => set('Trim sound', { trimStart })} />
          </div>
          <div className="w-28">
            <NumberField label="Sound trim end" prefix="To" suffix="ms" value={Math.round(chosen.trimEnd)} min={Math.round(chosen.trimStart) + MIN_SOUND_LENGTH} max={chosenLength} disabled={disabled} onCommit={(trimEnd) => set('Trim sound', { trimEnd })} />
          </div>
          <div className="w-28">
            <NumberField label="Sound volume" prefix="Volume" suffix="%" value={Math.round(chosen.volume * 100)} min={0} max={100} disabled={disabled} onCommit={(volume) => set('Change sound volume', { volume: volume / 100 })} />
          </div>
          <div className="w-28">
            <NumberField label="Sound fade in" prefix="Fade in" suffix="ms" value={Math.round(chosen.fadeIn)} min={0} max={MOTION_MAX_DURATION} disabled={disabled} onCommit={(fadeIn) => set('Change sound fade', { fadeIn })} />
          </div>
          <div className="w-32">
            <NumberField label="Sound fade out" prefix="Fade out" suffix="ms" value={Math.round(chosen.fadeOut)} min={0} max={MOTION_MAX_DURATION} disabled={disabled} onCommit={(fadeOut) => set('Change sound fade', { fadeOut })} />
          </div>
          <label className="flex items-center gap-1" title="Repeats the part that is heard until the timeline ends">
            <input type="checkbox" aria-label="Loop sound" checked={chosen.loop} disabled={disabled} onChange={(event) => set('Change sound loop', { loop: event.currentTarget.checked })} />
            Loop
          </label>
          <label className="flex items-center gap-1">
            <input type="checkbox" aria-label="Mute sound" checked={chosen.muted} disabled={disabled} onChange={(event) => set(chosen.muted ? 'Unmute sound' : 'Mute sound', { muted: event.currentTarget.checked })} />
            Mute
          </label>
          <button
            type="button"
            className="ev-button !h-7 !px-2.5"
            disabled={disabled}
            onClick={() => {
              onChange('Delete sound', removeMotionSound(motion, chosen.id));
              onSelect(null);
            }}
          >
            Delete sound
          </button>
          {cut && (
            <>
              <span className="text-[11px] text-faint">It ends with the timeline, before its own end.</span>
              <button type="button" className="ev-button !h-7 !px-2.5" disabled={disabled} onClick={() => onChange('Lengthen animation', makeRoomForSound(motion, chosen.id))}>
                Make room for it
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}

/** A sound's loudness along the part of the timeline it is on, with its volume and fades. */
function Waveform({ sound, duration, bank, version }: { sound: MotionSound; duration: number; bank: SoundBank; version: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = canvas.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const element = canvas.current;
    const ctx = element && width > 0 ? element.getContext('2d') : null;
    if (!element || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const height = element.clientHeight;
    element.width = Math.round(width * dpr);
    element.height = Math.round(height * dpr);
    const buffer = bank.get(sound.hash);
    if (!buffer) return;
    ctx.scale(dpr, dpr);
    ctx.fillStyle = getComputedStyle(element).color;
    const { from, to } = soundSpan(sound, duration);
    const length = Math.max(1, sound.trimEnd - sound.trimStart);
    // The part that is heard, once, at the detail it is drawn at; one that loops shows it over and over.
    const perMs = width / Math.max(1e-6, to - from);
    const peaks = soundPeaks(buffer, sound.trimStart, sound.trimEnd, Math.min(8192, Math.max(1, Math.round(length * perMs))));
    for (let x = 0; x < width; x++) {
      const at = from + (x + 0.5) / perMs;
      const into = (at - sound.start) % length;
      const peak = (peaks[Math.min(peaks.length - 1, Math.floor((into / length) * peaks.length))] ?? 0) * soundGainAt({ ...sound, muted: false }, duration, at);
      const tall = Math.max(1, peak * (height - 4));
      ctx.fillRect(x, (height - tall) / 2, 1, tall);
    }
  }, [sound, duration, bank, width, version]);
  return <canvas ref={canvas} aria-hidden data-waveform className="pointer-events-none absolute inset-0 h-full w-full text-accent" />;
}
