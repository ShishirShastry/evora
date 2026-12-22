import { describe, expect, it } from 'vitest';
import {
  addLayer,
  approximateMeasurer,
  createDocument,
  getChildIds,
  isLayer,
  readSketch,
  readZip,
  restoreLayout,
  sha256Hex,
  sketchFontName,
  SketchError,
  writeSketch,
  writeZip,
  type BooleanOperationNode,
  type Document,
  type FrameNode,
  type LayerNode,
  type NodeId,
  type PageNode,
  type RectangleNode,
  type TextNode,
  type VectorNode,
} from './core';
import { evoraTextIn } from './core/import/sketchEvora';
import { inflateRaw } from './persistence/compression';
import { exportSketchBytes, importSketchBytes, looksLikeSketch } from './persistence/sketch';
import { MemoryStorage } from './persistence/storage';
import { importDesignFile, opensAsFile, setImportReport, takeImportReport } from './persistence/importDesign';
import { diskFileKind } from './persistence/desktopContract';
import { openDiskFile } from './persistence/desktop';
import { COMMANDS } from './state/commands';
import schemaKeys from './sketch-schema-keys.json';

/**
 * Sketch files: small `.sketch` archives built here (JSON entries zipped, as
 * Sketch's open file format describes them), read into Evora documents, and
 * Evora documents written as `.sketch` and read back. Written files are
 * checked against the required keys of every `_class` in the format's schema.
 */

const env = { inflateRaw, sha256Hex, measurer: approximateMeasurer };
const encoder = new TextEncoder();
type J = Record<string, unknown>;

let counter = 0;
const U = (): string => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;
const color = (red: number, green: number, blue: number, alpha = 1): J => ({ _class: 'color', red, green, blue, alpha });
const frame = (x: number, y: number, width: number, height: number): J => ({ _class: 'rect', x, y, width, height, constrainProportions: false });
const fill = (c: J, extra: J = {}): J => ({ _class: 'fill', isEnabled: true, fillType: 0, color: c, contextSettings: { _class: 'graphicsContextSettings', blendMode: 0, opacity: 1 }, ...extra });
const style = (extra: J = {}): J => ({ _class: 'style', do_objectID: U(), fills: [], borders: [], shadows: [], innerShadows: [], ...extra });
const layer = (cls: string, name: string, f: J, extra: J = {}): J => ({ _class: cls, do_objectID: U(), name, frame: f, isVisible: true, isLocked: false, rotation: 0, resizingConstraint: 63, booleanOperation: -1, style: style(), ...extra });
const corners = (radius = 0): J[] =>
  [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ].map(([x, y]) => ({ _class: 'curvePoint', point: `{${x}, ${y}}`, curveFrom: `{${x}, ${y}}`, curveTo: `{${x}, ${y}}`, hasCurveFrom: false, hasCurveTo: false, curveMode: 1, cornerRadius: radius }));
const rectangle = (name: string, f: J, extra: J = {}): J => layer('rectangle', name, f, { points: corners(), isClosed: true, edited: false, ...extra });
const text = (name: string, f: J, string: string, runs: J[], extra: J = {}): J => layer('text', name, f, { attributedString: { _class: 'attributedString', string, attributes: runs }, textBehaviour: 0, ...extra });
const run = (location: number, length: number, font: string, size: number, extra: J = {}): J => ({
  _class: 'stringAttribute',
  location,
  length,
  attributes: { MSAttributedStringFontAttribute: { _class: 'fontDescriptor', attributes: { name: font, size } }, MSAttributedStringColorAttribute: color(0, 0, 0), ...extra },
});
const page = (name: string, layers: J[]): J => ({ _class: 'page', do_objectID: U(), name, layers, frame: frame(0, 0, 0, 0) });
/** A 1×1 PNG. */
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

function sketch(pages: J[], document: J = {}, extra: { name: string; bytes: Uint8Array }[] = []): Uint8Array {
  const doc = { _class: 'document', do_objectID: U(), pages: pages.map((p) => ({ _class: 'MSJSONFileReference', _ref_class: 'MSImmutablePage', _ref: `pages/${p.do_objectID}` })), ...document };
  return writeZip([
    { name: 'document.json', bytes: encoder.encode(JSON.stringify(doc)) },
    { name: 'meta.json', bytes: encoder.encode(JSON.stringify({ version: 146 })) },
    ...pages.map((p) => ({ name: `pages/${p.do_objectID}.json`, bytes: encoder.encode(JSON.stringify(p)) })),
    ...extra,
  ]);
}

const kids = (doc: Document, id: NodeId): LayerNode[] => getChildIds(doc, id).map((child) => doc.nodes[child] as LayerNode);
const named = (doc: Document, name: string): LayerNode => Object.values(doc.nodes).find((node) => isLayer(node) && node.name === name && node.sourceId === null) as LayerNode;
const pagesOf = (doc: Document): PageNode[] => getChildIds(doc, null).map((id) => doc.nodes[id] as PageNode);

describe('reading .sketch files', () => {
  it('reads pages, artboards, shapes, paths, text and looks', async () => {
    const path = layer('shapePath', 'Curve', frame(10, 10, 100, 50), {
      isClosed: false,
      points: [
        { _class: 'curvePoint', point: '{0, 1}', curveFrom: '{0, 0}', curveTo: '{0, 1}', hasCurveFrom: true, hasCurveTo: false, curveMode: 4, cornerRadius: 0 },
        { _class: 'curvePoint', point: '{1, 1}', curveFrom: '{1, 1}', curveTo: '{1, 0}', hasCurveFrom: false, hasCurveTo: true, curveMode: 4, cornerRadius: 0 },
      ],
      style: style({ borders: [{ _class: 'border', isEnabled: true, fillType: 0, color: color(1, 0, 0), position: 0, thickness: 3 }], borderOptions: { _class: 'borderOptions', dashPattern: [4, 2], lineCapStyle: 1, lineJoinStyle: 2 }, endMarkerType: 2 }),
    });
    const card = rectangle('Card', frame(20, 30, 200, 100), {
      points: corners(8).map((p, i) => ({ ...p, cornerRadius: i === 0 ? 8 : 0 })),
      resizingConstraint: 18,
      rotation: 30,
      style: style({
        fills: [fill(color(0, 0, 1, 0.5)), { _class: 'fill', isEnabled: false, fillType: 1, gradient: { _class: 'gradient', gradientType: 0, from: '{0.5, 0}', to: '{0.5, 1}', stops: [{ _class: 'gradientStop', position: 0, color: color(1, 1, 1) }, { _class: 'gradientStop', position: 1, color: color(0, 0, 0) }] } }],
        shadows: [{ _class: 'shadow', isEnabled: true, blurRadius: 6, offsetX: 0, offsetY: 2, spread: 1, color: color(0, 0, 0, 0.25) }],
        innerShadows: [{ _class: 'innerShadow', isEnabled: true, blurRadius: 2, offsetX: 1, offsetY: 1, spread: 0, color: color(0, 0, 0, 0.5) }],
        blur: { _class: 'blur', isEnabled: true, type: 3, radius: 12, center: '{0.5, 0.5}' },
        contextSettings: { _class: 'graphicsContextSettings', blendMode: 2, opacity: 0.8 },
      }),
    });
    const title = text('Title', frame(10, 150, 120, 20), 'Hello world', [run(0, 6, 'Inter-Bold', 18, { kerning: 0.5, paragraphStyle: { _class: 'paragraphStyle', alignment: 2, maximumLineHeight: 24, minimumLineHeight: 24 } }), run(6, 5, 'Inter-Italic', 18, { MSAttributedStringColorAttribute: color(1, 0, 0), paragraphStyle: { _class: 'paragraphStyle', alignment: 2, maximumLineHeight: 24 } })], { textBehaviour: 1 });
    const artboard = layer('artboard', 'Screen', frame(0, 0, 375, 812), {
      hasBackgroundColor: true,
      backgroundColor: color(0.9, 0.9, 0.9),
      isFlowHome: true,
      layers: [
        card,
        layer('oval', 'Dot', frame(5, 5, 10, 10), { points: [], isClosed: true }),
        layer('star', 'Star', frame(40, 5, 20, 20), { numberOfPoints: 6, radius: 0.4 }),
        layer('polygon', 'Hex', frame(70, 5, 20, 20), { numberOfPoints: 6 }),
        path,
        title,
        layer('group', 'Flipped', frame(200, 200, 100, 50), { isFlippedHorizontal: true, layers: [rectangle('Inside', frame(0, 0, 20, 50))] }),
        layer('slice', 'Slice', frame(0, 0, 10, 10)),
      ],
    });
    const read = await readSketch(sketch([page('Home', [artboard]), page('Second', [])]), 'Test', env);
    const doc = read.doc;
    const pages = pagesOf(doc);
    expect(pages.map((p) => p.name)).toEqual(['Home', 'Second']);
    const screen = named(doc, 'Screen') as FrameNode;
    expect(screen.type).toBe('FRAME');
    expect(screen.clipsContent).toBe(true);
    expect(screen.fills[0]).toMatchObject({ type: 'SOLID', color: { r: 0.9 } });
    expect(pages[0]?.flows[0]?.startId).toBe(screen.id);

    const rect = named(doc, 'Card') as RectangleNode;
    expect(rect.type).toBe('RECTANGLE');
    expect(rect.cornerRadii).toEqual([8, 0, 0, 0]);
    expect(rect.rotation).toBe(-30);
    expect(rect.opacity).toBeCloseTo(0.8);
    expect(rect.blendMode).toBe('MULTIPLY');
    // 18: left, right, top and bottom pinned.
    expect(rect.constraints).toEqual({ horizontal: 'STRETCH', vertical: 'STRETCH' });
    expect(rect.fills[0]).toMatchObject({ type: 'SOLID', opacity: 0.5 });
    expect(rect.fills[1]).toMatchObject({ type: 'GRADIENT_LINEAR', visible: false });
    expect(rect.effects.map((e) => e.type)).toEqual(['DROP_SHADOW', 'INNER_SHADOW', 'BACKGROUND_BLUR']);

    expect(named(doc, 'Dot').type).toBe('ELLIPSE');
    expect(named(doc, 'Star')).toMatchObject({ type: 'STAR', pointCount: 6, innerRadius: 0.4 });
    expect(named(doc, 'Hex')).toMatchObject({ type: 'POLYGON', pointCount: 6 });
    const curve = named(doc, 'Curve') as VectorNode;
    expect(curve.type).toBe('VECTOR');
    expect(curve.network.segments).toHaveLength(1);
    expect(curve.network.segments[0]?.tangentStart).toEqual({ x: 0, y: -50 });
    expect(curve.strokeWeight).toBe(3);
    expect(curve.strokeAlign).toBe('CENTER');
    expect(curve.dashPattern).toEqual([4, 2]);
    expect(curve.strokeCap).toBe('ROUND');
    expect(curve.strokeJoin).toBe('BEVEL');
    expect(curve.endArrow).toBe('TRIANGLE');

    const t = named(doc, 'Title') as TextNode;
    expect(t.characters).toBe('Hello world');
    expect(t).toMatchObject({ fontFamily: 'Inter', fontWeight: 700, fontSize: 18, letterSpacing: 0.5, lineHeight: 24, textAlign: 'CENTER', textAutoResize: 'HEIGHT' });
    expect(t.styleRanges).toEqual([{ start: 6, end: 11, fontWeight: 400, italic: true, letterSpacing: 0, color: { r: 1, g: 0, b: 0 } }]);

    // A flipped group: what it holds is mirrored in it.
    const inside = named(doc, 'Inside');
    expect((doc.nodes[inside.parentId] as LayerNode).x + inside.x).toBeCloseTo(280);
    expect(read.notConverted.some((line) => line.startsWith('Slices'))).toBe(true);
  });

  it('turns shape groups into boolean groups, and one-shape groups into the shape', async () => {
    const a = rectangle('A', frame(0, 0, 100, 100));
    const b = rectangle('B', frame(20, 20, 40, 40), { booleanOperation: 1 });
    const c = layer('oval', 'C', frame(50, 50, 80, 80), { booleanOperation: 0 });
    const combined = layer('shapeGroup', 'Combined', frame(10, 10, 130, 130), { layers: [a, b, c], style: style({ fills: [fill(color(0, 1, 0))] }) });
    const single = layer('shapeGroup', 'Old shape', frame(300, 300, 50, 50), { layers: [rectangle('inner', frame(5, 5, 40, 40))], style: style({ fills: [fill(color(1, 0, 0))] }) });
    const { doc } = await readSketch(sketch([page('P', [combined, single])]), 'T', env);
    const outer = named(doc, 'Combined') as BooleanOperationNode;
    expect(outer.type).toBe('BOOLEAN_OPERATION');
    expect(outer.operation).toBe('UNION');
    expect(outer.fills[0]).toMatchObject({ color: { g: 1 } });
    const parts = kids(doc, outer.id);
    expect(parts.map((p) => p.type)).toEqual(['BOOLEAN_OPERATION', 'ELLIPSE']);
    expect((parts[0] as BooleanOperationNode).operation).toBe('SUBTRACT');
    expect(kids(doc, parts[0]?.id as NodeId).map((p) => p.name)).toEqual(['A', 'B']);
    const flat = named(doc, 'Old shape');
    expect(flat).toMatchObject({ type: 'RECTANGLE', x: 305, y: 305, width: 40 });
    expect(flat.fills[0]).toMatchObject({ color: { r: 1 } });
  });

  it('reads symbols as components, instances with overrides, shared styles and swatches', async () => {
    const swatchId = U();
    const layerStyleId = U();
    const textStyleId = U();
    const label = text('Label', frame(10, 10, 80, 20), 'Button', [run(0, 6, 'Inter-Regular', 14)], { textBehaviour: 0 });
    const iconLayer = rectangle('Glyph', frame(0, 0, 16, 16));
    const icon = layer('symbolMaster', 'Icon', frame(0, 200, 16, 16), { symbolID: 'SYM-ICON', layers: [iconLayer] });
    const icon2 = layer('symbolMaster', 'Icon 2', frame(40, 200, 16, 16), { symbolID: 'SYM-ICON2', layers: [rectangle('Glyph 2', frame(0, 0, 16, 16))] });
    const nestedIcon = layer('symbolInstance', 'Icon instance', frame(80, 10, 16, 16), { symbolID: 'SYM-ICON', overrideValues: [] });
    const bg = rectangle('Bg', frame(0, 0, 100, 40), { sharedStyleID: layerStyleId, style: style({ fills: [fill(color(0, 0, 1, 1), { color: { ...color(0, 0, 1), swatchID: swatchId } })] }) });
    const button = layer('symbolMaster', 'Button', frame(0, 0, 100, 40), { symbolID: 'SYM-BTN', layers: [bg, label, nestedIcon] });
    const instance = layer('symbolInstance', 'My button', frame(200, 0, 200, 40), {
      symbolID: 'SYM-BTN',
      overrideValues: [
        { _class: 'overrideValue', overrideName: `${label.do_objectID}_stringValue`, value: 'Buy now' },
        { _class: 'overrideValue', overrideName: `${nestedIcon.do_objectID}_symbolID`, value: 'SYM-ICON2' },
        { _class: 'overrideValue', overrideName: `${nestedIcon.do_objectID}/${iconLayer.do_objectID}_unknownThing`, value: 'x' },
      ],
    });
    const missing = layer('symbolInstance', 'Lost', frame(0, 300, 10, 10), { symbolID: 'NOPE' });
    const { doc, notConverted } = await readSketch(
      sketch([page('Symbols', [button, icon, icon2]), page('Screens', [instance, missing])], {
        sharedSwatches: { _class: 'swatchContainer', objects: [{ _class: 'swatch', do_objectID: swatchId, name: 'Brand/Blue', value: color(0, 0, 1) }] },
        layerStyles: { _class: 'sharedStyleContainer', objects: [{ _class: 'sharedStyle', do_objectID: layerStyleId, name: 'Primary', value: style({ fills: [fill(color(0, 0, 1))], shadows: [{ _class: 'shadow', isEnabled: true, blurRadius: 4, offsetX: 0, offsetY: 1, spread: 0, color: color(0, 0, 0, 0.3) }] }) }] },
        layerTextStyles: { _class: 'sharedTextStyleContainer', objects: [{ _class: 'sharedStyle', do_objectID: textStyleId, name: 'Body', value: style({ textStyle: { _class: 'textStyle', verticalAlignment: 0, encodedAttributes: { MSAttributedStringFontAttribute: { _class: 'fontDescriptor', attributes: { name: 'Inter-Medium', size: 15 } } } } }) }] },
      }),
      'T',
      env,
    );
    const master = named(doc, 'Button') as FrameNode;
    expect(master.kind).toBe('COMPONENT');
    const inst = named(doc, 'My button') as FrameNode;
    expect(inst.kind).toBe('INSTANCE');
    expect(inst.componentId).toBe(master.id);
    expect(inst.width).toBe(200);
    const labelId = named(doc, 'Label').id;
    const nestedId = named(doc, 'Icon instance').id;
    expect(inst.overrides[labelId]).toMatchObject({ characters: 'Buy now' });
    expect(inst.overrides[nestedId]).toMatchObject({ componentId: named(doc, 'Icon 2').id });
    // The instance's layers show the override.
    const shownLabel = Object.values(doc.nodes).find((node) => isLayer(node) && node.sourceId === labelId && node.parentId === inst.id) as TextNode;
    expect(shownLabel.characters).toBe('Buy now');
    expect(notConverted.some((line) => line.includes('unknownThing'))).toBe(true);
    expect(notConverted.some((line) => line.startsWith('Instances of symbols that are not in the file'))).toBe(true);
    expect((named(doc, 'Lost') as FrameNode).kind).toBe('FRAME');

    // Swatches → colour variables, bound where used.
    const variable = Object.values(doc.variables)[0];
    expect(variable).toMatchObject({ name: 'Brand/Blue', type: 'COLOR' });
    expect(named(doc, 'Bg').boundVariables['fills.0']).toBe(variable?.id);
    // Shared styles → paint, effect and text styles.
    const styles = Object.values(doc.styles);
    expect(styles.map((s) => `${s.type}:${s.name}`).sort()).toEqual(['EFFECT:Primary', 'PAINT:Primary', 'TEXT:Body']);
    expect(named(doc, 'Bg').styleRefs.fills).toBe(styles.find((s) => s.type === 'PAINT')?.id);
    expect(styles.find((s) => s.type === 'TEXT')?.text).toMatchObject({ fontFamily: 'Inter', fontWeight: 500, fontSize: 15 });
  });

  it('turns smart layout into Auto Layout where the layers sit in an even row', async () => {
    const one = rectangle('One', frame(8, 4, 20, 20));
    const two = rectangle('Two', frame(36, 4, 30, 20));
    const row = layer('symbolMaster', 'Row', frame(0, 0, 74, 28), { symbolID: 'S1', groupLayout: { _class: 'MSImmutableInferredGroupLayout', axis: 0, layoutAnchor: 0 }, layers: [two, one] });
    const uneven = layer('group', 'Uneven', frame(0, 100, 100, 20), { groupLayout: { _class: 'MSImmutableInferredGroupLayout', axis: 0, layoutAnchor: 0 }, layers: [rectangle('a', frame(0, 0, 10, 20)), rectangle('b', frame(20, 0, 10, 20)), rectangle('c', frame(70, 0, 10, 20))] });
    const column = layer('group', 'Column', frame(200, 0, 50, 70), { groupLayout: { _class: 'MSImmutableInferredGroupLayout', axis: 1, layoutAnchor: 1 }, layers: [rectangle('x', frame(0, 0, 50, 30)), rectangle('y', frame(0, 40, 50, 30))] });
    const { doc, notConverted } = await readSketch(sketch([page('P', [row, uneven, column])]), 'T', env);
    const r = named(doc, 'Row') as FrameNode;
    expect(r).toMatchObject({ layoutMode: 'HORIZONTAL', itemSpacing: 8, paddingLeft: 8, paddingTop: 4, paddingRight: 8, paddingBottom: 4, counterAxisAlignItems: 'MIN', layoutSizingHorizontal: 'HUG' });
    // Ordered as they stand.
    expect(kids(doc, r.id).map((k) => k.name)).toEqual(['One', 'Two']);
    expect(named(doc, 'Two').x).toBe(36);
    expect(named(doc, 'Uneven').type).toBe('GROUP');
    expect(notConverted.some((line) => line.startsWith('Smart layouts with uneven gaps'))).toBe(true);
    const c = named(doc, 'Column') as FrameNode;
    expect(c).toMatchObject({ type: 'FRAME', layoutMode: 'VERTICAL', itemSpacing: 10, clipsContent: false });
    expect(c.fills).toEqual([]);
  });

  it('reads prototype links, hotspots, masks that a layer breaks, and pictures', async () => {
    const second = layer('artboard', 'Second', frame(500, 0, 100, 100), { layers: [] });
    const link = rectangle('Go', frame(0, 0, 50, 20), { flow: { _class: 'MSImmutableFlowConnection', destinationArtboardID: second.do_objectID, animationType: 2 } });
    const hotspot = layer('MSImmutableHotspotLayer', 'Back spot', frame(0, 30, 50, 20), { flow: { _class: 'MSImmutableFlowConnection', destinationArtboardID: 'back', animationType: 0 } });
    const mask = rectangle('Mask', frame(0, 50, 40, 40), { hasClippingMask: true });
    const shown = rectangle('Shown', frame(0, 50, 80, 80));
    const breaker = rectangle('Breaker', frame(0, 50, 80, 80), { shouldBreakMaskChain: true });
    const bitmap = layer('bitmap', 'Photo', frame(0, 0, 30, 30), { image: { _class: 'MSJSONFileReference', _ref_class: 'MSImageData', _ref: 'images/abc.png' } });
    const inline = layer('bitmap', 'Inline', frame(0, 0, 30, 30), { image: { _class: 'MSJSONOriginalDataReference', _ref_class: 'MSImageData', _ref: 'images/x', data: { _data: btoa(String.fromCharCode(...PNG)) } } });
    const first = layer('artboard', 'First', frame(0, 0, 200, 200), { layers: [link, hotspot, mask, shown, breaker, bitmap, inline] });
    const { doc, images } = await readSketch(sketch([page('P', [first, second])], {}, [{ name: 'images/abc.png', bytes: PNG }]), 'T', env);
    const go = named(doc, 'Go');
    expect(go.reactions[0]?.actions[0]).toMatchObject({ type: 'NAVIGATE', destinationId: named(doc, 'Second').id, transition: { type: 'SLIDE_IN', direction: 'LEFT' } });
    expect(named(doc, 'Back spot').reactions[0]?.actions[0]?.type).toBe('BACK');
    expect(named(doc, 'Back spot').fills).toEqual([]);
    const group = doc.nodes[named(doc, 'Mask').parentId] as LayerNode;
    expect(group).toMatchObject({ type: 'GROUP', name: 'Mask group' });
    expect(kids(doc, group.id).map((k) => k.name)).toEqual(['Mask', 'Shown']);
    expect(named(doc, 'Mask').isMask).toBe(true);
    expect(named(doc, 'Breaker').parentId).toBe(named(doc, 'First').id);
    const hash = Object.keys(images)[0] as string;
    expect(Object.keys(images)).toHaveLength(1);
    expect(named(doc, 'Photo').fills[0]).toMatchObject({ type: 'IMAGE', imageHash: hash, scaleMode: 'CROP' });
    expect(named(doc, 'Inline').fills[0]).toMatchObject({ type: 'IMAGE', imageHash: hash });
    expect(doc.assets[hash]).toMatchObject({ mimeType: 'image/png', width: 1, height: 1 });
  });

  it('says why a file cannot be read', async () => {
    await expect(readSketch(encoder.encode('not a zip at all'), 'x', env)).rejects.toBeInstanceOf(SketchError);
    await expect(readSketch(encoder.encode('SQLite format 3\0 more'), 'x', env)).rejects.toThrow(/Sketch 42/);
    await expect(readSketch(writeZip([{ name: 'other.json', bytes: encoder.encode('{}') }]), 'x', env)).rejects.toThrow(/no Sketch document/);
    await expect(readSketch(writeZip([{ name: 'document.json', bytes: encoder.encode('{oops') }]), 'x', env)).rejects.toThrow(/damaged/);
    expect(looksLikeSketch('Design.SKETCH')).toBe(true);
    expect(looksLikeSketch('design.fig')).toBe(false);
  });

  it('imports into a new local file with its pictures stored', async () => {
    const storage = new MemoryStorage();
    const bitmap = layer('bitmap', 'Photo', frame(0, 0, 30, 30), { image: { _class: 'MSJSONFileReference', _ref_class: 'MSImageData', _ref: 'images/abc.png' } });
    const { id, notConverted } = await importSketchBytes(storage, sketch([page('P', [bitmap])], {}, [{ name: 'images/abc.png', bytes: PNG }]), 'Mine.sketch');
    expect(notConverted).toEqual([]);
    const file = await storage.load(id);
    expect(file?.document.name).toBe('Mine');
    const hash = Object.keys(file?.document.assets ?? {})[0] as string;
    expect(await storage.loadAsset(hash)).not.toBeNull();
  });
});

describe('opening .sketch files from the app', () => {
  it('goes by Import file…, drops and the desktop Open dialog', async () => {
    const storage = new MemoryStorage();
    const bytes = sketch([page('P', [rectangle('R', frame(0, 0, 10, 10)), layer('slice', 'S', frame(0, 0, 1, 1))])]);
    const imported = await importDesignFile(storage, { name: 'a.sketch', bytes });
    expect(imported.kind).toBe('sketch');
    expect(imported.notConverted[0]).toMatch(/^Slices/);
    expect(opensAsFile('a.sketch')).toBe(true);
    expect(opensAsFile('photo.png')).toBe(false);
    setImportReport('x', { title: 't', lines: ['l'] });
    expect(takeImportReport('x')).toEqual({ title: 't', lines: ['l'] });
    expect(takeImportReport('x')).toBeNull();
    expect(diskFileKind('Design.Sketch')).toBe('sketch');
    const links = { linkByPath: async () => null, setLink: async () => undefined };
    const opened = await openDiskFile(storage, links, { name: 'b.sketch', path: '/tmp/b.sketch', bytes, mtimeMs: 1 } as never);
    expect((await storage.load(opened.id))?.document.name).toBe('b');
    expect(COMMANDS.find((command) => command.id === 'file.import')?.label).toBe('Import file…');
    expect(COMMANDS.find((command) => command.id === 'file.saveSketch')).toBeDefined();
  });
});

// ------------------------------------------------------------------ writing

const UUID = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;
const OVERRIDE = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}((_stringValue|_symbolID|_image|_layerStyle)$|\/)/;

/** Every object with a `_class` the schema knows has the keys the schema requires; IDs are UUIDs. */
function schemaProblems(value: unknown, where = '', out: string[] = []): string[] {
  const classes = (schemaKeys as { classes: Record<string, string[]> }).classes;
  if (Array.isArray(value)) value.forEach((item, index) => schemaProblems(item, `${where}[${index}]`, out));
  else if (value && typeof value === 'object') {
    const o = value as J;
    const required = typeof o._class === 'string' ? classes[o._class] : undefined;
    if (typeof o._class === 'string' && !required && !['gradientStop', 'fontDescriptor', 'sharedStyleContainer', 'sharedTextStyleContainer', 'swatchContainer'].includes(o._class)) out.push(`${where}: unknown class ${o._class}`);
    for (const key of required ?? []) if (!(key in o)) out.push(`${where} (${String(o._class)}): no ${key}`);
    if ('do_objectID' in o && !UUID.test(String(o.do_objectID))) out.push(`${where}: do_objectID ${String(o.do_objectID)}`);
    if (o._class === 'overrideValue' && !OVERRIDE.test(String(o.overrideName))) out.push(`${where}: overrideName ${String(o.overrideName)}`);
    for (const key in o) schemaProblems(o[key], `${where}.${key}`, out);
  }
  return out;
}

async function unpack(bytes: Uint8Array): Promise<Map<string, unknown>> {
  const entries = await readZip(bytes, inflateRaw);
  return new Map(entries.map((entry) => [entry.name, entry.name.endsWith('.json') ? JSON.parse(new TextDecoder().decode(entry.bytes)) : entry.bytes]));
}

describe('writing .sketch files', () => {
  it('names fonts as Sketch does', () => {
    expect(sketchFontName('Inter', 600, false)).toBe('Inter-SemiBold');
    expect(sketchFontName('Inter', 400, true)).toBe('Inter-Italic');
    expect(sketchFontName('Times New Roman', 700, true)).toBe('TimesNewRoman-BoldItalic');
  });

  it('writes a file that follows the format and reads back the same', async () => {
    // A Sketch file made here, read, written and read again.
    const swatchId = U();
    const label = text('Label', frame(10, 10, 80, 20), 'Button', [run(0, 3, 'Inter-Bold', 14), run(3, 3, 'Inter-Regular', 14, { MSAttributedStringColorAttribute: color(1, 0, 0) })]);
    const bg = rectangle('Bg', frame(0, 0, 100, 40), { points: corners(6), style: style({ fills: [fill({ ...color(0, 0, 1), swatchID: swatchId })], borders: [{ _class: 'border', isEnabled: true, fillType: 0, color: color(0, 0, 0), position: 1, thickness: 2 }], shadows: [{ _class: 'shadow', isEnabled: true, blurRadius: 4, offsetX: 0, offsetY: 2, spread: 0, color: color(0, 0, 0, 0.2) }] }) });
    const button = layer('symbolMaster', 'Button', frame(0, 0, 100, 40), { symbolID: 'B', groupLayout: { _class: 'MSImmutableInferredGroupLayout', axis: 0, layoutAnchor: 0 }, layers: [label] });
    const plain = layer('symbolMaster', 'Plain', frame(0, 100, 100, 40), { symbolID: 'P', layers: [bg] });
    const second = layer('artboard', 'Second', frame(800, 0, 100, 100), { layers: [] });
    const instance = layer('symbolInstance', 'Buy', frame(20, 20, 100, 40), { symbolID: 'B', overrideValues: [{ _class: 'overrideValue', overrideName: `${label.do_objectID}_stringValue`, value: 'Buy it' }], flow: { _class: 'MSImmutableFlowConnection', destinationArtboardID: second.do_objectID, animationType: 2 } });
    const combined = layer('shapeGroup', 'Ring', frame(20, 100, 50, 50), { layers: [layer('oval', 'Out', frame(0, 0, 50, 50)), layer('oval', 'In', frame(15, 15, 20, 20), { booleanOperation: 1 })], style: style({ fills: [fill(color(0, 1, 0))] }) });
    const photo = layer('bitmap', 'Photo', frame(100, 100, 30, 30), { image: { _class: 'MSJSONFileReference', _ref_class: 'MSImageData', _ref: 'images/abc.png' } });
    const screen = layer('artboard', 'Screen', frame(0, 0, 375, 600), { isFlowHome: true, hasBackgroundColor: true, backgroundColor: color(1, 1, 1), layers: [instance, combined, photo, layer('group', 'Box', frame(200, 200, 50, 50), { layers: [rectangle('r', frame(0, 0, 50, 50))] })] });
    const first = await readSketch(
      sketch([page('Symbols', [button, plain]), page('Screens', [screen, second])], { sharedSwatches: { _class: 'swatchContainer', objects: [{ _class: 'swatch', do_objectID: swatchId, name: 'Blue', value: color(0, 0, 1) }] } }, [{ name: 'images/abc.png', bytes: PNG }]),
      'Round trip',
      env,
    );
    const out = writeSketch(first.doc, first.images);
    const files = await unpack(out.bytes);
    expect([...files.keys()].filter((name) => name.endsWith('.json')).sort()).toEqual(expect.arrayContaining(['document.json', 'meta.json', 'user.json']));
    const problems: string[] = [];
    for (const [name, value] of files) if (name.endsWith('.json') && name !== 'meta.json' && name !== 'user.json') schemaProblems(value, name, problems);
    const meta = files.get('meta.json') as J;
    for (const key of (schemaKeys as { classes: Record<string, string[]> }).classes.$meta ?? []) if (!(key in meta)) problems.push(`meta.json: no ${key}`);
    expect(problems).toEqual([]);
    expect([...files.keys()].some((name) => name.startsWith('images/') && name.endsWith('.png'))).toBe(true);

    const again = await readSketch(out.bytes, 'Again', env);
    const doc = again.doc;
    expect(pagesOf(doc).map((p) => p.name)).toEqual(['Symbols', 'Screens']);
    const master = named(doc, 'Button') as FrameNode;
    expect(master).toMatchObject({ kind: 'COMPONENT', layoutMode: 'HORIZONTAL' });
    const inst = named(doc, 'Buy') as FrameNode;
    expect(inst.componentId).toBe(master.id);
    expect(Object.values(inst.overrides)[0]).toMatchObject({ characters: 'Buy it' });
    expect(inst.reactions[0]?.actions[0]).toMatchObject({ type: 'NAVIGATE', destinationId: named(doc, 'Second').id, transition: { direction: 'LEFT' } });
    expect(pagesOf(doc)[1]?.flows[0]?.startId).toBe(named(doc, 'Screen').id);
    const t = named(doc, 'Label') as TextNode;
    expect(t.fontWeight).toBe(700);
    expect(t.styleRanges[0]).toMatchObject({ start: 3, end: 6, fontWeight: 400, color: { r: 1, g: 0, b: 0 } });
    const b = named(doc, 'Bg') as RectangleNode;
    expect(b.cornerRadius).toBe(6);
    expect(b.strokes[0]).toMatchObject({ type: 'SOLID' });
    expect(b.strokeAlign).toBe('INSIDE');
    expect(b.strokeWeight).toBe(2);
    expect(b.effects[0]).toMatchObject({ type: 'DROP_SHADOW', blur: 4, offsetY: 2 });
    expect(Object.values(doc.variables)[0]?.name).toBe('Blue');
    expect(b.boundVariables['fills.0']).toBe(Object.values(doc.variables)[0]?.id);
    const ring = named(doc, 'Ring') as BooleanOperationNode;
    expect(ring.operation).toBe('SUBTRACT');
    expect(kids(doc, ring.id).map((k) => k.type)).toEqual(['ELLIPSE', 'ELLIPSE']);
    expect(named(doc, 'Photo').fills[0]?.type).toBe('IMAGE');
    expect(named(doc, 'Box').type).toBe('GROUP');
  });

  it('writes Evora-only things as Sketch can hold them, and lists the rest', async () => {
    let doc = createDocument('Made here');
    const pageId = getChildIds(doc, null)[0] as NodeId;
    let added = addLayer(doc, 'FRAME', pageId, { name: 'Outer', x: 0, y: 0, width: 300, height: 300 });
    doc = added.doc;
    const outer = added.id;
    added = addLayer(doc, 'FRAME', outer, { name: 'Inner', x: 10, y: 10, width: 100, height: 100, cornerRadius: 8, layoutMode: 'VERTICAL', itemSpacing: 4 } as never);
    doc = added.doc;
    added = addLayer(doc, 'VECTOR', added.id, {
      name: 'Two paths',
      width: 30,
      height: 10,
      network: {
        vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 10 }],
        segments: [
          { start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } },
          { start: 1, end: 2, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } },
          { start: 2, end: 0, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } },
          { start: 3, end: 4, tangentStart: { x: 5, y: 5 }, tangentEnd: { x: 0, y: 0 } },
          { start: 4, end: 5, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } },
        ],
      },
    } as never);
    doc = added.doc;
    added = addLayer(doc, 'RECTANGLE', outer, { name: 'Noisy', x: 200, y: 200, width: 20, height: 20, effects: [{ type: 'TEXTURE', noiseSize: 2, radius: 2, clipToShape: true, visible: true }] });
    doc = added.doc;
    doc = restoreLayout(doc, doc, approximateMeasurer);
    const storage = new MemoryStorage();
    const out = await exportSketchBytes(storage, doc);
    expect(out.notWritten.some((line) => line.startsWith('Noise, texture and glass effects'))).toBe(true);
    const files = await unpack(out.bytes);
    const problems: string[] = [];
    for (const [name, value] of files) if (name.endsWith('.json') && name !== 'meta.json' && name !== 'user.json') schemaProblems(value, name, problems);
    expect(problems).toEqual([]);
    const back = (await readSketch(out.bytes, 'Back', env)).doc;
    expect(named(back, 'Outer').type).toBe('FRAME');
    const inner = named(back, 'Inner');
    // A frame in a frame: a group with a background that clips, its layout a smart layout.
    expect(inner.type === 'GROUP' || inner.type === 'FRAME').toBe(true);
    const background = kids(back, inner.id).find((k) => k.name === 'Background') as RectangleNode;
    expect(background).toMatchObject({ type: 'RECTANGLE', isMask: true, cornerRadius: 8 });
    const paths = named(back, 'Two paths') as BooleanOperationNode;
    expect(paths.type).toBe('BOOLEAN_OPERATION');
    const parts = kids(back, paths.id) as VectorNode[];
    expect(parts).toHaveLength(2);
    expect(parts[0]?.network.segments).toHaveLength(3);
    expect(parts[1]?.network.segments).toHaveLength(2);
    expect(parts[1]?.network.segments[0]?.tangentStart.x).toBeCloseTo(5);
  });

  it('keeps the direction a text is set to and its language', async () => {
    const start = createDocument('Languages');
    const pageId = (pagesOf(start)[0] as PageNode).id;
    const one = addLayer(start, 'TEXT', pageId, { name: 'Arabic', characters: 'مرحبا', direction: 'RTL', language: 'ar' });
    const two = addLayer(one.doc, 'TEXT', pageId, { name: 'Plain', characters: 'Plain', direction: 'AUTO' });
    const out = writeSketch(two.doc, {});
    const files = await unpack(out.bytes);
    const written = [...files].filter(([name]) => name.startsWith('pages/')).flatMap(([, value]) => (value as { layers: J[] }).layers);
    expect(written.map((item) => item.userInfo)).toEqual([{ evora: { textDirection: 'RTL', textLanguage: 'ar' } }, undefined]);
    const back = (await readSketch(out.bytes, 'Back', env)).doc;
    expect(named(back, 'Arabic')).toMatchObject({ direction: 'RTL', language: 'ar' });
    expect(named(back, 'Plain')).not.toHaveProperty('language');
    // What another program left there is not taken for a language.
    expect(evoraTextIn({ userInfo: { evora: { textDirection: 'UP', textLanguage: 7 } } })).toEqual({});
    expect(evoraTextIn({ userInfo: 'x' })).toEqual({});
  });
});
