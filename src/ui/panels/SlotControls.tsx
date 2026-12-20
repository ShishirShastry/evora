import {
  canMakeSlot,
  getAncestorIds,
  slotLimitViolations,
  clearSlot,
  createInstance,
  isPreferred,
  listComponents,
  listSlots,
  makeSlot,
  resetSlot,
  slotMirror,
  slotOf,
  unmakeSlot,
  type ComponentProp,
  type Document,
  type FrameNode,
  type NodeId,
} from '../../core';
import type { EditorStore } from '../../state/editorStore';
import { Row, Section } from './panelParts';

/**
 * Slots in the Properties panel: on an instance, a row for each slot (how
 * many layers it holds, whether it was modified, add a preferred instance,
 * reset, delete contents); on a frame of a main component, Convert to slot;
 * on a layer inside an instance's slot, a note that it is the instance's own.
 */

const KEY = 'ev-button !h-6 flex-auto !px-2 !text-[11px]';

/** Adds an instance of a component at the end of an instance's slot. */
export function addToSlot(doc: Document, instanceId: NodeId, propId: string, componentId: NodeId): Document {
  const frame = slotMirror(doc, instanceId, propId);
  if (!frame) return doc;
  return createInstance(doc, componentId, { parentId: frame.id, at: { x: 0, y: 0 } })?.doc ?? doc;
}

/**
 * The components a slot's add menu offers: with "Only allow preferred
 * instances", the preferred ones; otherwise every component, the preferred
 * first. Never one the instance is inside.
 */
export function slotOffers(doc: Document, instanceId: NodeId, prop: ComponentProp): { id: NodeId; name: string; preferred: boolean }[] {
  // Nor one an instance it is in shows: a component cannot hold itself.
  const above = new Set<NodeId>();
  for (const id of [instanceId, ...getAncestorIds(doc, instanceId)]) {
    above.add(id);
    const node = doc.nodes[id];
    if (node?.type === 'FRAME' && node.componentId) {
      above.add(node.componentId);
      const parent = doc.nodes[node.componentId]?.parentId;
      if (parent) above.add(parent);
    }
  }
  return listComponents(doc)
    .filter((component) => !above.has(component.id))
    .map((component) => ({ id: component.id, name: component.name, preferred: isPreferred(doc, prop, component.id) }))
    .filter((entry) => entry.preferred || !prop.allowPreferredValuesOnly)
    .sort((a, b) => Number(b.preferred) - Number(a.preferred));
}

/** The limits of a slot in words, for its row: "2 layers (1–3)". */
function limitText(prop: ComponentProp): string {
  const { minChildren: min, maxChildren: max } = prop;
  if (min !== undefined && max !== undefined) return min === max ? `exactly ${min}` : `${min}–${max}`;
  if (min !== undefined) return `at least ${min}`;
  if (max !== undefined) return `at most ${max}`;
  return '';
}

/** One slot of an instance, among its properties. */
export function SlotControl({ store, doc, instance, prop, label }: { store: EditorStore; doc: Document; instance: FrameNode; prop: ComponentProp; label: string }) {
  const apply = (name: string, change: (d: Document) => Document): void => store.getState().apply(name, change);
  const slot = listSlots(doc, instance.id).find((entry) => entry.prop.id === prop.id);
  const count = slot?.childIds.length ?? 0;
  const offered = slotOffers(doc, instance.id, prop);
  const broken = slotLimitViolations(doc, instance.id, prop.id);
  const limits = limitText(prop);
  const limited = limits !== '' || prop.allowPreferredValuesOnly === true;
  return (
    <div role="group" aria-label={`Slot ${prop.name}`} className="flex flex-col gap-1" title={prop.description}>
      <Row>
        <span className="min-w-0 flex-1 truncate text-dim" title={prop.description ? `${prop.name}: ${prop.description}` : prop.name}>
          {prop.name}
        </span>
        <span className="text-[11px] text-faint">
          {count === 1 ? '1 layer' : `${count} layers`}
          {limits && ` (${limits})`}
        </span>
        {limited && (
          // Figma's mark: a green check when the slot keeps its limits, an orange warning when not.
          <span
            role="status"
            aria-label={`Limits of slot ${prop.name}`}
            title={broken.length === 0 ? 'Within its limits' : broken.map((entry) => ({ BELOW_MIN: 'Too few layers', ABOVE_MAX: 'Too many layers', HAS_NON_PREFERRED: 'Holds layers that are not preferred instances' })[entry]).join('. ')}
            className={`text-[11px] ${broken.length === 0 ? 'text-success' : 'text-warning'}`}
          >
            {broken.length === 0 ? '✓' : '⚠'}
          </span>
        )}
        {slot?.modified && <span className="text-[11px] text-accent">Modified</span>}
      </Row>
      <div className="flex flex-wrap gap-1.5">
        {offered.length > 0 && (
          <select
            aria-label={`${label}: add to slot ${prop.name}`}
            className="ev-field min-w-0 flex-1"
            value=""
            onChange={(event) => {
              const componentId = event.currentTarget.value;
              if (componentId) apply('Add to slot', (d) => addToSlot(d, instance.id, prop.id, componentId));
            }}
          >
            <option value="">Add instance…</option>
            {offered.map((component) => (
              <option key={component.id} value={component.id}>
                {component.preferred && !prop.allowPreferredValuesOnly ? '★ ' : ''}
                {component.name}
              </option>
            ))}
          </select>
        )}
        <button type="button" className={KEY} aria-label={`Reset slot ${prop.name}`} disabled={!slot?.modified} onClick={() => apply('Reset slot', (d) => resetSlot(d, instance.id, prop.id))}>
          Reset slot
        </button>
        <button type="button" className={KEY} aria-label={`Delete contents of slot ${prop.name}`} disabled={count === 0} onClick={() => apply('Delete slot contents', (d) => clearSlot(d, instance.id, prop.id))}>
          Delete contents
        </button>
      </div>
    </div>
  );
}

/** Convert to slot / Remove slot, for a frame of a main component. Null where neither applies. */
export function MakeSlotButton({ store, doc, frameId }: { store: EditorStore; doc: Document; frameId: NodeId }) {
  const node = doc.nodes[frameId];
  const apply = (name: string, change: (d: Document) => Document): void => store.getState().apply(name, change);
  if (node && node.type === 'FRAME' && node.sourceId === null && typeof node.propRefs.slot === 'string') {
    return (
      <button type="button" className={KEY} aria-label="Remove slot" onClick={() => apply('Remove slot', (d) => unmakeSlot(d, frameId))}>
        Remove slot
      </button>
    );
  }
  if (!canMakeSlot(doc, frameId)) return null;
  return (
    <button type="button" className={KEY} aria-label="Convert to slot" onClick={() => apply('Convert to slot', (d) => makeSlot(d, frameId)?.doc ?? d)}>
      Convert to slot
    </button>
  );
}

/** For a layer in an instance's slot, or the slot itself: its slot, what can be done with it. Null elsewhere. */
export function SlotLayerSection({ store, doc, layerId }: { store: EditorStore; doc: Document; layerId: NodeId }) {
  const slot = slotOf(doc, layerId);
  if (!slot || slot.instance.componentId === null) return null;
  const prop = listSlots(doc, slot.instance.id).find((entry) => entry.prop.id === slot.propId)?.prop;
  if (!prop) return null;
  return (
    <Section title="Slot">
      <p role="note" aria-label="In a slot" className="m-0 text-[11px] leading-[1.45] text-dim">
        {layerId === slot.frame.id
          ? `The slot “${prop.name}” of “${slot.instance.name}”. Add, remove, reorder and edit layers in it: they belong to this instance.`
          : `This layer is in the slot “${prop.name}” of “${slot.instance.name}”: it belongs to this instance and can be edited, moved or removed.`}
      </p>
      <SlotControl store={store} doc={doc} instance={slot.instance} prop={prop} label={slot.instance.name} />
    </Section>
  );
}
