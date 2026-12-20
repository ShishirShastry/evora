import {
  applyToPoint,
  getLocalMatrix,
  invert,
  isVector,
  moveVertices,
  patchNodes,
  setNetwork,
  type LayerPatch,
  type NodeId,
  type VectorNode,
  type WindingRule,
} from '../../core';
import { getCommand, type Command } from '../../state/commands';
import { selectedPointCount } from '../../state/editorStore';
import { MIXED, NumberField } from '../components/Fields';
import { useEditor, useEditorContext, useRunCommand } from '../editor/EditorContext';
import { Row, Section, SelectField } from './panelParts';

const RULES: readonly (readonly [WindingRule, string])[] = [
  ['NONZERO', 'Everything inside'],
  ['EVENODD', 'Inner shapes are holes'],
];

/**
 * Properties of vector layers: how overlapping outlines are filled and, for a
 * single vector, the editing of its points. While points are being edited
 * this shows the selected point's position and the point commands.
 */
export function VectorSection({ layers }: { layers: VectorNode[] }) {
  const { store } = useEditorContext();
  const edit = useEditor((s) => s.vectorEdit);
  const run = useRunCommand();
  const single = layers.length === 1 ? (layers[0] as VectorNode) : null;
  const editing = single && edit && edit.id === single.id ? edit : null;
  // Multi-edit: the points of every selected vector are being edited at once.
  const multi = !single && edit && edit.others?.length && layers.every((layer) => layer.id === edit.id || edit.others?.some((part) => part.id === layer.id)) ? edit : null;
  const multiSelected = multi ? selectedPointCount(multi) : 0;
  const multiTotal = multi ? layers.reduce((sum, layer) => sum + layer.network.vertices.length, 0) : 0;
  const first = (layers[0] as VectorNode).windingRule;
  const rule = layers.every((layer) => layer.windingRule === first) ? first : MIXED;

  const setRule = (windingRule: WindingRule): void => {
    const patches: Record<NodeId, LayerPatch> = {};
    for (const layer of layers) patches[layer.id] = { windingRule };
    store.getState().apply('Change fill rule', (doc) => patchNodes(doc, patches));
  };

  // A point's position is shown in the same space as the layer's own X and Y.
  const index = editing && editing.vertices.length === 1 ? (editing.vertices[0] as number) : null;
  const vertex = single && index !== null ? single.network.vertices[index] : undefined;
  const position = single && vertex ? applyToPoint(getLocalMatrix(single), vertex) : null;
  const movePoint = (target: { x?: number; y?: number }): void => {
    if (!single || index === null || !position) return;
    store.getState().apply('Move point', (doc) => {
      const node = doc.nodes[single.id];
      const at = isVector(node) ? node.network.vertices[index] : undefined;
      if (!isVector(node) || !at) return doc;
      const local = applyToPoint(invert(getLocalMatrix(node)), { x: target.x ?? position.x, y: target.y ?? position.y });
      return setNetwork(doc, single.id, moveVertices(node.network, [index], local.x - at.x, local.y - at.y));
    });
  };

  const selected = editing?.vertices.length ?? 0;
  /** Gives the selected points their own corner radius (Figma: per-point radius in vector edit). */
  const setPointRadius = (make: (current: number) => number): void => {
    if (!single || !editing) return;
    const chosen = new Set(editing.vertices);
    store.getState().apply('Change point radius', (doc) => {
      const node = doc.nodes[single.id];
      if (!isVector(node)) return doc;
      const vertices = node.network.vertices.map((vertex, i) => {
        if (!chosen.has(i)) return vertex;
        const radius = Math.max(0, make(vertex.cornerRadius ?? node.cornerRadius ?? 0));
        return { ...vertex, cornerRadius: radius };
      });
      return setNetwork(doc, single.id, { vertices, segments: node.network.segments });
    });
  };
  const button = (id: string, label: string, enabled: boolean) => (
    <button type="button" className="ev-button min-w-0 flex-1 !px-1 text-[11px]" disabled={!enabled} onClick={() => run(getCommand(id) as Command)}>
      {label}
    </button>
  );

  return (
    <Section title="Vector">
      <Row>
        <span className="w-[72px] flex-none truncate text-[11px] text-dim">Fill covers</span>
        <SelectField<WindingRule> label="Fill rule" value={rule} options={RULES} onChange={setRule} />
      </Row>
      {multi && (
        <>
          <Row>
            <button type="button" className="ev-button ev-button-primary flex-1 text-[11px]" aria-pressed onClick={() => run(getCommand('object.editVector') as Command)}>
              Done editing points
            </button>
          </Row>
          <p className="m-0 text-[11px] text-dim" aria-live="polite">
            {multiSelected === 0 ? `${multiTotal} points in ${layers.length} layers. Click one to select it.` : `${multiSelected} of ${multiTotal} points selected in ${layers.length} layers`}
          </p>
          <div className="flex gap-1 rounded-[10px] bg-bg/40 p-1 shadow-[var(--ev-sunk)]">
            {button('vector.corner', 'Corner', multiSelected > 0)}
            {button('vector.smooth', 'Smooth', multiSelected > 0)}
            {button('edit.delete', 'Delete', multiSelected > 0)}
          </div>
        </>
      )}
      {single && (
        <Row>
          <button
            type="button"
            className={`ev-button flex-1 text-[11px] ${editing ? 'ev-button-primary' : ''}`}
            aria-pressed={editing !== null}
            onClick={() => run(getCommand('object.editVector') as Command)}
          >
            {editing ? 'Done editing points' : 'Edit points'}
          </button>
        </Row>
      )}
      {editing && single && (
        <>
          <p className="m-0 text-[11px] text-dim" aria-live="polite">
            {editing.vertices.length === 0
              ? `${single.network.vertices.length} points. Click one to select it.`
              : `${editing.vertices.length} of ${single.network.vertices.length} points selected`}
          </p>
          {position && (
            <Row>
              <NumberField label="Point X position" prefix="X" value={position.x} onCommit={(x) => movePoint({ x })} />
              <NumberField label="Point Y position" prefix="Y" value={position.y} onCommit={(y) => movePoint({ y })} />
            </Row>
          )}
          {selected > 0 && single && (
            <Row>
              <NumberField
                label="Point corner radius"
                prefix="R"
                min={0}
                value={(() => {
                  const radii = (editing?.vertices ?? []).map((i) => single.network.vertices[i]?.cornerRadius ?? single.cornerRadius ?? 0);
                  return radii.every((r) => r === radii[0]) ? (radii[0] ?? 0) : MIXED;
                })()}
                onCommit={(radius) => setPointRadius(() => radius)}
                onCommitEach={(f) => setPointRadius(f)}
              />
              <div className="flex-1" />
            </Row>
          )}
          {/* The point commands: raised keys in a pressed-in tray. */}
          <div className="flex flex-col gap-1 rounded-[10px] bg-bg/40 p-1 shadow-[var(--ev-sunk)]">
            <div className="flex gap-1">
              {button('vector.corner', 'Corner', selected > 0)}
              {button('vector.smooth', 'Smooth', selected > 0)}
            </div>
            <div className="flex gap-1">
              {button('vector.join', 'Join', selected === 2)}
              {button('vector.cut', 'Cut', selected > 0)}
              {button('edit.delete', 'Delete', selected > 0)}
            </div>
          </div>
        </>
      )}
    </Section>
  );
}
