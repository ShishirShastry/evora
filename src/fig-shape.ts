import { getChildIds, getPages, type Document, type NodeId } from './core';

const MOVES = ['NAVIGATE', 'OPEN_OVERLAY', 'SWAP_OVERLAY', 'SCROLL_TO', 'CHANGE_TO', 'CLOSE_OVERLAY'];

/**
 * An interaction without what it keeps but does not use: a delay beside a
 * click, a curve beside a named easing, a transition where nothing moves.
 */
function counted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(counted);
  if (value === null || typeof value !== 'object') return value;
  const out = Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, counted(entry)]));
  if ('delay' in out && 'key' in out && out.type !== 'AFTER_DELAY') delete out.delay;
  if ('bezier' in out && out.easing !== 'CUSTOM') delete out.bezier;
  if ('direction' in out && ['INSTANT', 'DISSOLVE', 'SMART_ANIMATE'].includes(out.type as string)) delete out.direction;
  if (out.matchLayers === false) delete out.matchLayers;
  if (out.newTab === true) delete out.newTab;
  if ('transition' in out && !MOVES.includes(out.type as string)) delete out.transition;
  return out;
}

type Changes = Record<string, Record<string, unknown>>;

/** Changes inside an instance, without their links: some are only implied by the change, and all show in the instance's layers. */
function changesOnly(changes: Changes): Changes {
  const out: Changes = {};
  for (const [id, { boundVariables: _bound, styleRefs: _styles, overrides, ...rest }] of Object.entries(changes)) out[id] = { ...rest, ...(overrides && Object.keys(overrides).length > 0 ? { overrides: changesOnly(overrides as Changes) } : {}) };
  return out;
}

/**
 * A document as plain data without its IDs, to compare one with what comes
 * back from a file: each layer, those inside instances too, with all its
 * properties, and each ID in them replaced by what it stands for. Used by
 * the `.fig` tests.
 */
export function documentShape(doc: Document): unknown {
  const labels = new Map<string, string>();
  const label = (id: NodeId, path: string): void => {
    labels.set(id, path);
    const seen = new Map<string, number>();
    for (const childId of getChildIds(doc, id)) {
      const name = doc.nodes[childId]?.name ?? '';
      const count = (seen.get(name) ?? 0) + 1;
      seen.set(name, count);
      label(childId, `${path}/${name}${count > 1 ? `#${count}` : ''}`);
    }
  };
  for (const page of getPages(doc)) label(page.id, page.name);
  for (const node of Object.values(doc.nodes)) if (node.type === 'FRAME') for (const prop of node.componentProps) labels.set(prop.id, `prop ${prop.name} of ${labels.get(node.id) ?? '?'}`);
  for (const collection of Object.values(doc.variableCollections)) {
    labels.set(collection.id, `collection ${collection.name}`);
    for (const mode of collection.modes) labels.set(mode.id, `mode ${mode.name} of ${collection.name}`);
  }
  for (const variable of Object.values(doc.variables)) labels.set(variable.id, `variable ${variable.name}`);
  for (const style of Object.values(doc.styles)) labels.set(style.id, `style ${style.name}`);
  const clean = (value: unknown): unknown => {
    if (typeof value === 'string') return labels.get(value) ?? value;
    if (Array.isArray(value)) return value.map(clean);
    if (value === null || typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .map(([key, entry]) => [labels.get(key) ?? key, clean(entry)] as const)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
  };
  const tree = (id: NodeId): unknown => {
    const { id: _id, parentId: _parent, order: _order, ...node } = doc.nodes[id] as unknown as Record<string, unknown>;
    const overrides = node.overrides as Changes | undefined;
    const reactions = node.reactions as { id: string }[] | undefined;
    if (reactions) node.reactions = reactions.map(({ id: _reaction, ...rest }) => counted(rest));
    if (overrides) node.overrides = changesOnly(overrides);
    const flows = node.flows as { id: string }[] | undefined;
    if (flows) node.flows = flows.map(({ id: _flow, ...rest }) => rest);
    return { ...(clean(node) as object), children: getChildIds(doc, id).map(tree) };
  };
  return getPages(doc).map((page) => tree(page.id));
}

/**
 * Where two documents differ, each as "path: before → after". Files keep
 * numbers of 32 bits, so numbers may be `tolerance` apart.
 */
export function documentDifferences(before: Document, after: Document, tolerance = 0.002): string[] {
  const out: string[] = [];
  const show = (value: unknown): string => (JSON.stringify(value) ?? 'nothing').slice(0, 160);
  const compare = (a: unknown, b: unknown, path: string): void => {
    if (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= tolerance : Object.is(a, b)) return;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) {
      out.push(`${path}: ${show(a)} → ${show(b)}`);
      return;
    }
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const [x, y] = [(a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]];
      const name = (x as { name?: unknown } | undefined)?.name;
      compare(x, y, `${path}/${key}${typeof name === 'string' ? ` ${name}` : ''}`);
    }
  };
  compare(documentShape(before), documentShape(after), '');
  return out;
}
