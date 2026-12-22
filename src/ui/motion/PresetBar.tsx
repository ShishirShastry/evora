import { useState } from 'react';
import { applyMotionPreset, DEFAULT_PRESET_OPTIONS, isLayer, MOTION_PRESETS, type Document, type FrameNode, type Motion, type MotionDirection, type MotionPreset, type MotionPresetId, type NodeId } from '../../core';
import { NumberField } from '../components/Fields';

const DIRECTIONS: Record<MotionDirection, string> = { UP: 'Up', DOWN: 'Down', LEFT: 'Left', RIGHT: 'Right' };
const GROUPS: Record<MotionPreset['group'], string> = { In: 'In', Out: 'Out', Emphasis: 'Emphasis' };

/** The Timeline's presets: a ready-made animation put on the selected layers from the playhead on, as ordinary keyframes. */
export function PresetBar({ doc, frame, selection, time, disabled, onApply }: { doc: Document; frame: FrameNode; selection: readonly NodeId[]; time: number; disabled: boolean; onApply: (motion: Motion, title: string) => void }) {
  const [id, setId] = useState<MotionPresetId>('FADE_IN');
  const preset = MOTION_PRESETS.find((entry) => entry.id === id) ?? MOTION_PRESETS[0]!;
  const [duration, setDuration] = useState(preset.duration);
  const [direction, setDirection] = useState(DEFAULT_PRESET_OPTIONS.direction);
  const [distance, setDistance] = useState(DEFAULT_PRESET_OPTIONS.distance);
  const [stagger, setStagger] = useState(DEFAULT_PRESET_OPTIONS.stagger);
  const layers = selection.filter((entry) => isLayer(doc.nodes[entry]));
  const targets = layers.length > 0 ? layers : [frame.id];
  const motion = applyMotionPreset(doc, frame.id, targets, id, time, { duration, direction, distance, stagger });
  return (
    <div role="group" aria-label="Animation preset" className="flex flex-none flex-wrap items-center gap-2 border-b border-line px-3 py-1.5">
      <select
        aria-label="Preset"
        className="ev-field !w-40"
        value={id}
        onChange={(event) => {
          const next = MOTION_PRESETS.find((entry) => entry.id === event.currentTarget.value);
          if (!next) return;
          setId(next.id);
          setDuration(next.duration);
        }}
      >
        {(Object.keys(GROUPS) as MotionPreset['group'][]).map((group) => (
          <optgroup key={group} label={GROUPS[group]}>
            {MOTION_PRESETS.filter((entry) => entry.group === group).map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <div className="w-28">
        <NumberField label="Preset length" prefix="Length" suffix="ms" value={duration} min={1} max={60000} onCommit={setDuration} />
      </div>
      {preset.directional && (
        <>
          <select aria-label="Preset direction" className="ev-field !w-24" value={direction} onChange={(event) => setDirection(event.currentTarget.value as MotionDirection)}>
            {(Object.keys(DIRECTIONS) as MotionDirection[]).map((entry) => (
              <option key={entry} value={entry}>
                {DIRECTIONS[entry]}
              </option>
            ))}
          </select>
          <div className="w-28">
            <NumberField label="Preset distance" prefix="Distance" value={distance} min={0} max={100000} onCommit={setDistance} />
          </div>
        </>
      )}
      {targets.length > 1 && (
        <div className="w-28">
          <NumberField label="Delay between layers" prefix="Stagger" suffix="ms" value={stagger} min={0} max={60000} onCommit={setStagger} />
        </div>
      )}
      <button type="button" className="ev-button ev-button-primary !h-7 !px-2.5" disabled={disabled || !motion} title={motion ? undefined : 'A frame’s own place is not animated: select a layer in it'} onClick={() => motion && onApply(motion, `Add preset: ${preset.label}`)}>
        Apply preset
      </button>
      <span className="text-[11px] text-faint">
        {targets.length === 1 ? (doc.nodes[targets[0]!]?.name ?? '') : `${targets.length} layers`} from {Math.round(time)} ms
      </span>
    </div>
  );
}
