/**
 * Times what the editor asks of the layer tree on every pointer move and
 * every frame, on documents of 10,000 and 50,000 layers, and what an edit
 * costs in a kit of 10,240 components. Run it with
 * `npm run bench`. The drawing calls go to a canvas that does nothing, so
 * the last figures are the cost of finding what is in view, not of painting.
 */
import { addLayer, containerAt, deepNodesInRect, hitTestDeepest, nodesInRect, patchNode, patchNodes, type Document, type Point, type Rect } from '../src/core';
import { renderScene } from '../src/engine/render/scene';
import { createEditorStore } from '../src/state/editorStore';
import { flatDocument, flatKit, screensDocument, seeded, type BenchDocument } from './documents';

const SIZES = (process.env.EVORA_BENCH_SIZES ?? '10000,50000').split(',').map(Number);
/** `npm run bench -- marquee` runs only the rows with that in their name. */
const only = process.argv.slice(2).find((arg) => !arg.startsWith('--')) ?? '';
const VIEW = { width: 1200, height: 800 };

function stubContext(): CanvasRenderingContext2D {
  const nothing = (): void => undefined;
  return new Proxy({} as Record<string, unknown>, {
    get: (target, key: string) => (key in target ? target[key] : nothing),
  }) as unknown as CanvasRenderingContext2D;
}

/** Enough for a steady median; a slow call is timed fewer times, possibly once. */
const BUDGET_MS = 1500;

interface Timing {
  ms: number;
  samples: number;
}

/** The median time of one call, in milliseconds. */
function time<T>(inputs: readonly T[], call: (input: T) => unknown, prepare?: (input: T) => void): Timing {
  const times: number[] = [];
  let spent = 0;
  for (const input of inputs) {
    prepare?.(input);
    const start = performance.now();
    call(input);
    const took = performance.now() - start;
    times.push(took);
    spent += took;
    if (spent > BUDGET_MS) break;
  }
  times.sort((a, b) => a - b);
  return { ms: times[Math.floor(times.length / 2)] as number, samples: times.length };
}

const hit = (doc: Document, pageId: string, point: Point): unknown => hitTestDeepest(doc, pageId, point, 4);

function measure({ name, doc, pageId, layers, extent }: BenchDocument): Record<string, string | number>[] {
  const random = seeded(7);
  const at = (): Point => ({ x: random() * extent, y: random() * extent });
  const points = Array.from({ length: 200 }, at);
  const rects: Rect[] = Array.from({ length: 60 }, () => ({ ...at(), width: 600, height: 400 }));
  const context = stubContext();
  const draw = (target: Document, rect: Rect): unknown => renderScene(context, target, pageId, { size: VIEW, dpr: 1, viewport: { x: rect.x, y: rect.y, zoom: 1 } });
  /** Times the first question asked after each of a run of edits, as on the steps of a drag. */
  const afterEach = (edit: (doc: Document, step: number) => Document, ask: (doc: Document, step: number) => unknown): Timing => {
    let current = doc;
    return time(Array.from({ length: 15 }, (_, i) => i + 1), (step) => ask(current, step), (step) => (current = edit(current, step)));
  };
  const move = (d: Document, step: number): Document => patchNode(d, 'n5', { x: step / 100 });
  const add = (d: Document, step: number): Document => addLayer(d, 'RECTANGLE', pageId, { x: step * 50 }).doc;
  const click = (d: Document, step: number): unknown => hit(d, pageId, points[step] as Point);
  const sweep = (d: Document, step: number): unknown => nodesInRect(d, pageId, rects[step] as Rect);
  const paint = (d: Document, step: number): unknown => draw(d, rects[step] as Rect);

  const many = Object.keys(doc.nodes).filter((id, i) => id !== pageId && i % 10 === 0);
  const moveMany = (d: Document, step: number): Document => patchNodes(d, Object.fromEntries(many.map((id) => [id, { x: step }])));
  const drop = (d: Document, step: number): unknown => containerAt(d, pageId, points[step] as Point);

  const rows: [string, () => Timing][] = [
    ['hit test, moving the pointer', () => time(points, (p) => hit(doc, pageId, p))],
    ['hit test, after moving a layer', () => afterEach(move, click)],
    ['hit test, after adding a layer', () => afterEach(add, click)],
    ['drop target, dragging a tenth of the layers', () => afterEach(moveMany, drop)],
    ['marquee', () => time(rects, (r) => nodesInRect(doc, pageId, r))],
    ['marquee, nested layers', () => time(rects, (r) => deepNodesInRect(doc, pageId, r))],
    ['marquee, after moving a layer', () => afterEach(move, sweep)],
    ['marquee, after adding a layer', () => afterEach(add, sweep)],
    ['layers in view, panning', () => time(rects, (r) => draw(doc, r))],
    ['layers in view, after moving a layer', () => afterEach(move, paint)],
    ['layers in view, after adding a layer', () => afterEach(add, paint)],
  ];
  return rows
    .filter(([what]) => what.includes(only))
    .map(([what, run]) => {
      const { ms, samples } = run();
      return { document: name, layers, what, 'median ms': Number(ms.toFixed(3)), samples };
    });
}

/** What an edit costs with everything that follows it (layout, instances, undo), in a kit of components. */
function measureKit(count: number): Record<string, string | number>[] {
  const { doc, components, instances } = flatKit(count);
  const store = createEditorStore(doc);
  const layers = Object.keys(doc.nodes).length;
  const label = (component: string): string => Object.keys(doc.nodes).find((id) => doc.nodes[id]?.parentId === component && doc.nodes[id]?.type === 'TEXT') as string;
  const text = label(components[1] as string);
  const steps = Array.from({ length: 15 }, (_, i) => i + 1);
  const edit = (run: (doc: Document, step: number) => Document) => (): Timing => time(steps, (step) => store.getState().apply('Edit', (d) => run(d, step)));
  const rows: [string, () => Timing][] = [
    ['edit, moving an instance', edit((d, step) => patchNode(d, instances[0] as string, { x: step }))],
    ['edit, spacing of a component', edit((d, step) => patchNode(d, components[0] as string, { itemSpacing: step }))],
    ['edit, text of a component', edit((d, step) => patchNode(d, text, { characters: `Label ${step}` }))],
    ['undo', () => time(steps, () => store.getState().undo())],
  ];
  // The first edit of a document looks at all of it; the ones after look at what changed.
  store.getState().apply('Edit', (d) => patchNode(d, instances[0] as string, { x: -1 }));
  return rows
    .filter(([what]) => what.includes(only))
    .map(([what, run]) => {
      const { ms, samples } = run();
      return { document: `kit of ${count}`, layers, what, 'median ms': Number(ms.toFixed(3)), samples };
    });
}

// Warm the compiled code up on small documents, so that the first figures are not of it.
for (let i = 0; i < 3; i++) {
  [flatDocument(300), screensDocument(300)].forEach(measure);
  measureKit(100);
}

const results = SIZES.flatMap((size) => [flatDocument(size), screensDocument(size)].flatMap(measure));
results.push(...measureKit(Number(process.env.EVORA_BENCH_COMPONENTS ?? '10240')));
if (process.argv.includes('--json')) console.log(JSON.stringify(results, null, 2));
else console.table(results);
