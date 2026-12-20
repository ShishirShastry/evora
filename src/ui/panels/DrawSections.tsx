import { useSyncExternalStore } from 'react';
import { patchNodes, type LayerNode, type LayerPatch, type NodeId, type RepeatSettings, type TextNode, type TextPathSettings, type VectorNode } from '../../core';
import { BUILT_IN_BRUSHES, type StrokeBrush } from '../../core/vector/brushes';
import { brushWeight, currentBrush, setCurrentBrush, subscribeDrawSettings } from '../../state/drawSettings';
import { NumberField } from '../components/Fields';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { Row, Section, SelectField, shared } from './panelParts';

const LABEL = 'w-[72px] flex-none truncate text-[11px] text-dim';
const NONE = 'none';
const BRUSH_OPTIONS: readonly (readonly [string, string])[] = [[NONE, 'None'], ...BUILT_IN_BRUSHES.map((b) => [b.id, `${b.name} (${b.kind === 'STRETCH' ? 'stretch' : 'scatter'})`] as const)];

function useSetEach() {
  const { store } = useEditorContext();
  return <T extends LayerNode>(label: string, layers: readonly T[], make: (layer: T) => LayerPatch): void => {
    const patches: Record<NodeId, LayerPatch> = {};
    for (const layer of layers) patches[layer.id] = make(layer);
    store.getState().apply(label, (doc) => patchNodes(doc, patches));
  };
}

/** The brush on the selected vectors' strokes: which brush, and a scatter brush's size, spacing, angle and jitter. */
export function BrushSection({ layers }: { layers: readonly VectorNode[] }) {
  const setEach = useSetEach();
  if (layers.length === 0) return null;
  const id = shared(layers, (layer) => (layer as VectorNode).strokeBrush?.id ?? NONE);
  const first = layers[0]?.strokeBrush ?? null;
  const scatter = first && BUILT_IN_BRUSHES.find((b) => b.id === first.id)?.kind === 'SCATTER';
  const setKey = (key: 'size' | 'spacing' | 'angle' | 'jitter', value: number): void =>
    setEach('Change brush', layers, (layer) => (layer.strokeBrush ? { strokeBrush: { ...layer.strokeBrush, [key]: value } } : {}));
  const defaults = first ? BUILT_IN_BRUSHES.find((b) => b.id === first.id)?.defaults : undefined;
  return (
    <Section title="Brush">
      <Row>
        <span className={LABEL}>Brush</span>
        <SelectField<string>
          label="Brush"
          value={id === NONE || typeof id !== 'string' ? (id === NONE ? NONE : NONE) : id}
          options={BRUSH_OPTIONS}
          onChange={(value) => setEach(value === NONE ? 'Remove brush' : 'Change brush', layers, (layer) => ({ strokeBrush: value === NONE ? undefined : { ...(layer.strokeBrush ?? {}), id: value } }))}
        />
      </Row>
      {scatter && first && (
        <>
          <Row>
            <NumberField label="Brush size" prefix="Size" min={0.05} max={50} value={first.size ?? defaults?.size ?? 1} onCommit={(v) => setKey('size', v)} />
            <NumberField label="Brush spacing" prefix="Gap" min={0.1} max={20} value={first.spacing ?? defaults?.spacing ?? 1.5} onCommit={(v) => setKey('spacing', v)} />
          </Row>
          <Row>
            <NumberField label="Brush angle" prefix="Angle" min={-360} max={360} value={first.angle ?? defaults?.angle ?? 0} onCommit={(v) => setKey('angle', v)} />
            <NumberField label="Brush jitter" prefix="Jitter" min={0} max={1} value={first.jitter ?? defaults?.jitter ?? 0} onCommit={(v) => setKey('jitter', v)} />
          </Row>
        </>
      )}
    </Section>
  );
}

/** The Brush tool's own settings, shown while it is the tool in hand. */
export function BrushToolSection() {
  const tool = useEditor((s) => s.tool);
  return tool === 'brush' ? <BrushToolFields /> : null;
}

function BrushToolFields() {
  const brush = useSyncExternalStore(subscribeDrawSettings, currentBrush);
  const weight = useSyncExternalStore(subscribeDrawSettings, brushWeight);
  return (
    <Section title="Brush tool">
      <Row>
        <span className={LABEL}>Brush</span>
        <SelectField<string> label="Brush tool brush" value={brush.id} options={BRUSH_OPTIONS.slice(1)} onChange={(value) => setCurrentBrush({ id: value } as StrokeBrush)} />
      </Row>
      <Row>
        <NumberField label="Brush tool weight" prefix="Weight" min={0.1} max={500} value={weight} onCommit={(v) => setCurrentBrush(brush, v)} />
      </Row>
    </Section>
  );
}

type Side = NonNullable<TextPathSettings['side']>;
type Align = NonNullable<TextPathSettings['align']>;

/** Text on a path: where it starts, which side, how it is aligned, and how far off the path. */
export function TextPathSection({ layers }: { layers: readonly TextNode[] }) {
  const setEach = useSetEach();
  const on = layers.filter((layer) => layer.textPath);
  if (on.length === 0 || on.length !== layers.length) return null;
  const set = (patch: Partial<TextPathSettings>): void => setEach('Change text path', on, (layer) => ({ textPath: { ...(layer.textPath as TextPathSettings), ...patch } }));
  const first = on[0]?.textPath as TextPathSettings;
  return (
    <Section title="Text on path">
      <Row>
        <NumberField label="Path offset" prefix="Offset %" min={0} max={100} value={Math.round((first.offset ?? 0) * 1000) / 10} onCommit={(v) => set({ offset: v / 100 })} />
        <NumberField label="Baseline shift" prefix="Shift" value={first.baselineShift ?? 0} onCommit={(v) => set({ baselineShift: v })} />
      </Row>
      <Row>
        <SelectField<Side> label="Path side" value={first.side ?? 'ABOVE'} options={[['ABOVE', 'Above'], ['BELOW', 'Below (flipped)']]} onChange={(side) => set({ side })} />
        <SelectField<Align> label="Path alignment" value={first.align ?? 'START'} options={[['START', 'Start'], ['CENTER', 'Centre'], ['END', 'End']]} onChange={(align) => set({ align })} />
      </Row>
    </Section>
  );
}

/** A live repeat: count, step and turn for a row; count, sweep and centre for a circle. */
export function RepeatSection({ layers }: { layers: readonly LayerNode[] }) {
  const setEach = useSetEach();
  const on = layers.filter((layer) => layer.repeat);
  if (on.length === 0 || on.length !== layers.length) return null;
  const first = on[0]?.repeat as RepeatSettings;
  const set = (patch: Partial<RepeatSettings>): void => setEach('Change repeat', on, (layer) => ({ repeat: { ...(layer.repeat as RepeatSettings), ...patch } }));
  return (
    <Section title={first.kind === 'LINEAR' ? 'Repeat (row)' : 'Repeat (radial)'}>
      <Row>
        <NumberField label="Repeat count" prefix="Count" min={2} max={500} value={first.count} onCommit={(v) => set({ count: Math.round(v) })} />
        <NumberField label="Repeat angle" prefix="Angle" min={-3600} max={3600} value={first.angle ?? (first.kind === 'RADIAL' ? 360 : 0)} onCommit={(v) => set({ angle: v })} />
      </Row>
      {first.kind === 'LINEAR' ? (
        <Row>
          <NumberField label="Repeat step X" prefix="X" value={first.dx ?? (on[0] as LayerNode).width + 10} onCommit={(v) => set({ dx: v })} />
          <NumberField label="Repeat step Y" prefix="Y" value={first.dy ?? 0} onCommit={(v) => set({ dy: v })} />
        </Row>
      ) : (
        <Row>
          <NumberField label="Repeat centre X" prefix="CX" value={first.cx ?? 0} onCommit={(v) => set({ cx: v })} />
          <NumberField label="Repeat centre Y" prefix="CY" value={first.cy ?? -Math.max((on[0] as LayerNode).height, 1)} onCommit={(v) => set({ cy: v })} />
        </Row>
      )}
      <Row>
        <button type="button" className="ev-button flex-1 text-[11px]" onClick={() => setEach('Remove repeat', on, () => ({ repeat: undefined }))}>
          Remove repeat
        </button>
      </Row>
    </Section>
  );
}
