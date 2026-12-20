import { isLayer, VIDEO_ACTION_TYPES, videoOf, type Action, type Document, type LayerNode, type Trigger, type VideoActionType } from '../../core';
import { NumberField } from '../components/Fields';

/**
 * The Prototype tab's fields for video, Figma's way: the "After video ends"
 * and "Video hits time" triggers on a layer with a video fill, and the
 * Video action (play, pause, mute, jump) on such a layer.
 */

export const VIDEO_TRIGGER_LABELS = { AFTER_VIDEO_ENDS: 'After video ends', VIDEO_HITS_TIME: 'Video hits time' } as const;

export const VIDEO_ACTION_LABELS: Record<VideoActionType, string> = {
  PLAY: 'Play',
  PAUSE: 'Pause',
  TOGGLE_PLAY: 'Toggle play / pause',
  MUTE: 'Mute',
  UNMUTE: 'Unmute',
  TOGGLE_MUTE: 'Toggle mute / unmute',
  JUMP_TO: 'Jump to time',
  JUMP_FORWARD: 'Jump forward',
  JUMP_BACKWARD: 'Jump backward',
};

const NOTE = 'm-0 leading-[1.45] text-faint';

/** The layers with a video fill that a Video action can play: the layer itself first, then the others of its page by name. */
export function videoLayerChoices(doc: Document, layer: LayerNode): [string, string][] {
  const out: [string, string][] = [];
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (!isLayer(node) || !videoOf(node)) continue;
    out.push([id, id === layer.id ? `${node.name} (this layer)` : node.name]);
  }
  return out.sort((a, b) => (a[0] === layer.id ? -1 : b[0] === layer.id ? 1 : a[1].localeCompare(b[1])));
}

export function VideoTriggerFields({ label, layer, trigger, onChange }: { label: string; layer: LayerNode; trigger: Trigger; onChange: (trigger: Trigger) => void }) {
  if (trigger.type !== 'AFTER_VIDEO_ENDS' && trigger.type !== 'VIDEO_HITS_TIME') return null;
  return (
    <>
      {trigger.type === 'VIDEO_HITS_TIME' && (
        <NumberField label={`${label} video time in seconds`} prefix="At" suffix="s" value={trigger.videoTime ?? 0} min={0} max={86400} onCommit={(videoTime) => onChange({ ...trigger, videoTime })} />
      )}
      {!videoOf(layer) && <p className={NOTE}>Video triggers run on a layer with a video fill.</p>}
    </>
  );
}

export function VideoActionFields({ name, doc, layer, action, onChange }: { name: string; doc: Document; layer: LayerNode; action: Action; onChange: (action: Action) => void }) {
  const kind = action.videoAction ?? 'TOGGLE_PLAY';
  const choices = videoLayerChoices(doc, layer);
  const jump = kind === 'JUMP_TO' || kind === 'JUMP_FORWARD' || kind === 'JUMP_BACKWARD';
  const fallback = kind === 'JUMP_TO' ? 0 : 5;
  return (
    <>
      <div className="flex items-center gap-1.5">
        <select aria-label={`${name} video`} className="ev-field min-w-0 flex-1" value={action.destinationId ?? ''} onChange={(event) => onChange({ ...action, destinationId: event.currentTarget.value || null })}>
          <option value="">This layer</option>
          {choices.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className="flex items-center gap-1.5">
        <select aria-label={`${name} video action`} className="ev-field min-w-0 flex-1" value={kind} onChange={(event) => onChange({ ...action, videoAction: event.currentTarget.value as VideoActionType, videoTime: undefined })}>
          {VIDEO_ACTION_TYPES.map((type) => (
            <option key={type} value={type}>
              {VIDEO_ACTION_LABELS[type]}
            </option>
          ))}
        </select>
      </div>
      {jump && (
        <NumberField
          label={`${name} video seconds`}
          prefix={kind === 'JUMP_TO' ? 'To' : 'By'}
          suffix="s"
          value={action.videoTime ?? fallback}
          min={0}
          max={86400}
          onCommit={(videoTime) => onChange({ ...action, videoTime })}
        />
      )}
      {choices.length === 0 && <p className={NOTE}>Place a video (MP4, WebM or MOV) to control it.</p>}
    </>
  );
}
