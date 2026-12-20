import { createLayer, fitVectorNode, getDescendantIds, layoutText, networkFromSubpaths, setNodes, type DesignNode, type Document, type NodeId, type PathCurve, type Subpath, type TextMeasurer, type TextNode, type VectorNode } from '../core';
import type { CharacterStyle } from '../core/text/ranges';
import { exportShaper, prepareExportFonts } from '../engine/export/fontExport';
import { runOutline, type ShapedRun } from '../engine/text/shaping';
import type { OutlineCommand } from '../engine/text/sfnt';
import type { EditorStore } from './editorStore';

/**
 * "Outline text": text layers become vector layers made of their glyphs'
 * outlines, from the fonts' own files, with features and variable axes as
 * they are drawn. A layer whose font is not here (an installed font the
 * browser may not read, say) is left as text and counted.
 */

type Point = { x: number; y: number };

/** Path commands in px as subpaths of cubic curves. */
export function subpathsOf(commands: readonly OutlineCommand[]): Subpath[] {
  const out: Subpath[] = [];
  let current: Subpath | null = null;
  let at: Point = { x: 0, y: 0 };
  let start: Point = at;
  const push = (curve: PathCurve): void => {
    if (!current) {
      current = { curves: [], closed: false, start: at };
      out.push(current);
    }
    current.curves.push(curve);
    at = curve.p3;
  };
  for (const { command, args } of commands) {
    const a = args as number[];
    if (command === 'moveTo') {
      at = { x: a[0] as number, y: a[1] as number };
      start = at;
      current = { curves: [], closed: false, start: at };
      out.push(current);
    } else if (command === 'lineTo') {
      const to = { x: a[0] as number, y: a[1] as number };
      push({ p0: at, p1: at, p2: to, p3: to });
    } else if (command === 'quadraticCurveTo') {
      const c = { x: a[0] as number, y: a[1] as number };
      const to = { x: a[2] as number, y: a[3] as number };
      push({ p0: at, p1: { x: at.x + ((c.x - at.x) * 2) / 3, y: at.y + ((c.y - at.y) * 2) / 3 }, p2: { x: to.x + ((c.x - to.x) * 2) / 3, y: to.y + ((c.y - to.y) * 2) / 3 }, p3: to });
    } else if (command === 'bezierCurveTo') {
      push({ p0: at, p1: { x: a[0] as number, y: a[1] as number }, p2: { x: a[2] as number, y: a[3] as number }, p3: { x: a[4] as number, y: a[5] as number } });
    } else if (current) {
      const open = current as Subpath;
      if (Math.abs(at.x - start.x) > 1e-6 || Math.abs(at.y - start.y) > 1e-6) push({ p0: at, p1: at, p2: start, p3: start });
      open.closed = true;
      at = start;
      current = null;
    }
  }
  return out.filter((path) => path.curves.length > 0);
}

/** The outlines of a text layer's glyphs in its own space, or null when a run's font is not here. */
export function textOutline(node: TextNode, measurer: TextMeasurer, shape: (text: string, style: CharacterStyle) => ShapedRun | null = exportShaper): OutlineCommand[] | null {
  const layout = layoutText(node, measurer);
  const commands: OutlineCommand[] = [];
  for (const line of layout.lines) {
    for (const run of line.marker ? [line.marker, ...line.runs] : line.runs) {
      if (run.text.trim() === '') continue;
      const shaped = shape(run.text, run.style);
      if (!shaped) return null;
      commands.push(...runOutline(shaped, run.x, line.baseline));
    }
  }
  if (!node.flipX && !node.flipY) return commands;
  return commands.map(({ command, args }) => ({ command, args: args.map((v, i) => (i % 2 === 0 ? (node.flipX ? node.width - v : v) : node.flipY ? node.height - v : v)) }));
}

/** Replaces text layers among `ids` with vector layers of their outlines, keeping their ids. */
export function outlineTextNodes(doc: Document, ids: readonly NodeId[], measurer: TextMeasurer, shape?: (text: string, style: CharacterStyle) => ShapedRun | null): { doc: Document; ids: NodeId[]; skipped: number } | null {
  let next = doc;
  const made: NodeId[] = [];
  let skipped = 0;
  const texts = new Set<NodeId>();
  for (const id of ids) for (const inside of [id, ...getDescendantIds(doc, id)]) if (doc.nodes[inside]?.type === 'TEXT') texts.add(inside);
  for (const id of texts) {
    const node = next.nodes[id] as TextNode;
    const commands = textOutline(node, measurer, shape);
    if (!commands) {
      skipped++;
      continue;
    }
    const network = networkFromSubpaths(subpathsOf(commands));
    const vector = createLayer('VECTOR', node.parentId, node.order, {
      name: node.name,
      visible: node.visible,
      locked: node.locked,
      opacity: node.opacity,
      blendMode: node.blendMode,
      constraints: node.constraints,
      x: node.x,
      y: node.y,
      width: node.width,
      height: node.height,
      rotation: node.rotation,
      fills: node.fills,
      strokes: node.strokes,
      strokeWeight: node.strokeWeight,
      effects: node.effects,
      isMask: node.isMask,
      network,
      windingRule: 'NONZERO',
    }) as VectorNode;
    const changes: Record<NodeId, DesignNode | null> = { [id]: fitVectorNode({ ...vector, id }) };
    next = setNodes(next, changes);
    made.push(id);
  }
  return made.length > 0 || skipped > 0 ? { doc: next, ids: made, skipped } : null;
}

/** Whether the selection has text to outline. */
export function canOutlineText(doc: Document, selection: readonly NodeId[]): boolean {
  return selection.some((id) => doc.nodes[id]?.type === 'TEXT' || getDescendantIds(doc, id).some((inside) => doc.nodes[inside]?.type === 'TEXT'));
}

/** The command: loads the fonts, then outlines the selected text. Resolves to how many layers were left as text. */
export async function outlineTextSelection(store: EditorStore, measurer: TextMeasurer): Promise<number> {
  const { selection, doc } = store.getState();
  const targets = new Set<NodeId>();
  for (const id of selection) for (const inside of [id, ...getDescendantIds(doc, id)]) targets.add(inside);
  await prepareExportFonts(doc, targets);
  let skipped = 0;
  store.getState().apply('Outline text', (current) => {
    const out = outlineTextNodes(current, store.getState().selection, measurer);
    if (!out) return current;
    skipped = out.skipped;
    return out.doc;
  });
  return skipped;
}
