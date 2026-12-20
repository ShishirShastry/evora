import { useState } from 'react';
import {
  addPresetFrame,
  aspectLockPatches,
  FRAME_PRESET_GROUPS,
  framePreset,

  patchNodes,
  presetForSize,
  resizeToPreset,
  swapOrientation,
  topLevelIds,
  type FrameNode,
  type LayerNode,
  type NodeId,
} from '../../core';
import { screenToWorld } from '../../engine/viewport';
import type { EditorStore } from '../../state/editorStore';
import { Icon } from '../components/Icon';
import { useEditor, useEditorContext } from '../editor/EditorContext';

/**
 * Frame presets (Figma's right panel while the Frame tool is active): a list of
 * device, slide, paper and social media sizes in groups that open and close.
 * Clicking one adds a frame of that size and selects it.
 */
export function createPresetFrame(store: EditorStore, name: string): NodeId | null {
  const preset = framePreset(name);
  if (!preset) return null;
  const state = store.getState();
  const center = screenToWorld(state.viewport, { x: state.canvasSize.width / 2, y: state.canvasSize.height / 2 });
  // Beside the top-level layer that is selected, as Figma places it; otherwise in the middle of the view.
  const top = topLevelIds(state.doc, state.selection).find((id) => state.doc.nodes[id]?.parentId === state.pageId) ?? null;
  let made: NodeId | null = null;
  state.apply(
    `Add ${preset.name} frame`,
    (doc) => {
      const result = addPresetFrame(doc, state.pageId, preset, { beside: top, center });
      made = result.id;
      return result.doc;
    },
  );
  if (made) {
    store.getState().setSelection([made]);
    store.getState().setTool('move');
  }
  return made;
}

export function FramePresetsPanel() {
  const { store } = useEditorContext();
  const [open, setOpen] = useState<Record<string, boolean>>({ Phone: true });
  return (
    <section aria-label="Frame presets" className="border-b border-line px-3 pb-3 pt-2.5">
      <header className="mb-2 flex h-6 items-center">
        <h3 className="ev-section-title">Frame</h3>
      </header>
      <div className="flex flex-col">
        {FRAME_PRESET_GROUPS.map((group) => (
          <div key={group.name}>
            <button
              type="button"
              className="flex h-7 w-full items-center gap-1 text-left text-[11px] font-semibold text-ink"
              aria-expanded={open[group.name] === true}
              onClick={() => setOpen((o) => ({ ...o, [group.name]: !o[group.name] }))}
            >
              <span aria-hidden="true" className="w-3 text-dim">
                {open[group.name] ? '▾' : '▸'}
              </span>
              {group.name}
            </button>
            {open[group.name] && (
              <ul className="m-0 list-none p-0" aria-label={`${group.name} presets`}>
                {group.presets.map((preset) => (
                  <li key={preset.name}>
                    <button
                      type="button"
                      className="flex h-7 w-full items-center justify-between rounded px-4 text-left text-[11px] text-ink hover:bg-field"
                      onClick={() => createPresetFrame(store, preset.name)}
                    >
                      <span className="truncate">{preset.name}</span>
                      <span className="flex-none text-faint">
                        {preset.width}×{preset.height}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

/** "Resize to preset" for selected frames, with buttons for portrait and landscape. */
export function FramePresetRow({ frames }: { frames: readonly FrameNode[] }) {
  const { store } = useEditorContext();
  const first = frames[0];
  if (!first) return null;
  const match = frames.length === 1 ? presetForSize(first.width, first.height) : null;
  const ids = frames.map((frame) => frame.id);
  const landscape = frames.every((frame) => frame.width > frame.height);
  const portrait = frames.every((frame) => frame.height > frame.width);
  const orient = (wantLandscape: boolean): void => {
    const turn = ids.filter((id) => {
      const frame = store.getState().doc.nodes[id] as FrameNode | undefined;
      return frame !== undefined && frame.width !== frame.height && frame.width > frame.height !== wantLandscape;
    });
    if (turn.length > 0) store.getState().apply('Change orientation', (doc) => swapOrientation(doc, turn));
  };
  return (
    <div className="flex items-center gap-1">
      <select
        aria-label="Resize to preset"
        className="ev-field min-w-0 flex-1"
        value={match ? match.preset.name : ''}
        onChange={(event) => {
          const preset = framePreset(event.currentTarget.value);
          if (preset) store.getState().apply('Resize to preset', (doc) => resizeToPreset(doc, ids, preset));
        }}
      >
        <option value="">{match ? match.preset.name : 'Resize to preset…'}</option>
        {FRAME_PRESET_GROUPS.map((group) => (
          <optgroup key={group.name} label={group.name}>
            {group.presets.map((preset) => (
              <option key={preset.name} value={preset.name}>
                {preset.name} ({preset.width}×{preset.height})
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <button type="button" className="ev-icon-button" aria-label="Portrait" aria-pressed={portrait} title="Portrait" onClick={() => orient(false)}>
        <span aria-hidden="true" className="block h-[12px] w-[8px] rounded-[2px] border border-current" />
      </button>
      <button type="button" className="ev-icon-button" aria-label="Landscape" aria-pressed={landscape} title="Landscape" onClick={() => orient(true)}>
        <span aria-hidden="true" className="block h-[8px] w-[12px] rounded-[2px] border border-current" />
      </button>
    </div>
  );
}

/** The lock beside W and H: width and height keep their ratio while it is on. */
export function AspectLockButton({ layers }: { layers: readonly LayerNode[] }) {
  const { store } = useEditorContext();
  const locked = layers.length > 0 && layers.every((layer) => layer.constrainProportions === true);
  return (
    <button
      type="button"
      className="ev-icon-button"
      aria-label="Constrain proportions"
      aria-pressed={locked}
      title={locked ? 'Proportions locked' : 'Constrain proportions'}
      onClick={() => {
        const ids = layers.map((layer) => layer.id);
        store.getState().apply(locked ? 'Unlock proportions' : 'Lock proportions', (doc) => patchNodes(doc, aspectLockPatches(doc, ids, !locked)));
      }}
    >
      <Icon name={locked ? 'lock' : 'unlock'} size={14} />
    </button>
  );
}

/** Whether the frame presets list replaces the empty-selection panel: the Frame tool is active. */
export function useFrameToolActive(): boolean {
  return useEditor((s) => s.tool === 'frame');
}


