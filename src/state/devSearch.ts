import {
  annotationsOn,
  cssColor,
  devStatusList,
  getPageIdOf,
  getPages,
  isComponent,
  isFrame,
  isLayer,
  libraryOf,
  listComponents,
  listStyles,
  listVariables,
  nodesThat,
  setOf,
  type Document,
  type NodeId,
  type Paint,
  type Style,
  type Variable,
  type VariableValue,
} from '../core';
import { layerKinds, searchLayers, selectResults } from './layerSearch';
import type { EditorStore } from './editorStore';

/**
 * Developer Mode's search: everything in a file a developer looks for by
 * name, in one list. Layers are found as the layers panel finds them
 * (`searchLayers`, their text too); beside them are the components, the
 * styles, the variables, the layers marked for development and the notes.
 */

export type DevSearchKind = 'READY' | 'COMPONENT' | 'LAYER' | 'STYLE' | 'VARIABLE' | 'ANNOTATION';

/** The kinds, in the order their results are listed. */
export const DEV_SEARCH_KINDS: readonly { kind: DevSearchKind; label: string }[] = [
  { kind: 'READY', label: 'Ready' },
  { kind: 'COMPONENT', label: 'Components' },
  { kind: 'STYLE', label: 'Styles' },
  { kind: 'VARIABLE', label: 'Variables' },
  { kind: 'ANNOTATION', label: 'Annotations' },
  { kind: 'LAYER', label: 'Layers' },
];

export interface DevSearchResult {
  kind: DevSearchKind;
  /** The layer it is (or a note is on), or the style's or variable's own ID. */
  id: string;
  title: string;
  /** The one of a layer's notes that was found. */
  annotationId?: string;
}

/**
 * What matches, kind by kind. With one kind chosen and nothing typed,
 * everything of that kind is listed, except layers: that would be the file.
 */
export function searchDev(doc: Document, query: string, only: DevSearchKind | null = null): DevSearchResult[] {
  const needle = query.trim().toLowerCase();
  if (needle === '' && (only === null || only === 'LAYER')) return [];
  const has = (...texts: (string | undefined)[]): boolean => needle === '' || texts.some((text) => text !== undefined && text.toLowerCase().includes(needle));
  const out: DevSearchResult[] = [];
  const wants = (kind: DevSearchKind): boolean => only === null || only === kind;

  if (wants('READY')) {
    for (const { layer } of devStatusList(doc, { statuses: ['READY', 'CHANGED'] })) if (has(layer.name, layer.devHandoff?.note)) out.push({ kind: 'READY', id: layer.id, title: layer.name });
  }
  if (wants('COMPONENT')) {
    // A set is one result; its variants are listed when what is typed is in their own names.
    const found: DevSearchResult[] = [];
    for (const id of nodesThat(doc.nodes, 'component sets', (node) => isFrame(node) && node.kind === 'COMPONENT_SET')) {
      const set = doc.nodes[id];
      if (isFrame(set) && has(set.name, set.description)) found.push({ kind: 'COMPONENT', id, title: set.name });
    }
    for (const component of listComponents(doc)) {
      const set = setOf(doc, component.id);
      if (set ? needle !== '' && has(component.name, component.description) : has(component.name, component.description)) found.push({ kind: 'COMPONENT', id: component.id, title: set ? `${set.name} / ${component.name}` : component.name });
    }
    // Names that begin with what was typed come first.
    const rank = (result: DevSearchResult): number => (needle !== '' && result.title.toLowerCase().startsWith(needle) ? 0 : 1);
    out.push(...found.sort((a, b) => rank(a) - rank(b) || byName.compare(a.title, b.title)));
  }
  if (wants('STYLE')) for (const style of listStyles(doc)) if (has(style.name, style.description)) out.push({ kind: 'STYLE', id: style.id, title: style.name });
  if (wants('VARIABLE')) for (const variable of listVariables(doc)) if (has(variable.name, variable.description, ...Object.values(variable.codeSyntax ?? {}))) out.push({ kind: 'VARIABLE', id: variable.id, title: variable.name });
  if (wants('ANNOTATION')) {
    for (const page of getPages(doc)) for (const { layerId, annotation } of annotationsOn(doc, page.id)) if (has(annotation.text)) out.push({ kind: 'ANNOTATION', id: layerId, title: annotation.text, annotationId: annotation.id });
  }
  if (wants('LAYER')) {
    for (const result of searchLayers(doc, query.trim(), { scope: 'FILE', pageId: '', textContent: true })) {
      const node = doc.nodes[result.id];
      // Components are listed as such.
      if (only === null && isFrame(node) && (node.kind === 'COMPONENT' || node.kind === 'COMPONENT_SET')) continue;
      out.push({ kind: 'LAYER', id: result.id, title: result.matchedIn === 'text' && node?.type === 'TEXT' ? node.characters : result.name });
    }
  }
  return out;
}

const byName = new Intl.Collator();

/** Where a result is, for the line under its name. Asked for the rows in view only. */
export function devResultPlace(doc: Document, result: DevSearchResult): string {
  if (result.kind === 'STYLE') return `${STYLE_NAMES[doc.styles[result.id]?.type ?? 'PAINT'] ?? 'Style'} style`;
  if (result.kind === 'VARIABLE') return doc.variableCollections[doc.variables[result.id]?.collectionId ?? '']?.name ?? '';
  const library = libraryOf(doc, result.id);
  if (library) return `Library ${library.name}`;
  const names: string[] = [];
  let node = doc.nodes[result.id];
  if (result.kind === 'ANNOTATION' && node) names.push(node.name);
  while (isLayer(node)) {
    node = doc.nodes[node.parentId];
    if (node) names.unshift(node.name);
  }
  return names.join(' / ');
}

const STYLE_NAMES: Record<string, string> = { PAINT: 'Colour', TEXT: 'Text', EFFECT: 'Effect', GRID: 'Grid', MOTION: 'Motion' };

/**
 * Goes to a layer: its page, selected and in view. A component from a
 * library is in another file, so its first instance is shown instead.
 * False when there is nowhere to go.
 */
export function goToDevResult(store: EditorStore, result: DevSearchResult): boolean {
  if (result.kind === 'STYLE' || result.kind === 'VARIABLE') return false;
  const { doc } = store.getState();
  const id = libraryOf(doc, result.id) ? firstInstance(doc, result.id) : result.id;
  return id !== null && goToLayer(store, id);
}

export function goToLayer(store: EditorStore, id: NodeId): boolean {
  const { doc } = store.getState();
  const node = doc.nodes[id];
  const pageId = getPageIdOf(doc, id);
  if (!isLayer(node) || pageId === null || libraryOf(doc, id)) return false;
  selectResults(store, [{ id, name: node.name, pageId, pageName: doc.nodes[pageId]?.name ?? '', path: [], kinds: layerKinds(node), matchedIn: 'name' }]);
  return true;
}

/** An instance on the file's own pages of a component, or of any variant of a set. */
function firstInstance(doc: Document, componentId: NodeId): NodeId | null {
  for (const id of nodesThat(doc.nodes, 'instances', (node) => isFrame(node) && node.kind === 'INSTANCE')) {
    const shown = (doc.nodes[id] as { componentId?: NodeId | null } | undefined)?.componentId;
    if (!shown || (shown !== componentId && !(isComponent(doc.nodes[shown]) && setOf(doc, shown)?.id === componentId))) continue;
    if (!libraryOf(doc, id)) return id;
  }
  return null;
}

// ------------------------------------------------------------------ what a style or variable is

/** The layers on the file's pages that use a style or a variable: directly, in a stretch of text, or (a variable) through a style. */
export function layersUsing(doc: Document, kind: 'STYLE' | 'VARIABLE', id: string): NodeId[] {
  const styles = new Set<string>(kind === 'STYLE' ? [id] : Object.values(doc.styles).filter((style) => Object.values(style.boundVariables ?? {}).includes(id)).map((style) => style.id));
  const variables = new Set<string>(kind === 'VARIABLE' ? [id] : []);
  const anyOf = (record: Readonly<Record<string, unknown>> | undefined, wanted: ReadonlySet<string>): boolean => {
    if (wanted.size > 0) for (const key in record) if (wanted.has(record[key] as string)) return true;
    return false;
  };
  const out: NodeId[] = [];
  // Only layers that use any style or variable at all are looked at.
  for (const nodeId of nodesThat(doc.nodes, 'uses styles or variables', usesTokens)) {
    const node = doc.nodes[nodeId];
    if (!isLayer(node)) continue;
    const uses =
      anyOf(node.styleRefs as Record<string, unknown>, styles) ||
      anyOf(node.boundVariables, variables) ||
      (node.type === 'TEXT' && node.styleRanges.some((range) => (range.textStyleId !== undefined && styles.has(range.textStyleId)) || anyOf(range.boundVariables, variables)));
    if (uses && !libraryOf(doc, nodeId)) out.push(nodeId);
  }
  return out;
}

const usesTokens = (node: Document['nodes'][string]): boolean => {
  if (!isLayer(node)) return false;
  for (const _ in node.styleRefs) return true;
  for (const _ in node.boundVariables) return true;
  return node.type === 'TEXT' && node.styleRanges.some((range) => range.textStyleId !== undefined || range.boundVariables !== undefined);
};

/** One line of what a style or variable is: a mode's value, a paint, the type settings. */
export interface TokenLine {
  label: string;
  value: string;
  /** A CSS colour to show beside it. */
  swatch?: string;
}

const round = (value: number): number => Math.round(value * 100) / 100;

function valueLine(doc: Document, label: string, value: VariableValue | undefined): TokenLine {
  if (value === undefined) return { label, value: '—' };
  if (typeof value !== 'object') return { label, value: typeof value === 'number' ? String(round(value)) : String(value) };
  if ('alias' in value) return { label, value: `→ ${doc.variables[value.alias]?.name ?? 'a missing variable'}` };
  if ('easing' in value) return { label, value: String(value.easing) };
  const css = cssColor(value, value.a);
  return { label, value: css, swatch: css };
}

/** The value of a variable in each of its modes. */
export function variableLines(doc: Document, variable: Variable): TokenLine[] {
  const modes = doc.variableCollections[variable.collectionId]?.modes ?? [];
  return modes.map((mode) => valueLine(doc, modes.length === 1 ? 'Value' : mode.name, variable.valuesByMode[mode.id]));
}

function paintLine(label: string, paint: Paint): TokenLine {
  if (paint.type !== 'SOLID') return { label, value: paint.type === 'IMAGE' ? 'Image' : `${paint.type.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())}` };
  const css = cssColor(paint.color, paint.opacity);
  return { label, value: css, swatch: css };
}

/** What a style sets. */
export function styleLines(style: Style): TokenLine[] {
  if (style.type === 'PAINT') return style.paints.map((paint, index) => paintLine(style.paints.length === 1 ? 'Colour' : `Colour ${index + 1}`, paint));
  if (style.type === 'TEXT') {
    const { fontFamily, fontSize, fontWeight, italic, lineHeight, letterSpacing } = style.text;
    return [
      { label: 'Font', value: `${fontFamily} ${fontWeight}${italic ? ' italic' : ''}` },
      { label: 'Size', value: `${round(fontSize)}px` },
      { label: 'Line height', value: lineHeight === null ? 'Auto' : `${round(lineHeight)}px` },
      ...(letterSpacing ? [{ label: 'Tracking', value: `${round(letterSpacing)}px` }] : []),
    ];
  }
  if (style.type === 'EFFECT') return style.effects.map((effect, index) => ({ label: `Effect ${index + 1}`, value: effect.type.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) }));
  return [];
}
