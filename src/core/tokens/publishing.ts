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
    for (const variableId of Object.values(style.boundVariables ?? {})) needVariable(variableId);
  };
  for (const style of Object.values(doc.styles)) if (!style.hiddenFromPublishing) needStyle(style.id);
  for (const variable of Object.values(doc.variables)) if (!hiddenVariable(variable)) needVariable(variable.id);
  for (const node of Object.values(nodes)) {
    for (const id of Object.values(node.styleRefs)) if (id) needStyle(id);
    for (const id of Object.values(node.boundVariables)) needVariable(id);
  }
  const variableCollections: Record<string, VariableCollection> = {};
  for (const collection of Object.values(doc.variableCollections)) {
    if (!collection.hiddenFromPublishing || Object.values(variables).some((variable) => variable.collectionId === collection.id)) variableCollections[collection.id] = collection;
  }
  return { styles, variables, variableCollections };
}
