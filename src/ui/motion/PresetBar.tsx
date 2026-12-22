import { useState } from 'react';
import { applyMotionPreset, applyMotionStyle, createMotionStyle, DEFAULT_PRESET_OPTIONS, isLayer, listStyles, MOTION_PRESETS, motionStyleDuration, motionStyleFrom, redefineMotionStyle, type Document, type FrameNode, type Motion, type MotionDirection, type MotionPreset, type MotionPresetId, type NodeId } from '../../core';
import { NumberField } from '../components/Fields';

const DIRECTIONS: Record<MotionDirection, string> = { UP: 'Up', DOWN: 'Down', LEFT: 'Left', RIGHT: 'Right' };
const GROUPS: Record<MotionPreset['group'], string> = { In: 'In', Out: 'Out', Emphasis: 'Emphasis' };

/**
 * The Timeline's presets and the file's own animation styles, put on the
 * selected layers from the playhead on. A preset leaves ordinary keyframes;
 * a style goes on being followed. A layer's animation can be saved as a style
 * here, and a style made anew from a layer.
 */
export function PresetBar({ doc, frame, selection, time, disabled, onApply, onEdit }: { doc: Document; frame: FrameNode; selection: readonly NodeId[]; time: number; disabled: boolean; onApply: (motion: Motion, title: string) => void; onEdit: (title: string, fn: (doc: Document) => Document) => void }) {
  const [id, setId] = useState<MotionPresetId>('FADE_IN');
  const [styleId, setStyleId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const styles = listStyles(doc, 'MOTION');
  // One deleted meanwhile gives way to the preset chosen before it.
  const style = styles.find((entry) => entry.id === styleId);
  const preset = MOTION_PRESETS.find((entry) => entry.id === id) ?? MOTION_PRESETS[0]!;
  const [duration, setDuration] = useState(preset.duration);
  const [direction, setDirection] = useState(DEFAULT_PRESET_OPTIONS.direction);
  const [distance, setDistance] = useState(DEFAULT_PRESET_OPTIONS.distance);
  const [stagger, setStagger] = useState(DEFAULT_PRESET_OPTIONS.stagger);
  const layers = selection.filter((entry) => isLayer(doc.nodes[entry]));
  const targets = layers.length > 0 ? layers : [frame.id];
  const motion = style ? applyMotionStyle(doc, frame.id, targets, style.id, time, stagger) : applyMotionPreset(doc, frame.id, targets, id, time, { duration, direction, distance, stagger });
  const source = targets.length === 1 && motionStyleFrom(doc, frame.id, targets[0]!) ? targets[0]! : null;
  return (
    <div role="group" aria-label="Animation preset" className="flex flex-none flex-wrap items-center gap-2 border-b border-line px-3 py-1.5">
      <select
        aria-label="Preset"
        className="ev-field !w-40"
        value={style?.id ?? id}
        onChange={(event) => {
          const chosen = event.currentTarget.value;
          if (styles.some((entry) => entry.id === chosen)) {
            setStyleId(chosen);
            return;
          }
          setStyleId(null);
          const next = MOTION_PRESETS.find((entry) => entry.id === chosen);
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
        {styles.length > 0 && (
          <optgroup label="Your styles">
            {styles.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {style ? (
        <span className="text-dim">{Math.round(motionStyleDuration(doc, style.motion!, targets[0]!))} ms</span>
      ) : (
        <div className="w-28">
          <NumberField label="Preset length" prefix="Length" suffix="ms" value={duration} min={1} max={60000} onCommit={setDuration} />
        </div>
      )}
      {!style && preset.directional && (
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
      <button type="button" className="ev-button ev-button-primary !h-7 !px-2.5" disabled={disabled || !motion} title={motion ? undefined : 'A frame’s own place is not animated: select a layer in it'} onClick={() => motion && onApply(motion, style ? `Apply animation style: ${style.name}` : `Add preset: ${preset.label}`)}>
        {style ? 'Apply style' : 'Apply preset'}
      </button>
      <span className="text-[11px] text-faint">
        {targets.length === 1 ? (doc.nodes[targets[0]!]?.name ?? '') : `${targets.length} layers`} from {Math.round(time)} ms
      </span>
      {source && (
        <>
          <span className="flex-1" />
          {style && !style.remote && (
            <button type="button" className="ev-button !h-7 !px-2.5" disabled={disabled} title={`Make “${style.name}” what ${doc.nodes[source]?.name ?? 'the layer'} does; every layer using it follows`} onClick={() => onEdit('Update animation style', (d) => redefineMotionStyle(d, style.id, frame.id, source))}>
              Update style from layer
            </button>
          )}
          <input type="text" aria-label="New animation style name" className="ev-field !w-36" placeholder="Style name" value={name} disabled={disabled} onChange={(event) => setName(event.currentTarget.value)} />
          <button
            type="button"
            className="ev-button !h-7 !px-2.5"
            disabled={disabled}
            title={`Make a style of the animation of ${doc.nodes[source]?.name ?? 'the layer'}`}
            onClick={() => {
              const made = createMotionStyle(doc, frame.id, source, name);
              if (!made) return;
              onEdit('Create animation style', (d) => (d === doc ? made.doc : (createMotionStyle(d, frame.id, source, name)?.doc ?? d)));
              setStyleId(made.id);
              setName('');
            }}
          >
            Save as style
          </button>
        </>
      )}
    </div>
  );
}
