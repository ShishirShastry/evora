import { BLEND_MODES, type BlendMode, type NodeId, type Paint } from '../../core';
import { Icon } from '../components/Icon';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { startCrop } from '../../state/imageCrop';
import { Row, SelectField } from './panelParts';

const BLEND_NAMES: readonly (readonly [BlendMode, string])[] = BLEND_MODES.map((mode) => [mode, mode.charAt(0) + mode.slice(1).toLowerCase().replace(/_/g, ' ')] as const);

/** Whether a paint's Blend row is shown: when asked for, or while its mode is not Normal. */
export function blendShown(paint: Paint, open: boolean): boolean {
  return open || (paint.blendMode ?? 'NORMAL') !== 'NORMAL';
}

/** The button on a paint's row that opens its "Blend" row (Figma's paint blend mode). */
export function BlendButton({ name, paint, open, onToggle }: { name: string; paint: Paint; open: boolean; onToggle: (open: boolean) => void }) {
  const mode = paint.blendMode ?? 'NORMAL';
  const shown = blendShown(paint, open);
  return (
    <button
      type="button"
      className="ev-icon-button"
      aria-label={`${name} blend mode`}
      aria-expanded={shown}
      title={`Blend mode: ${BLEND_NAMES.find(([value]) => value === mode)?.[1] ?? 'Normal'}`}
      onClick={() => onToggle(!shown)}
    >
      <Icon name="blend" size={14} />
    </button>
  );
}

/** A paint's own blend mode: how it mixes with the paints and layers beneath it. Normal is kept as no mode at all. */
export function BlendRow({ name, paint, onChange }: { name: string; paint: Paint; onChange: (next: Paint) => void }) {
  return (
    <Row>
      <SelectField<BlendMode>
        label={`${name} blend`}
        value={paint.blendMode ?? 'NORMAL'}
        options={BLEND_NAMES}
        onChange={(blendMode) => {
          const next = { ...paint } as Paint;
          if (blendMode === 'NORMAL') delete next.blendMode;
          else next.blendMode = blendMode;
          onChange(next);
        }}
      />
    </Row>
  );
}

/**
 * The image paint's Crop button: crop mode on the canvas (the image that
 * fills or fits becomes a crop of what it shows). For a tiled image the
 * button shows the tile handle instead. Pressed again, or Enter, applies.
 */
export function CropButton({ name, id, paintKey, index, tiled }: { name: string; id: NodeId; paintKey: 'fills' | 'strokes'; index: number; tiled: boolean }) {
  const { store } = useEditorContext();
  const paintEdit = useEditor((s) => s.paintEdit);
  const active = paintEdit !== null && paintEdit.id === id && paintEdit.key === paintKey && paintEdit.index === index;
  return (
    <button
      type="button"
      className={`ev-button !h-7 flex-none !px-2.5 text-[11px] ${active ? 'ev-button-primary' : ''}`}
      aria-label={tiled ? `Edit tile size of ${name} on the canvas` : `Crop ${name}`}
      aria-pressed={active}
      title={active ? 'Apply (Enter)' : tiled ? 'Drag the tile handle on the canvas' : 'Crop the image on the canvas'}
      onClick={() => (active ? store.getState().setPaintEdit(null) : void startCrop(store, { id, key: paintKey, index }))}
    >
      <span className="flex items-center gap-1">
        <Icon name="crop" size={12} />
        {active ? 'Done' : tiled ? 'Tile' : 'Crop'}
      </span>
    </button>
  );
}
