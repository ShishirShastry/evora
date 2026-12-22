import { motionStyleVariables, motionVariables } from '../prototype/motionTokens';
import type { Document, LayerNode, NodeId, Style, Variable, VariableCollection } from '../document/schema';

/**
 * What of a document's styles and variables is published: all but those
 * hidden from publishing (a variable, a collection or a style), except that
 * a hidden one is still published when something published needs it (a
 * published component uses it, or a published variable or style stands for
 * it), so that what is published is complete.
 */
export function publishedTokens(
  doc: Pick<Document, 'styles' | 'variables' | 'variableCollections'>,
  nodes: Readonly<Record<NodeId, LayerNode>>,
): { styles: Record<string, Style>; variables: Record<string, Variable>; variableCollections: Record<string, VariableCollection> } {
  const hiddenVariable = (variable: Variable): boolean => variable.hiddenFromPublishing === true || doc.variableCollections[variable.collectionId]?.hiddenFromPublishing === true;
  const styles: Record<string, Style> = {};
  const variables: Record<string, Variable> = {};
  const needVariable = (id: string): void => {
    const variable = doc.variables[id];
    if (!variable || variables[id]) return;
    variables[id] = variable;
    for (const value of Object.values(variable.valuesByMode)) if (typeof value === 'object' && value !== null && 'alias' in value) needVariable(value.alias);
  };
  const needStyle = (id: string): void => {
    const style = doc.styles[id];
    if (!style || styles[id]) return;
    styles[id] = style;
    for (const variableId of [...Object.values(style.boundVariables ?? {}), ...motionStyleVariables(style.motion)]) needVariable(variableId);
  };
  for (const style of Object.values(doc.styles)) if (!style.hiddenFromPublishing) needStyle(style.id);
  for (const variable of Object.values(doc.variables)) if (!hiddenVariable(variable)) needVariable(variable.id);
  for (const node of Object.values(nodes)) {
    for (const id of Object.values(node.styleRefs)) if (id) needStyle(id);
    for (const id of Object.values(node.boundVariables)) needVariable(id);
    if (node.type === 'FRAME') {
      for (const id of motionVariables(node.motion)) needVariable(id);
      for (const use of node.motion?.styles ?? []) needStyle(use.styleId);
    }
  }
  const variableCollections: Record<string, VariableCollection> = {};
  for (const collection of Object.values(doc.variableCollections)) {
    if (!collection.hiddenFromPublishing || Object.values(variables).some((variable) => variable.collectionId === collection.id)) variableCollections[collection.id] = collection;
  }
  // Extended collections (extended.ts): one a published component chooses a mode of is needed, even if hidden; one that
  // is published needs what it extends, every variable of the collection it is based on, and what its overrides stand for.
  const modeOwner = new Map<string, string>();
  for (const collection of Object.values(doc.variableCollections)) for (const mode of collection.modes) modeOwner.set(mode.id, collection.id);
  for (const node of Object.values(nodes)) {
    for (const modeId of Object.values(node.variableModes)) {
      const owner = doc.variableCollections[modeOwner.get(modeId) ?? ''];
      if (owner?.extends) variableCollections[owner.id] = owner;
    }
  }
  for (let pass = 0; pass < 30; pass++) {
    let added = false;
    for (const collection of Object.values(variableCollections)) {
      if (!collection.extends) continue;
      const parent = doc.variableCollections[collection.extends.collectionId];
      if (parent && !variableCollections[parent.id]) {
        variableCollections[parent.id] = parent;
        added = true;
      }
      let base = collection;
      for (let step = 0; step < 30 && base.extends && doc.variableCollections[base.extends.collectionId]; step++) base = doc.variableCollections[base.extends.collectionId] as VariableCollection;
      for (const variable of Object.values(doc.variables)) if (variable.collectionId === base.id && !variables[variable.id]) {
        needVariable(variable.id);
        added = true;
      }
      for (const byMode of Object.values(collection.overrides ?? {})) {
        for (const value of Object.values(byMode)) if (typeof value === 'object' && value !== null && 'alias' in value && !variables[value.alias]) {
          needVariable(value.alias);
          added = true;
        }
      }
    }
    for (const variable of Object.values(variables)) {
      const owner = doc.variableCollections[variable.collectionId];
      if (owner && !variableCollections[owner.id]) {
        variableCollections[owner.id] = owner;
        added = true;
      }
    }
    if (!added) break;
  }
  return { styles, variables, variableCollections };
}
