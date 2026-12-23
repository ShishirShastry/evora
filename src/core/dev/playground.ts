import { isComponent, isInstance, propsOf } from '../components/instances';
import { patchNodes } from '../document/mutate';
import { isFrame, type Document, type FrameNode, type NodeId } from '../document/schema';
import { restoreLayout } from '../layout/restore';
import { createInstance } from '../ops/components';
import { addPage } from '../ops/pages';
import { defaultVariant } from '../ops/variantTools';
import type { TextMeasurer } from '../text/layout';
import { modeFor } from '../tokens/tokens';

/**
 * The component playground: an instance on a page of its own in a copy of
 * the document, to try a component's variants and properties on. The file
 * itself is not changed, so whoever can only view it can do this too.
 */

/** The component a layer gives to try: itself, a set's default variant, or what an instance shows. Null for anything else. */
export function playgroundComponent(doc: Document, id: NodeId): FrameNode | null {
  const node = doc.nodes[id];
  if (!isFrame(node)) return null;
  if (node.kind === 'COMPONENT_SET') return defaultVariant(doc, id);
  const shown = node.kind === 'INSTANCE' ? doc.nodes[node.componentId ?? ''] : node;
  return isComponent(shown) ? shown : null;
}

/**
 * A copy of the document with an instance of the component on a new page. It
 * begins as the instance that was chosen is (its properties and changes), and
 * in the variable modes that apply where the component or instance is.
 */
export function playgroundDocument(doc: Document, id: NodeId, measurer: TextMeasurer): { doc: Document; pageId: NodeId; instanceId: NodeId } | null {
  const component = playgroundComponent(doc, id);
  if (!component) return null;
  const page = addPage(doc, 'Playground');
  const made = createInstance(page.doc, component.id, { parentId: page.id, at: { x: 0, y: 0 } });
  if (!made) return null;
  const variableModes: Record<string, string> = {};
  for (const collectionId in doc.variableCollections) {
    const mode = modeFor(doc, id, collectionId);
    if (mode !== null) variableModes[collectionId] = mode;
  }
  const from = doc.nodes[id];
  // What it holds in slots is its own: in the playground they begin with what the component puts there.
  const slots = new Set(propsOf(doc, component.id).filter((prop) => prop.type === 'SLOT').map((prop) => prop.id));
  const chosen = isInstance(from) ? { overrides: from.overrides, propValues: Object.fromEntries(Object.entries(from.propValues).filter(([prop]) => !slots.has(prop))) } : {};
  const placed = patchNodes(made.doc, { [made.id]: { variableModes, ...chosen } });
  return { doc: restoreLayout(doc, placed, measurer), pageId: page.id, instanceId: made.id };
}
