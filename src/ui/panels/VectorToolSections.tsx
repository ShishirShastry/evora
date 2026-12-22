import { useSyncExternalStore } from 'react';
import { getDescendantIds, normalizeGroups, patchNodes, type BooleanOperationNode, type LayerPatch, type NodeId, type VectorNode } from '../../core';
import { setVectorToolSettings, subscribeVectorToolSettings, vectorToolSettings } from '../../state/vectorToolSettings';
import { ColorField } from '../components/ColorField';
import { NumberField } from '../components/Fields';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { Row, Section } from './panelParts';

const HINT = 'm-0 text-[11px] leading-[1.45] text-dim';

/** The settings of the Paint bucket and the Eraser, and how the Knife is used, shown while one is the tool in hand. */
export function VectorToolSection() {
  const tool = useEditor((s) => s.tool);
  const settings = useSyncExternalStore(subscribeVectorToolSettings, vectorToolSettings);
  if (tool === 'bucket') {
    return (
      <Section title="Paint bucket">
        <Row>
          <ColorField label="Paint bucket colour" value={settings.bucketColor} onChange={(bucketColor) => setVectorToolSettings({ bucketColor })} />
        </Row>
        <p className={HINT}>Click an area to fill it, or drag across several. Hold Alt to remove a fill.</p>
      </Section>
    );
  }
  if (tool === 'eraser') {
    return (
      <Section title="Eraser">
        <Row>
          <NumberField label="Eraser width" prefix="Width" min={0.5} max={2000} value={settings.eraserWidth} onCommit={(eraserWidth) => setVectorToolSettings({ eraserWidth })} />
        </Row>
        <p className={HINT}>Drag over shapes to rub parts out. With layers selected, only those change.</p>
      </Section>
    );
  }
  if (tool === 'cut') {
    return (
      <Section title="Knife">
        <p className={HINT}>Drag a line across shapes to cut them apart, or click a path to cut it there. Hold Shift for a straight angle.</p>
      </Section>
    );
  }
  return null;
}

/** For shapes with areas in colours of their own: a way back to one fill. */
export function RegionFillsSection({ layers }: { layers: readonly VectorNode[] }) {
  const { store } = useEditorContext();
  const on = layers.filter((layer) => layer.regionFills && layer.regionFills.length > 0);
  if (on.length === 0) return null;
  const reset = (): void => {
    const patches: Record<NodeId, LayerPatch> = {};
    for (const layer of on) patches[layer.id] = { regionFills: undefined };
    store.getState().apply('Reset area colours', (doc) => patchNodes(doc, patches));
  };
  return (
    <Section title="Area colours">
      <p className={HINT}>Some areas have a colour of their own. Change them with the Paint bucket.</p>
      <Row>
        <button type="button" className="ev-button flex-1 text-[11px]" onClick={reset}>
          Reset area colours
        </button>
      </Row>
    </Section>
  );
}

/** What a boolean group combines besides the areas of its shapes: what their strokes cover, and the letters of text. */
export function BooleanContentsFields({ layers }: { layers: readonly BooleanOperationNode[] }) {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const hasText = layers.some((layer) => getDescendantIds(doc, layer.id).some((id) => doc.nodes[id]?.type === 'TEXT'));
  const set = (label: string, patch: LayerPatch): void => {
    const patches: Record<NodeId, LayerPatch> = {};
    for (const layer of layers) patches[layer.id] = patch;
    store.getState().apply(label, (d) => normalizeGroups(patchNodes(d, patches)));
  };
  return (
    <>
      <Check label="Include strokes" checked={layers.every((layer) => layer.includeStrokes === true)} onChange={(on) => set('Change boolean group', { includeStrokes: on ? true : undefined })} />
      {hasText && <Check label="Include text" checked={layers.every((layer) => layer.includeText === true)} onChange={(on) => set('Change boolean group', { includeText: on ? true : undefined })} />}
    </>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex h-6 cursor-pointer items-center gap-2 text-[11px] text-ink">
      <input type="checkbox" className="h-3.5 w-3.5 flex-none cursor-pointer accent-[var(--ev-accent)]" checked={checked} onChange={(event) => onChange(event.currentTarget.checked)} />
      {label}
    </label>
  );
}
