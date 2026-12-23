import {
  addComponentProp,
  bindProp,
  createComponent,
  createComponentSet,
  createDocument,
  createInstance,
  createLayer,
  DEFAULT_MOTION,
  getChildIds,
  getPages,
  instanceOf,
  isLayer,
  makeSlot,
  mirrorId,
  patchNodes,
  restoreLayout,
  setInstanceProp,
  setTextCharacters,
  solidPaint,
  type AssetInfo,
  type Document,
  type LayerNode,
  type NodeId,
  type TextMeasurer,
} from '../src/core';

/**
 * Designs to write as React code: made with the editor's own operations, so
 * that the unit tests (in Node) and the browser test (in the application, with
 * its own measuring of text) speak about the same ones.
 */

type Layers = [type: string, props?: Record<string, unknown>, children?: Layers[]];

export interface ReactDesigns {
  doc: Document;
  /** The layers to export, by name. */
  ids: Record<string, NodeId>;
}

const paint = (hex: string) => solidPaint({ r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255 });
const shadow = { type: 'DROP_SHADOW', visible: true, color: { r: 0, g: 0, b: 0 }, opacity: 0.25, offsetX: 0, offsetY: 6, blur: 12, spread: 0, blendMode: 'NORMAL' };
const hug = { layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG' };
const pad = (y: number, x = y) => ({ paddingTop: y, paddingBottom: y, paddingLeft: x, paddingRight: x });
const text = (characters: string, props: Record<string, unknown> = {}): Layers => ['TEXT', { characters, name: characters, fontSize: 16, fills: ['#0f172a'], ...props }];

export function reactDesigns(measurer: TextMeasurer, photo: { hash: string; info: AssetInfo }): ReactDesigns {
  let doc: Document = { ...createDocument('React designs') };
  doc = { ...doc, assets: { ...doc.assets, [photo.hash]: photo.info } };
  const page = getPages(doc)[0]?.id as NodeId;
  const image = { type: 'IMAGE', imageHash: photo.hash, scaleMode: 'FILL', crop: { x: 0, y: 0, width: 1, height: 1 }, tileScale: 1, exposure: 0, contrast: 0, saturation: 0, flipX: false, flipY: false, opacity: 1, visible: true };
  let count = 0;
  const step = (next: Document | null | undefined): void => {
    if (!next) throw new Error('An operation did nothing.');
    doc = restoreLayout(doc, next, measurer);
  };
  const add = (parentId: NodeId, [type, props = {}, children = []]: Layers): NodeId => {
    const own = Object.fromEntries(Object.entries(props).map(([key, value]) => [key, (key === 'fills' || key === 'strokes') && Array.isArray(value) ? value.map((fill) => (fill === 'photo' ? image : typeof fill === 'string' ? paint(fill) : fill)) : value]));
    const made = createLayer(type as LayerNode['type'], parentId, `b${String(count++).padStart(5, '0')}`, own as never);
    doc = { ...doc, nodes: { ...doc.nodes, [made.id]: made } };
    for (const child of children) add(made.id, child);
    return made.id;
  };
  const put = (tree: Layers, parentId = page): NodeId => {
    const before = doc;
    const id = add(parentId, tree);
    doc = restoreLayout(before, doc, measurer);
    return id;
  };
  const component = (id: NodeId): NodeId => {
    const out = createComponent(doc, [id]);
    step(out?.doc);
    return out?.id as NodeId;
  };
  /** The layer with a name in another; in an instance too. */
  const find = (parentId: NodeId, name: string): NodeId => {
    const look = (at: NodeId): NodeId | null => {
      for (const id of getChildIds(doc, at)) {
        if (doc.nodes[id]?.name === name) return id;
        const inner = look(id);
        if (inner) return inner;
      }
      return null;
    };
    const found = look(parentId);
    if (!found) throw new Error(`no layer ${name}`);
    return found;
  };
  const property = (owner: NodeId, type: 'TEXT' | 'BOOLEAN' | 'INSTANCE_SWAP', name: string, layers: NodeId[]): string => {
    const out = addComponentProp(doc, owner, type, name);
    step(out?.doc);
    for (const id of layers) step(bindProp(doc, id, type, out?.id ?? ''));
    return out?.id ?? '';
  };
  const instance = (id: NodeId, parentId: NodeId, props: Record<string, unknown> = {}): NodeId => {
    const out = createInstance(doc, id, { parentId, at: { x: 0, y: 0 } });
    step(out?.doc);
    const made = out?.id as NodeId;
    step(patchNodes(doc, { [made]: { order: `b${String(count++).padStart(5, '0')}`, ...props } as never }));
    return made;
  };
  const patch = (id: NodeId, props: Record<string, unknown>): void => step(patchNodes(doc, { [id]: props as never }));

  // Icons, one of them drawn, and a button with variants and properties.
  const star = component(put(['FRAME', { name: 'Icon/Star', x: 2000, y: 0, width: 16, height: 16, fills: [] }, [['STAR', { name: 'Star shape', x: 1, y: 1, width: 14, height: 14, fills: ['#facc15'] }]]]));
  const dot = component(put(['FRAME', { name: 'Icon/Dot', x: 2000, y: 40, width: 16, height: 16, fills: [] }, [['ELLIPSE', { name: 'Dot', x: 3, y: 3, width: 10, height: 10, fills: ['#4ade80'] }]]]));
  const variants = ([['Small', 'false', 8, 14, '#2563eb'], ['Small', 'true', 8, 14, '#94a3b8'], ['Large', 'false', 14, 18, '#7c3aed'], ['Large', 'true', 14, 18, '#cbd5e1']] as const).map(([size, disabled, gap, fontSize, fill], i) => {
    const id = put(['FRAME', { name: `Size=${size}, Disabled=${disabled}`, x: 2100, y: i * 80, layoutMode: 'HORIZONTAL', itemSpacing: 8, ...pad(gap, gap * 2), counterAxisAlignItems: 'CENTER', ...hug, cornerRadius: 10, fills: [fill] }]);
    instance(star, id, { name: 'Icon' });
    put(text('Button', { name: 'Label', fontSize, fontWeight: 600, fills: ['#ffffff'] }), id);
    return component(id);
  });
  const made = createComponentSet(doc, variants);
  step(made?.doc);
  const set = made?.id as NodeId;
  patch(set, { name: 'Button' });
  const label = property(set, 'TEXT', 'Label', variants.map((id) => find(id, 'Label')));
  const hasIcon = property(set, 'BOOLEAN', 'Has icon', variants.map((id) => find(id, 'Icon')));
  const icon = property(set, 'INSTANCE_SWAP', 'Icon', variants.map((id) => find(id, 'Icon')));
  const button = (variant: number, parentId: NodeId, values: { label?: string; icon?: boolean | NodeId }, props: Record<string, unknown> = {}): NodeId => {
    const id = instance(variants[variant] as NodeId, parentId, { name: 'Button', ...props });
    if (values.label) step(setInstanceProp(doc, [id], label, values.label));
    if (typeof values.icon === 'boolean') step(setInstanceProp(doc, [id], hasIcon, values.icon));
    if (typeof values.icon === 'string') step(setInstanceProp(doc, [id], icon, values.icon));
    return id;
  };

  // A screen of nested Auto Layout with instances, one stretched and one with a colour of its own.
  const screen = put(['FRAME', { name: 'Plan screen', x: 0, y: 0, width: 420, height: 560, layoutMode: 'VERTICAL', itemSpacing: 20, ...pad(24), fills: ['#f1f5f9'], clipsContent: true }, [
    text('Choose a plan', { name: 'Title', fontSize: 32, fontWeight: 700, letterSpacing: -0.5 }),
    ['RECTANGLE', { name: 'Hero photo', width: 100, height: 120, layoutSizingHorizontal: 'FILL', cornerRadius: 16, fills: ['photo'] }],
    text('Every plan has all of the features, with <braces> {and} more than one line of text to wrap.', { name: 'Intro', layoutSizingHorizontal: 'FILL', textAutoResize: 'HEIGHT', lineHeight: 24, fills: ['#475569'] }),
    ['FRAME', { name: 'Card', layoutMode: 'VERTICAL', itemSpacing: 12, ...pad(20), layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'HUG', cornerRadius: 14, fills: ['#ffffff'], strokes: ['#cbd5e1'], strokeWeight: 2, strokeAlign: 'INSIDE', effects: [shadow] }, [
      text('Team plan', { fontWeight: 600, fontSize: 18 }),
      ['FRAME', { name: 'Actions', layoutMode: 'HORIZONTAL', itemSpacing: 12, layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'HUG', counterAxisAlignItems: 'CENTER', fills: [] }],
    ]],
  ]]);
  const actions = find(screen, 'Actions');
  button(2, actions, { label: 'Buy "now"' }, { layoutSizingHorizontal: 'FILL' });
  button(0, actions, { label: 'Ask us', icon: dot });
  const wide = button(1, find(screen, 'Card'), { icon: false }, { layoutSizingHorizontal: 'FILL', primaryAxisAlignItems: 'CENTER' });
  patch(wide, { fills: [paint('#0f766e')] });

  // Layers placed freely: strokes on each side of the edge, drawn shapes, a turned one, a mask and styled text.
  const poster = put(['FRAME', { name: 'Poster', x: 500, y: 0, width: 520, height: 400, fills: ['#fffbeb'], clipsContent: true }, [
    ['RECTANGLE', { name: 'Inside', x: 20, y: 20, width: 90, height: 70, fills: ['#fde68a'], strokes: ['#b45309'], strokeWeight: 6, strokeAlign: 'INSIDE', cornerRadius: 12 }],
    ['RECTANGLE', { name: 'Centre', x: 130, y: 20, width: 90, height: 70, fills: ['#fde68a'], strokes: ['#b45309'], strokeWeight: 6, strokeAlign: 'CENTER' }],
    ['RECTANGLE', { name: 'Outside', x: 250, y: 20, width: 90, height: 70, fills: ['#fde68a'], strokes: ['#b45309'], strokeWeight: 6, strokeAlign: 'OUTSIDE' }],
    ['RECTANGLE', { name: 'Two sides', x: 370, y: 20, width: 90, height: 70, fills: ['#fde68a'], strokes: ['#b45309'], strokeWeight: 1, strokeSides: { top: 0, right: 8, bottom: 4, left: 0 }, strokeAlign: 'INSIDE' }],
    ['RECTANGLE', { name: 'Turned', x: 60, y: 120, width: 90, height: 50, rotation: 25, fills: ['#7c3aed'] }],
    ['STAR', { name: 'Star', x: 170, y: 120, width: 80, height: 80, fills: ['#e11d48'], strokes: ['#000000'], strokeWeight: 2, strokeAlign: 'CENTER' }],
    ['ELLIPSE', { name: 'Pie', x: 280, y: 120, width: 80, height: 80, fills: ['#16a34a'], arcSweep: 250, arcRatio: 0.5 }],
    ['ELLIPSE', { name: 'Glow', x: 400, y: 125, width: 70, height: 70, fills: ['#0ea5e9'], effects: [{ type: 'LAYER_BLUR', visible: true, radius: 6 }] }],
    ['GROUP', { name: 'Round photo', x: 20, y: 230, width: 100, height: 100 }, [['ELLIPSE', { x: 0, y: 0, width: 100, height: 100, fills: ['#000000'], isMask: true }], ['RECTANGLE', { x: 0, y: 10, width: 120, height: 80, fills: ['photo'] }]]],
    ['FRAME', { name: 'Panel', x: 150, y: 230, width: 160, height: 100, cornerRadius: 20, fills: ['photo'], clipsContent: true }, [text('On a photo', { x: 20, y: 38, fontWeight: 700, fills: ['#ffffff'] })]],
    text('Small, BIG and red', { name: 'Styled', x: 330, y: 250, styleRanges: [{ start: 7, end: 10, fontSize: 28, fontWeight: 700 }, { start: 15, end: 18, color: { r: 0.8, g: 0, b: 0 }, textDecoration: 'UNDERLINE' }] }),
    text('In the middle', { x: 330, y: 310, width: 160, height: 60, textAutoResize: 'NONE', textAlign: 'CENTER', verticalAlign: 'MIDDLE' }),
  ]]);

  // A component with a slot, texts and layers changed without a property for it, and one changed beyond what props say.
  const row = component(put(['FRAME', { name: 'Setting row', x: 2400, y: 0, width: 360, height: 10, layoutMode: 'HORIZONTAL', itemSpacing: 12, ...pad(12, 16), layoutSizingVertical: 'HUG', counterAxisAlignItems: 'CENTER', fills: ['#ffffff'], cornerRadius: 8 }, [
    ['RECTANGLE', { name: 'Badge', width: 12, height: 12, cornerRadius: 6, fills: ['#e11d48'] }],
    text('Notifications', { name: 'Name', layoutSizingHorizontal: 'FILL', textAutoResize: 'HEIGHT' }),
    ['FRAME', { name: 'Trailing', layoutMode: 'HORIZONTAL', ...hug, fills: [] }, [text('On', { name: 'State', fontSize: 14, fills: ['#64748b'] })]],
  ]]));
  step(makeSlot(doc, find(row, 'Trailing'), { name: 'Trailing' })?.doc);
  const list = put(['FRAME', { name: 'Settings list', x: 0, y: 700, width: 392, height: 100, layoutMode: 'VERTICAL', itemSpacing: 8, ...pad(16), layoutSizingVertical: 'HUG', fills: ['#e2e8f0'] }]);
  put(['RECTANGLE', { name: 'Turned mark', width: 60, height: 20, rotation: 30, fills: ['#7c3aed'] }], list);
  put(['FRAME', { name: 'Faces', layoutMode: 'HORIZONTAL', itemSpacing: -12, itemReverseZIndex: true, ...hug, fills: [] }, ['#e11d48', '#2563eb', '#16a34a'].map((fill): Layers => ['ELLIPSE', { name: 'Face', width: 40, height: 40, fills: [fill], strokes: ['#ffffff'], strokeWeight: 3 }])], list);
  instance(row, list);
  const second = instance(row, list, { layoutSizingHorizontal: 'FILL' });
  step(setTextCharacters(doc, mirrorId(second, find(row, 'Name')), 'Sounds & haptics'));
  patch(mirrorId(second, find(row, 'Badge')), { visible: false });
  const third = instance(row, list);
  patch(mirrorId(third, find(row, 'Badge')), { fills: [paint('#2563eb')], cornerRadius: 0 });
  const fourth = instance(row, list);
  const before = doc;
  add(mirrorId(fourth, find(row, 'Trailing')), ['RECTANGLE', { name: 'Switch', width: 36, height: 20, cornerRadius: 10, fills: ['#16a34a'] }]);
  doc = restoreLayout(before, doc, measurer);

  // Something that moves.
  const mover = put(['FRAME', { name: 'Loader', x: 1100, y: 0, width: 120, height: 60, fills: ['#0f172a'] }, [['RECTANGLE', { name: 'Ball', x: 10, y: 20, width: 20, height: 20, cornerRadius: 10, fills: ['#38bdf8'] }]]]);
  const ball = find(mover, 'Ball');
  patch(mover, { motion: { ...DEFAULT_MOTION, tracks: [{ nodeId: ball, property: 'x', keyframes: [{ time: 0, value: 10, easing: 'LINEAR' }, { time: 1000, value: 90, easing: 'LINEAR' }] }] } });

  if (!Object.values(doc.nodes).some((node) => isLayer(node) && instanceOf(doc, node.id) !== null)) throw new Error('no instances');
  return { doc, ids: { screen, poster, list, button: set, row, mover, star } };
}
