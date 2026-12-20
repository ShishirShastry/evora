import { patchNodes, setNetwork, type LayerNode, type LayerPatch, type NodeId, type VectorNode } from '../../core';
import { displayNetworkOf } from '../../core/vector/pathEffects';
import { NumberField } from '../components/Fields';
import { useEditorContext } from '../editor/EditorContext';
import { Row, Section, SelectField, shared } from './panelParts';

type MaskType = 'ALPHA' | 'VECTOR' | 'LUMINANCE';
const MASK_TYPES: readonly (readonly [MaskType, string])[] = [
  ['ALPHA', 'Alpha'],
  ['VECTOR', 'Vector (outline)'],
  ['LUMINANCE', 'Luminance'],
];

function useSetEach() {
  const { store } = useEditorContext();
  return <T extends LayerNode>(label: string, layers: readonly T[], make: (layer: T) => LayerPatch): void => {
    const patches: Record<NodeId, LayerPatch> = {};
    for (const layer of layers) patches[layer.id] = make(layer);
    store.getState().apply(label, (doc) => patchNodes(doc, patches));
  };
}

/** Mask type (alpha, vector, luminance, as in Figma) and Evora's "Invert mask". */
export function MaskSection({ layers }: { layers: readonly LayerNode[] }) {
  const setEach = useSetEach();
  const masks = layers.filter((layer) => layer.isMask);
  if (masks.length === 0 || masks.length !== layers.length) return null;
  const inverted = masks.every((layer) => layer.maskInverted === true);
  return (
    <Section title="Mask">
      <Row>
        <span className="w-[72px] flex-none truncate text-[11px] text-dim">Type</span>
        <SelectField<MaskType>
          label="Mask type"
          value={shared(masks, (layer) => layer.maskType ?? 'ALPHA')}
          options={MASK_TYPES}
          onChange={(maskType) => setEach('Change mask type', masks, () => ({ maskType: maskType === 'ALPHA' ? undefined : maskType }))}
        />
      </Row>
      <label className="flex h-6 cursor-pointer items-center gap-2 text-[11px] text-ink">
        <input
          type="checkbox"
          aria-label="Invert mask"
          checked={inverted}
          onChange={(event) => {
            const on = event.currentTarget.checked;
            setEach(on ? 'Invert mask' : 'Uninvert mask', masks, () => ({ maskInverted: on ? true : undefined }));
          }}
        />
        Invert (show what the mask does not cover)
      </label>
    </Section>
  );
}

/**
 * Offset path and Simplify as live effects on vectors: change or remove them
 * at any time; the points stay as drawn. "Apply" bakes them in.
 */
export function PathEffectsSection({ layers }: { layers: readonly VectorNode[] }) {
  const { store } = useEditorContext();
  const setEach = useSetEach();
  if (layers.length === 0) return null;
  const offset = shared(layers, (layer) => (layer as VectorNode).pathEffects?.offset ?? 0);
  const simplify = shared(layers, (layer) => (layer as VectorNode).pathEffects?.simplify ?? 0);
  const any = layers.some((layer) => (layer.pathEffects?.offset ?? 0) !== 0 || (layer.pathEffects?.simplify ?? 0) > 0);
  const set = (key: 'offset' | 'simplify', make: (current: number) => number): void =>
    setEach(key === 'offset' ? 'Offset path' : 'Simplify path', layers, (layer) => {
      const next = { ...(layer.pathEffects ?? {}), [key]: make(layer.pathEffects?.[key] ?? 0) };
      if (!next.offset) delete next.offset;
      if (!next.simplify || next.simplify < 0) delete next.simplify;
      return { pathEffects: next.offset !== undefined || next.simplify !== undefined ? next : undefined } as LayerPatch;
    });
  const bake = (): void =>
    store.getState().apply('Apply path effects', (doc) => {
      let next = doc;
      for (const layer of layers) {
        const node = next.nodes[layer.id] as VectorNode | undefined;
        if (!node || node.type !== 'VECTOR' || !node.pathEffects) continue;
        const network = displayNetworkOf(node);
        next = patchNodes(next, { [layer.id]: { pathEffects: undefined } as LayerPatch });
        next = setNetwork(next, layer.id, network);
      }
      return next;
    });
  return (
    <Section title="Path effects">
      <Row>
        <NumberField
          label="Offset path"
          prefix="Offset"
          value={offset}
          onCommit={(value) => set('offset', () => value)}
          onCommitEach={(f) => set('offset', f)}
        />
        <NumberField
          label="Simplify tolerance"
          prefix="Simplify"
          min={0}
          max={100}
          value={simplify}
          onCommit={(value) => set('simplify', () => value)}
          onCommitEach={(f) => set('simplify', f)}
        />
      </Row>
      {any && (
        <Row>
          <button type="button" className="ev-button flex-1 text-[11px]" onClick={bake}>
            Apply to points
          </button>
          <button type="button" className="ev-button flex-1 text-[11px]" onClick={() => setEach('Remove path effects', layers, () => ({ pathEffects: undefined }) as LayerPatch)}>
            Remove
          </button>
        </Row>
      )}
    </Section>
  );
}
