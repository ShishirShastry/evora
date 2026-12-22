/**
 * The app's side of Evora's Figma compatibility layer (see `shim.js`, which
 * runs in the plugin's sandbox). It gives the sandbox a copy of the document
 * when the plugin starts ("figma.init"), carries out the changes the plugin
 * made to its copy ("figma.apply", a list of operations) after checking each
 * one, and tells the sandbox of every change to the document, the selection,
 * the page and the view ("figma.sync" events), so the copy stays the file.
 *
 * The plugin's permissions still decide: reading needs "read" (without it the
 * copy is empty), every change needs "write", exports "export", the window
 * "ui", storage "storage". A file that may only be viewed refuses every change.
 * Every change goes through the editor store as an undo step named after the
 * plugin; the steps of one run are folded into one, as in Figma, until the
 * plugin calls `figma.commitUndo()`.
 */
import {
  addLayer,
  addMode,
  addPage,
  addVariantProperty,
  applyStyle,
  bindProp,
  bindStyleVariable,
  bindVariable,
  booleanNodes,
  createCollection,
  createComponent,
  createComponentSet,
  createInstance,
  createLayer,
  createPage,
  createVariable,
  cssFor,
  deleteCollection,
  deleteNodes,
  deletePage,
  deleteVariable,
  detachInstances,
  flattenNodes,
  getAncestorIds,
  getChildIds,
  getDescendantIds,
  getPageIdOf,
  insertionKeys,
  isComponent,
  isContainer,
  isInstance,
  isLayer,
  jsonValue,
  movePage,
  networkFromSubpaths,
  parsePathData,
  patchNodes,
  placeSvg,
  readSvg,
  removeComponentProp,
  removeMode,
  removeVariantProperty,
  renameCollection,
  renameComponentProp,
  renameMode,
  renameVariantProperty,
  repairNode,
  resetInstances,
  setInstanceProp,
  setInstanceVariant,
  setNodes,
  setPropDefault,
  setPropPreferred,
  setTable,
  setVariableMode,
  setVariableValue,
  setVariantValue,
  swapInstances,
  syncInstances,
  ungroupNodes,
  groupNodes,
  updateVariable,
  widgetFrameOf,
  PLUGIN_DATA_LIMIT,
  addComponentProp,
  mirrorId,
  type ComponentPropType,
  type DesignNode,
  type Document,
  type FrameNode,
  type LayerNode,
  type LayerType,
  type NodeId,
  type PageNode,
  type Style,
  type StyleRefs,
  type VariableType,
  type VariableValue,
} from '../../core';
import type { HistoryMark } from '../../state/editorStore';
import type { Permission } from '../manifest';
import type { PluginApiEnvironment } from '../api';

/** A change the plugin cannot make, or made wrongly: the message goes to the plugin's console. */
export class FigmaHostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FigmaHostError';
  }
}

/** What the host needs from the plugin API it serves. */
export interface FigmaHostContext {
  env: PluginApiEnvironment;
  allows(permission: Permission | null): boolean;
  /** Sends an event to the sandbox, whether or not the plugin listens for it. */
  send(name: string, data: unknown): void;
}

type Op = Record<string, unknown> & { op: string };

const ID = /^[A-Za-z0-9]{16}$/;
const LAYER_TYPES: readonly LayerType[] = ['FRAME', 'GROUP', 'RECTANGLE', 'ELLIPSE', 'LINE', 'POLYGON', 'STAR', 'TEXT', 'VECTOR', 'BOOLEAN_OPERATION'];

/**
 * The layer properties (Evora's names) the Figma layer may set. Structure
 * (parent, order, type, what a frame is), instances' links, widgets and
 * plugin data are changed only by their own operations.
 */
const SETTABLE = new Set([
  'name', 'visible', 'locked', 'x', 'y', 'width', 'height', 'rotation', 'opacity', 'fills', 'strokes', 'strokeWeight', 'strokeAlign', 'strokeCap', 'strokeJoin',
  'dashPattern', 'strokeMiterAngle', 'dashCap', 'startCap', 'endCap', 'effects', 'blendMode', 'constraints', 'isMask', 'maskType', 'layoutSizingHorizontal', 'layoutSizingVertical', 'layoutPositioning',
  'minWidth', 'maxWidth', 'minHeight', 'maxHeight', 'gridColumnAnchorIndex', 'gridRowAnchorIndex', 'gridColumnSpan', 'gridRowSpan', 'gridChildHorizontalAlign',
  'gridChildVerticalAlign', 'strokeSides', 'cornerSmoothing', 'constrainProportions',
  // frames
  'clipsContent', 'cornerRadius', 'cornerRadii', 'layoutGrids', 'guides', 'layoutMode', 'layoutWrap', 'primaryAxisAlignItems', 'counterAxisAlignItems',
  'counterAxisAlignContent', 'itemSpacing', 'counterAxisSpacing', 'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom', 'itemsReversed',
  'strokesIncludedInLayout', 'itemReverseZIndex', 'gridColumnSizes', 'gridRowSizes', 'description', 'docLinks', 'overflow', 'hiddenFromPublishing',
  // shapes
  'arcStart', 'arcSweep', 'arcRatio', 'startArrow', 'endArrow', 'pointCount', 'innerRadius', 'network', 'windingRule', 'regionFills', 'operation', 'includeStrokes', 'includeText',
  // text
  'characters', 'fontFamily', 'fontSize', 'fontWeight', 'italic', 'lineHeight', 'letterSpacing', 'textAlign', 'verticalAlign', 'textAutoResize',
  'textDecoration', 'textCase', 'listType', 'paragraphSpacing', 'styleRanges', 'textTruncation', 'maxLines', 'paragraphIndent', 'listSpacing',
  'hangingPunctuation', 'lineHeightPercent', 'letterSpacingPercent', 'textDecorationStyle', 'textDecorationThickness', 'textDecorationOffset',
  'textDecorationColor', 'textDecorationSkipInk', 'fontFeatures', 'fontVariations', 'textWrap', 'leadingTrim',
]);

const PAGE_SETTABLE = new Set(['name', 'backgroundColor', 'guides']);

/** A layer of each type as Evora makes it: what a property absent from a layer means. */
const TEMPLATES: Record<string, DesignNode> = {};
for (const type of LAYER_TYPES) TEMPLATES[type] = createLayer(type, 'parent', 'a0', type === 'TEXT' ? { characters: '' } : {});
TEMPLATES.PAGE = createPage('Page', 'a0');

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown, what: string): string {
  if (typeof value !== 'string' || !value) throw new FigmaHostError(`Expected ${what}.`);
  return value;
}

function freshId(doc: Document, value: unknown): NodeId {
  if (typeof value !== 'string' || !ID.test(value)) throw new FigmaHostError('A new layer needs an ID of 16 letters and digits.');
  if (doc.nodes[value]) throw new FigmaHostError(`There is already a layer with the ID "${value}".`);
  return value;
}

/** A layer's or page's ID given back to it: the node moved to another key, its children with it. */
function renameNode(doc: Document, from: NodeId, to: NodeId): Document {
  if (from === to) return doc;
  const node = doc.nodes[from];
  if (!node) return doc;
  const changes: Record<NodeId, DesignNode | null> = { [from]: null, [to]: { ...node, id: to } as DesignNode };
  for (const child of getChildIds(doc, from)) changes[child] = { ...(doc.nodes[child] as DesignNode), parentId: to } as DesignNode;
  return setNodes(doc, changes);
}

/** Puts a node at a place among a parent's children (bottom to top). */
function placeAt(doc: Document, id: NodeId, parentId: NodeId | null, index: unknown): Document {
  const count = getChildIds(doc, parentId).filter((child) => child !== id).length;
  const at = typeof index === 'number' && Number.isInteger(index) ? Math.max(0, Math.min(index, count)) : count;
  const { keys, rekeyed } = insertionKeys(doc, parentId, at, 1, new Set([id]));
  return patchNodes(doc, { ...rekeyed, [id]: { parentId, order: keys[0] as string } } as Parameters<typeof patchNodes>[1]);
}

/** Merges properties (Evora's names) into a layer and repairs it as opening a file would. */
function withProps(node: DesignNode, raw: unknown, allowed: ReadonlySet<string>): DesignNode {
  if (!isObject(raw)) throw new FigmaHostError('Properties must be given as an object.');
  const merged: Record<string, unknown> = { ...node };
  const template = TEMPLATES[node.type] as unknown as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) throw new FigmaHostError(`"${key}" cannot be set by a plugin.`);
    const value = jsonValue(raw[key]);
    if (value === undefined) throw new FigmaHostError(`"${key}" must be plain data.`);
    // Null takes away a property a layer may go without.
    if (value === null && !(key in template)) delete merged[key];
    else merged[key] = value;
  }
  const repaired = repairNode(node.id, merged);
  if (!repaired || repaired.type !== node.type) throw new FigmaHostError('Those properties cannot be set on this layer.');
  return repaired;
}

export class FigmaHost {
  private unwatch: (() => void) | null = null;
  private mark: HistoryMark | null = null;
  /** Whether the store change being made is the plugin's own (for the "origin" of document changes). */
  private applying = false;

  constructor(private readonly ctx: FigmaHostContext) {}

  private get store() {
    return this.ctx.env.store;
  }

  dispose(): void {
    this.unwatch?.();
    this.unwatch = null;
  }

  async call(method: string, args: readonly unknown[]): Promise<unknown> {
    const [a, b] = args;
    switch (method) {
      case 'figma.init':
        this.watch();
        return this.snapshot();
      case 'figma.apply':
        if (!this.ctx.allows('write')) throw new FigmaHostError(`${this.ctx.env.manifest.name} does not have the "write" permission, which changing the file needs.`);
        return this.apply(Array.isArray(a) ? (a as Op[]) : [], isObject(b) && b.commitUndo === true);
      case 'figma.loadFont':
        return null;
      case 'figma.fonts':
        return this.fonts();
      case 'figma.showUI': {
        if (!this.ctx.allows('ui')) throw new FigmaHostError(`${this.ctx.env.manifest.name} does not have the "ui" permission, which figma.showUI needs.`);
        const options = isObject(b) ? b : {};
        const size = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.max(40, Math.min(1600, value))) : fallback);
        this.ctx.env.showUI?.({
          width: size(options.width, 100),
          height: size(options.height, 100),
          title: typeof options.title === 'string' && options.title.trim() ? options.title.trim().slice(0, 80) : this.ctx.env.manifest.name,
          visible: options.visible !== false,
          ...(typeof a === 'string' ? { html: a.slice(0, 2_000_000) } : {}),
          figma: { themeColors: options.themeColors === true },
        });
        return null;
      }
      case 'figma.uiVisible':
        if (!this.ctx.allows('ui')) throw new FigmaHostError('The window needs the "ui" permission.');
        this.ctx.env.setUiVisible?.(a === true);
        return null;
      case 'figma.viewport': {
        if (!this.ctx.allows('read')) throw new FigmaHostError('figma.viewport needs the "read" permission.');
        const v = isObject(a) ? a : {};
        const num = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
        const current = this.store.getState().viewport;
        this.store.getState().setViewport({ x: num(v.x, current.x), y: num(v.y, current.y), zoom: Math.max(0.01, Math.min(256, num(v.zoom, current.zoom))) });
        return null;
      }
      case 'figma.scrollIntoView': {
        if (!this.ctx.allows('read')) throw new FigmaHostError('figma.viewport needs the "read" permission.');
        const ids = Array.isArray(a) ? a.filter((id): id is string => typeof id === 'string') : [];
        this.ctx.env.zoomTo?.(ids);
        return null;
      }
      case 'figma.imageSize': {
        const info = typeof a === 'string' ? this.store.getState().doc.assets[a] : undefined;
        if (!info) throw new FigmaHostError('There is no image with that hash in this file.');
        return { width: info.width ?? 0, height: info.height ?? 0 };
      }
      case 'figma.undo':
        if (!this.ctx.allows('write')) throw new FigmaHostError('figma.triggerUndo needs the "write" permission.');
        this.store.getState().undo();
        this.mark = null;
        return null;
      case 'figma.css': {
        if (!this.ctx.allows('read')) throw new FigmaHostError('getCSSAsync needs the "read" permission.');
        // Evora's own CSS for the layer (Developer Mode), as Figma's { property: value }.
        const out: Record<string, string> = {};
        for (const line of cssFor(this.store.getState().doc, str(a, 'a layer ID')).split('\n')) {
          const match = /^\s*([a-z-]+):\s*(.*?);?\s*$/.exec(line);
          if (match) out[match[1] as string] = match[2] as string;
        }
        return out;
      }
      case 'figma.saveVersion':
        if (!this.ctx.env.saveVersion) throw new FigmaHostError('figma.saveVersionHistoryAsync: this file has no version history here.');
        return { id: await this.ctx.env.saveVersion(typeof a === 'string' && a.trim() ? a.trim().slice(0, 200) : this.ctx.env.manifest.name) };
      case 'figma.openExternal':
        if (typeof a !== 'string' || !/^https?:\/\//.test(a)) throw new FigmaHostError('figma.openExternal opens http and https addresses only.');
        this.ctx.env.openExternal?.(a);
        return null;
    }
    throw new FigmaHostError(`${method} is not part of Evora's Figma layer.`);
  }

  private fonts(): { fontName: { family: string; style: string } }[] {
    const families = this.ctx.env.fonts?.() ?? ['Inter'];
    const styles = ['Thin', 'Extra Light', 'Light', 'Regular', 'Medium', 'Semi Bold', 'Bold', 'Extra Bold', 'Black'];
    const out: { fontName: { family: string; style: string } }[] = [];
    for (const family of families) {
      for (const style of styles) {
        out.push({ fontName: { family, style } });
        out.push({ fontName: { family, style: style === 'Regular' ? 'Italic' : `${style} Italic` } });
      }
    }
    return out;
  }

  /** What the sandbox starts from: the document (with "read"), the page, selection and view, and Evora's new layers. */
  snapshot(): Record<string, unknown> {
    const state = this.store.getState();
    const doc = state.doc;
    const assets: Record<string, { width: number; height: number }> = {};
    for (const hash in doc.assets) assets[hash] = { width: doc.assets[hash]?.width ?? 0, height: doc.assets[hash]?.height ?? 0 };
    return {
      readOnly: state.readOnly,
      doc: this.ctx.allows('read') ? { id: doc.id, name: doc.name, nodes: doc.nodes, styles: doc.styles, variables: doc.variables, variableCollections: doc.variableCollections } : null,
      pageId: state.pageId,
      selection: [...state.selection],
      viewport: { x: state.viewport.x, y: state.viewport.y, zoom: state.viewport.zoom, width: state.canvasSize.width || 1200, height: state.canvasSize.height || 800 },
      templates: TEMPLATES,
      assets,
      user: this.ctx.env.user ?? { id: 'local', name: 'You', photoUrl: null, color: '#0d99ff', sessionId: 0 },
    };
  }

  /** Tells the sandbox of every change while the plugin runs. */
  private watch(): void {
    if (this.unwatch) return;
    const read = this.ctx.allows('read');
    this.unwatch = this.store.subscribe((state, previous) => {
      const data: Record<string, unknown> = {};
      if (read && state.doc !== previous.doc) {
        const nodes: Record<string, DesignNode | null> = {};
        let any = false;
        if (state.doc.nodes !== previous.doc.nodes) {
          for (const id in state.doc.nodes) {
            if (state.doc.nodes[id] !== previous.doc.nodes[id]) {
              nodes[id] = state.doc.nodes[id] as DesignNode;
              any = true;
            }
          }
          for (const id in previous.doc.nodes) {
            if (!(id in state.doc.nodes)) {
              nodes[id] = null;
              any = true;
            }
          }
        }
        if (any) data.nodes = nodes;
        const tables: Record<string, Record<string, unknown>> = {};
        for (const table of ['styles', 'variables', 'variableCollections'] as const) {
          const now = state.doc[table] as Record<string, unknown>;
          const before = previous.doc[table] as Record<string, unknown>;
          if (now === before) continue;
          const changed: Record<string, unknown> = {};
          for (const id in now) if (now[id] !== before[id]) changed[id] = now[id];
          for (const id in before) if (!(id in now)) changed[id] = null;
          if (Object.keys(changed).length > 0) tables[table] = changed;
        }
        if (Object.keys(tables).length > 0) data.tables = tables;
        if (state.doc.assets !== previous.doc.assets) {
          const added: Record<string, { width: number; height: number }> = {};
          for (const hash in state.doc.assets) if (!previous.doc.assets[hash]) added[hash] = { width: state.doc.assets[hash]?.width ?? 0, height: state.doc.assets[hash]?.height ?? 0 };
          data.assets = added;
        }
      }
      if (read && (state.selection !== previous.selection || state.pageId !== previous.pageId)) data.selection = [...state.selection];
      if (state.pageId !== previous.pageId) data.pageId = state.pageId;
      if (state.viewport !== previous.viewport || state.canvasSize !== previous.canvasSize) {
        data.viewport = { x: state.viewport.x, y: state.viewport.y, zoom: state.viewport.zoom, width: state.canvasSize.width || 1200, height: state.canvasSize.height || 800 };
      }
      if (state.readOnly !== previous.readOnly) data.readOnly = state.readOnly;
      if (Object.keys(data).length === 0) return;
      data.origin = this.applying ? 'LOCAL' : 'REMOTE';
      this.ctx.send('figma.sync', data);
    });
  }

  /** Carries out the plugin's operations, in order, as one change. Each that cannot be made is skipped, and said why. */
  async apply(ops: Op[], commitUndo: boolean): Promise<{ errors: string[]; images: Record<string, string> }> {
    const errors: string[] = [];
    const images: Record<string, string> = {};
    if (this.store.getState().readOnly) throw new FigmaHostError('This file can only be viewed here, so plugins cannot change it.');
    // Images first: keeping one with the file takes time, and later operations use its hash.
    for (const op of ops) {
      if (!isObject(op) || op.op !== 'image') continue;
      try {
        const bytes = op.bytes instanceof Uint8Array ? op.bytes : null;
        if (!bytes || bytes.length === 0) throw new FigmaHostError('figma.createImage needs the image file\'s bytes.');
        if (!this.ctx.env.addImage) throw new FigmaHostError('Images cannot be added here.');
        const mime = imageType(bytes);
        if (!mime) throw new FigmaHostError('figma.createImage takes PNG, JPEG, WebP or GIF files.');
        const image = await this.ctx.env.addImage(bytes, mime);
        images[String(op.hash)] = image.hash;
      } catch (error) {
        errors.push(`figma.createImage: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const state = this.store.getState();
    let doc = state.doc;
    let select: NodeId[] | undefined;
    let page: NodeId | undefined;
    let unsynced = false;
    let synced = false;
    let base = state.doc;
    for (const op of ops) {
      if (!isObject(op) || typeof op.op !== 'string' || op.op === 'image') continue;
      try {
        // The layers of an instance made (or changed) earlier in this list are made now, when an operation needs them, as the
        // store would make them at the end: what was changed in instances so far is kept as their overrides.
        if (unsynced && (INSTANCE_OPS.has(op.op) || refersToMissing(doc, op))) {
          doc = syncInstances(base, doc, true);
          base = doc;
          unsynced = false;
          synced = true;
        }
        if (op.op === 'select') {
          select = Array.isArray(op.ids) ? op.ids.filter((id): id is string => typeof id === 'string' && isLayer(doc.nodes[id])) : [];
          continue;
        }
        if (op.op === 'setPage') {
          const id = str(op.id, 'a page ID');
          const node = doc.nodes[id];
          if (node?.type !== 'PAGE' || node.library) throw new FigmaHostError('That is not a page of this file.');
          page = id;
          select = [];
          continue;
        }
        const before = doc;
        doc = this.op(doc, swapHashes(op, images));
        if (doc !== before) unsynced = true;
      } catch (error) {
        errors.push(`${describeOp(op.op)}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    // What was changed in instances made in this list is their overrides, as for any other instance.
    if (synced && unsynced) doc = syncInstances(base, doc, true);
    if (doc !== state.doc || select !== undefined || page !== undefined) {
      if (commitUndo) this.mark = null;
      const before = this.store.getState().undoStack.length;
      const mark = this.mark ?? this.store.getState().historyMark();
      this.applying = true;
      try {
        this.store.getState().apply(this.ctx.env.manifest.name, () => doc, { ...(select ? { select } : {}), ...(page ? { page } : {}) });
      } finally {
        this.applying = false;
      }
      const after = this.store.getState();
      if (after.undoStack.length > before) {
        // One plugin run is one undo step (as in Figma), while nothing else was done in between.
        const added = after.undoStack.slice(mark.length);
        if (this.mark && added.length >= 2 && added.every((entry) => entry.label === this.ctx.env.manifest.name)) after.squashHistory(this.mark, this.ctx.env.manifest.name);
        else this.mark = { length: before, doc: state.doc };
      }
    }
    return { errors, images };
  }

  private layer(doc: Document, value: unknown, changing = true): LayerNode {
    const id = str(value, 'a layer ID');
    const node = doc.nodes[id];
    if (!isLayer(node)) throw new FigmaHostError(`There is no layer with the ID "${id}".`);
    if (changing && widgetFrameOf(doc, id)) throw new FigmaHostError('Layers drawn by a widget cannot be changed by other plugins.');
    return node;
  }

  /** A parent new or moved layers may go in. */
  private parent(doc: Document, value: unknown, moving?: NodeId): NodeId {
    const id = str(value, 'a parent ID');
    const node = doc.nodes[id];
    if (!node || !isContainer(node) || (node.type === 'PAGE' && node.library)) throw new FigmaHostError(`"${id}" is not a page, frame or group that layers can go in.`);
    if (widgetFrameOf(doc, id)) throw new FigmaHostError('Layers cannot be put inside a widget: its plugin draws what is in it.');
    const chain = [id, ...getAncestorIds(doc, id)];
    if (moving && chain.includes(moving)) throw new FigmaHostError('A layer cannot be moved inside itself.');
    if (chain.some((ancestor) => isInstance(doc.nodes[ancestor]))) throw new FigmaHostError('Layers cannot be put inside an instance.');
    return id;
  }

  private op(doc: Document, op: Op): Document {
    switch (op.op) {
      case 'create': {
        const id = freshId(doc, op.id);
        const type = op.type as LayerType;
        if (!LAYER_TYPES.includes(type)) throw new FigmaHostError(`"${String(op.type)}" is not a layer type.`);
        const parentId = this.parent(doc, op.parentId);
        const added = addLayer(doc, type, parentId, {}, typeof op.index === 'number' ? op.index : undefined);
        let next = renameNode(added.doc, added.id, id);
        let node = withProps(next.nodes[id] as DesignNode, op.props ?? {}, SETTABLE);
        if (op.kind === 'COMPONENT' || op.kind === 'SECTION') {
          if (type !== 'FRAME') throw new FigmaHostError('Only a frame can be a component or a section.');
          if (op.kind === 'COMPONENT' && [parentId, ...getAncestorIds(next, parentId)].some((a) => isComponent(next.nodes[a]) || isInstance(next.nodes[a]))) {
            throw new FigmaHostError('A component cannot be made inside a component or an instance.');
          }
          node = { ...(node as FrameNode), kind: op.kind };
        }
        next = setNodes(next, { [id]: node });
        return next;
      }
      case 'set': {
        const node = this.layer(doc, op.id);
        return setNodes(doc, { [node.id]: withProps(node, op.props, SETTABLE) });
      }
      case 'move': {
        const node = this.layer(doc, op.id);
        if (node.sourceId !== null && getAncestorIds(doc, node.id).some((a) => isInstance(doc.nodes[a]))) throw new FigmaHostError('A layer inside an instance cannot be moved out of it.');
        const parentId = this.parent(doc, op.parentId, node.id);
        let next = placeAt(doc, node.id, parentId, op.index);
        if (isObject(op.props) && Object.keys(op.props).length > 0) {
          const moved = next.nodes[node.id] as DesignNode;
          next = setNodes(next, { [node.id]: withProps(moved, op.props, new Set(['x', 'y', 'rotation'])) });
        }
        return next;
      }
      case 'remove': {
        const node = this.layer(doc, op.id);
        if (node.sourceId !== null && getAncestorIds(doc, node.id).some((a) => isInstance(doc.nodes[a]))) throw new FigmaHostError('A layer inside an instance cannot be removed.');
        return deleteNodes(doc, [node.id]);
      }
      case 'clone':
        return this.clone(doc, op);
      case 'group': {
        const ids = this.sameParent(doc, op.ids);
        const id = freshId(doc, op.id);
        const grouped = groupNodes(doc, ids);
        if (!grouped) throw new FigmaHostError('Those layers cannot be grouped.');
        const next = renameNode(grouped.doc, grouped.id, id);
        return placeAt(next, id, (next.nodes[id] as LayerNode).parentId, op.index);
      }
      case 'ungroup': {
        const node = this.layer(doc, op.id);
        if (node.type === 'FRAME' && node.kind !== 'FRAME') throw new FigmaHostError('Only a group or a plain frame can be ungrouped.');
        if (node.type === 'FRAME') {
          // A frame lets its layers go to its parent, where they are on the page.
          const parentId = node.parentId;
          let next = doc;
          getChildIds(doc, node.id).forEach((child, i) => {
            const layer = next.nodes[child] as LayerNode;
            next = placeAt(next, child, parentId, getChildIds(next, parentId).indexOf(node.id) + i);
            next = setNodes(next, { [child]: { ...(next.nodes[child] as LayerNode), x: layer.x + node.x, y: layer.y + node.y } as LayerNode });
          });
          return deleteNodes(next, [node.id]);
        }
        return ungroupNodes(doc, [node.id]).doc;
      }
      case 'boolean':
      case 'flatten': {
        const ids = this.sameParent(doc, op.ids);
        const id = freshId(doc, op.id);
        const operation = String(op.operation ?? '');
        const out = op.op === 'flatten' ? flattenNodes(doc, ids) : booleanNodes(doc, ids, operation as 'UNION' | 'SUBTRACT' | 'INTERSECT' | 'EXCLUDE');
        if (!out) throw new FigmaHostError(`Those layers cannot be ${op.op === 'flatten' ? 'flattened' : 'combined'}.`);
        const next = renameNode(out.doc, out.id, id);
        return placeAt(next, id, (next.nodes[id] as LayerNode).parentId, op.index);
      }
      case 'componentFromNode': {
        const node = this.layer(doc, op.id);
        const made = str(op.made, 'the component\'s ID');
        const out = createComponent(doc, [node.id]);
        if (!out) throw new FigmaHostError('That layer cannot be made a component (it is inside a component or an instance).');
        if (out.id === node.id) return out.doc;
        freshId(out.doc, made);
        return renameNode(out.doc, out.id, made);
      }
      case 'combine': {
        const ids = this.sameParent(doc, op.ids);
        const id = freshId(doc, op.id);
        const out = createComponentSet(doc, ids);
        if (!out) throw new FigmaHostError('Only components that are not yet variants, in one parent, can be combined.');
        const next = renameNode(out.doc, out.id, id);
        return placeAt(next, id, (next.nodes[id] as LayerNode).parentId, op.index);
      }
      case 'instance': {
        const id = freshId(doc, op.id);
        const componentId = str(op.componentId, 'a component ID');
        if (!isComponent(doc.nodes[componentId])) throw new FigmaHostError('That is not a component.');
        const parentId = this.parent(doc, op.parentId);
        const at = { x: typeof op.x === 'number' ? op.x : 0, y: typeof op.y === 'number' ? op.y : 0 };
        const out = createInstance(doc, componentId, { parentId, at });
        if (!out) throw new FigmaHostError('An instance of a component cannot go inside that component.');
        return placeAt(renameNode(out.doc, out.id, id), id, parentId, op.index);
      }
      case 'detach': {
        const node = this.layer(doc, op.id);
        if (!isInstance(node)) throw new FigmaHostError('That layer is not an instance.');
        return detachInstances(doc, [node.id]);
      }
      case 'swap': {
        const node = this.layer(doc, op.id);
        const componentId = str(op.componentId, 'a component ID');
        if (!isInstance(node) || !isComponent(doc.nodes[componentId])) throw new FigmaHostError('swapComponent swaps an instance to a component.');
        return swapInstances(doc, [node.id], componentId);
      }
      case 'resetOverrides': {
        const node = this.layer(doc, op.id);
        if (!isInstance(node)) throw new FigmaHostError('That layer is not an instance.');
        return resetInstances(doc, [node.id]);
      }
      case 'instanceProp': {
        const node = this.layer(doc, op.id);
        if (!isInstance(node)) throw new FigmaHostError('That layer is not an instance.');
        if (typeof op.value !== 'boolean' && typeof op.value !== 'string') throw new FigmaHostError('A component property\'s value is a boolean or a string.');
        return setInstanceProp(doc, [node.id], str(op.propId, 'a property ID'), op.value);
      }
      case 'instanceVariant': {
        const node = this.layer(doc, op.id);
        if (!isInstance(node)) throw new FigmaHostError('That layer is not an instance.');
        const report = { dropped: 0 };
        const next = setInstanceVariant(doc, [node.id], str(op.name, 'a variant property'), String(op.value ?? ''), report);
        if (next === doc) throw new FigmaHostError(`There is no variant with ${String(op.name)}=${String(op.value)}.`);
        return next;
      }
      case 'variantValue': {
        const node = this.layer(doc, op.id);
        return setVariantValue(doc, node.id, str(op.name, 'a variant property'), String(op.value ?? ''));
      }
      case 'addProp': {
        const owner = this.owner(doc, op.owner);
        const type = op.type as ComponentPropType;
        if (!['BOOLEAN', 'TEXT', 'INSTANCE_SWAP', 'SLOT'].includes(type)) throw new FigmaHostError(`"${String(op.type)}" is not a component property type.`);
        const made = addComponentProp(doc, owner, type, typeof op.name === 'string' ? op.name.slice(0, 200) : undefined);
        if (!made) throw new FigmaHostError('That property cannot be added there.');
        const propId = str(op.propId, 'a property ID');
        let next = made.doc;
        const frame = next.nodes[owner] as FrameNode;
        if (frame.componentProps.some((prop) => prop.id === propId)) throw new FigmaHostError('There is already a property with that ID.');
        next = setNodes(next, { [owner]: { ...frame, componentProps: frame.componentProps.map((prop) => (prop.id === made.id ? { ...prop, id: propId } : prop)) } });
        if (typeof op.defaultValue === 'boolean' || typeof op.defaultValue === 'string') next = setPropDefault(next, owner, propId, op.defaultValue);
        if (Array.isArray(op.preferred) && op.preferred.length > 0) next = setPropPreferred(next, owner, propId, op.preferred.filter((entry): entry is string => typeof entry === 'string'));
        return next;
      }
      case 'editProp': {
        const owner = this.owner(doc, op.owner);
        const propId = str(op.propId, 'a property ID');
        let next = doc;
        if (typeof op.name === 'string' && op.name.trim()) next = renameComponentProp(next, owner, propId, op.name.trim().slice(0, 200));
        if (typeof op.defaultValue === 'boolean' || typeof op.defaultValue === 'string') next = setPropDefault(next, owner, propId, op.defaultValue);
        if (Array.isArray(op.preferred)) next = setPropPreferred(next, owner, propId, op.preferred.filter((entry): entry is string => typeof entry === 'string'));
        return next;
      }
      case 'deleteProp':
        return removeComponentProp(doc, this.owner(doc, op.owner), str(op.propId, 'a property ID'));
      case 'addVariantProp': {
        const owner = this.owner(doc, op.owner);
        const name = str(op.name, 'a property name');
        let next = addVariantProperty(doc, owner, name);
        for (const child of getChildIds(next, owner)) next = setVariantValue(next, child, name, String(op.defaultValue ?? ''));
        return next;
      }
      case 'renameVariantProp':
        return renameVariantProperty(doc, this.owner(doc, op.owner), str(op.from, 'a property name'), str(op.to, 'a property name'));
      case 'removeVariantProp':
        return removeVariantProperty(doc, this.owner(doc, op.owner), str(op.name, 'a property name'));
      case 'bindProp': {
        const node = this.layer(doc, op.id);
        const key = op.key === 'visible' ? 'BOOLEAN' : op.key === 'characters' ? 'TEXT' : op.key === 'componentId' ? 'INSTANCE_SWAP' : null;
        if (!key) throw new FigmaHostError('A layer can be bound to a property by "visible", "characters" or "mainComponent".');
        const propId = op.propId === null ? null : str(op.propId, 'a property ID');
        const current = node.propRefs[op.key as 'visible' | 'characters' | 'componentId'] ?? null;
        if (propId === current) return doc;
        if (propId === null) {
          if (current === null) return doc;
          return setNodes(doc, { [node.id]: { ...node, propRefs: Object.fromEntries(Object.entries(node.propRefs).filter(([k]) => k !== op.key)) } as LayerNode });
        }
        const next = bindProp(doc, node.id, key, propId);
        if (next === doc) throw new FigmaHostError('That layer cannot be bound to that property.');
        return next;
      }
      case 'pluginData':
        return this.pluginData(doc, op);
      case 'createPage': {
        const id = freshId(doc, op.id);
        const made = addPage(doc, typeof op.name === 'string' ? op.name.slice(0, 200) : undefined);
        const next = renameNode(made.doc, made.id, id);
        return movePage(next, id, typeof op.index === 'number' ? op.index : getChildIds(next, null).length);
      }
      case 'pageSet': {
        const id = str(op.id, 'a page ID');
        const pageNode = doc.nodes[id];
        if (pageNode?.type !== 'PAGE' || pageNode.library) throw new FigmaHostError('That is not a page of this file.');
        return setNodes(doc, { [id]: withProps(pageNode, op.props, PAGE_SETTABLE) as PageNode });
      }
      case 'movePage': {
        const id = str(op.id, 'a page ID');
        if (doc.nodes[id]?.type !== 'PAGE') throw new FigmaHostError('That is not a page of this file.');
        return movePage(doc, id, typeof op.index === 'number' ? op.index : 0);
      }
      case 'removePage': {
        const id = str(op.id, 'a page ID');
        if (doc.nodes[id]?.type !== 'PAGE') throw new FigmaHostError('That is not a page of this file.');
        if (id === this.store.getState().pageId) throw new FigmaHostError('The page shown cannot be removed.');
        const next = deletePage(doc, id);
        if (next === doc) throw new FigmaHostError('The last page of a file cannot be removed.');
        return next;
      }
      case 'svg': {
        const id = freshId(doc, op.id);
        if (typeof op.svg !== 'string' || op.svg.length > 5_000_000) throw new FigmaHostError('createNodeFromSvg needs the SVG as text (at most 5 MB).');
        const parentId = this.parent(doc, op.parentId);
        let drawing: ReturnType<typeof readSvg>;
        try {
          drawing = readSvg(op.svg);
        } catch (error) {
          throw new FigmaHostError(error instanceof Error ? error.message : 'That is not an SVG drawing that can be read.');
        }
        const placed = placeSvg(doc, parentId, drawing, 'SVG', { x: 0, y: 0 });
        return placeAt(renameNode(placed.doc, placed.id, id), id, parentId, op.index);
      }
      case 'vectorPaths': {
        const node = this.layer(doc, op.id);
        if (node.type !== 'VECTOR') throw new FigmaHostError('vectorPaths can be set on a vector.');
        const paths = Array.isArray(op.paths) ? op.paths : [];
        const data = paths.map((path) => (isObject(path) && typeof path.data === 'string' ? path.data : '')).join(' ');
        let network;
        try {
          network = networkFromSubpaths(parsePathData(data));
        } catch {
          throw new FigmaHostError('That path data cannot be read.');
        }
        const winding = paths.some((path) => isObject(path) && path.windingRule === 'EVENODD') ? 'EVENODD' : 'NONZERO';
        return setNodes(doc, { [node.id]: withProps(node, { network, windingRule: winding }, SETTABLE) });
      }
      case 'createStyle': {
        const id = str(op.id, 'a style ID');
        if (!ID.test(id) || doc.styles[id]) throw new FigmaHostError('A new style needs a new ID.');
        const type = op.type as Style['type'];
        if (!['PAINT', 'TEXT', 'EFFECT', 'GRID'].includes(type)) throw new FigmaHostError('A style is PAINT, TEXT, EFFECT or GRID.');
        const style: Style = {
          id,
          name: typeof op.name === 'string' && op.name.trim() ? op.name.trim().slice(0, 200) : type,
          description: '',
          type,
          paints: [],
          effects: [],
          grids: [],
          text: { fontFamily: 'Inter', fontSize: 12, fontWeight: 400, italic: false, lineHeight: null, letterSpacing: 0, textDecoration: 'NONE', textCase: 'ORIGINAL', paragraphSpacing: 0 },
          remote: null,
        };
        return setTable(doc, 'styles', { [id]: style });
      }
      case 'styleSet': {
        const style = this.style(doc, op.id);
        const props = isObject(op.props) ? op.props : {};
        const next: Style = { ...style };
        if (typeof props.name === 'string' && props.name.trim()) next.name = props.name.trim().slice(0, 200);
        if (typeof props.description === 'string') next.description = props.description.slice(0, 2000);
        const probe = (field: 'fills' | 'effects' | 'layoutGrids', value: unknown): unknown => {
          const repaired = repairNode('probe', { ...TEMPLATES.FRAME, [field]: value }) as FrameNode;
          return repaired[field];
        };
        if (props.paints !== undefined) next.paints = probe('fills', props.paints) as Style['paints'];
        if (props.effects !== undefined) next.effects = probe('effects', props.effects) as Style['effects'];
        if (props.grids !== undefined) next.grids = probe('layoutGrids', props.grids) as Style['grids'];
        if (isObject(props.text)) {
          const t = props.text;
          const text = { ...style.text };
          if (typeof t.fontFamily === 'string' && t.fontFamily) text.fontFamily = t.fontFamily.slice(0, 200);
          if (typeof t.fontSize === 'number' && t.fontSize >= 1) text.fontSize = Math.min(10000, t.fontSize);
          if (typeof t.fontWeight === 'number') text.fontWeight = Math.max(100, Math.min(900, Math.round(t.fontWeight / 100) * 100));
          if (typeof t.italic === 'boolean') text.italic = t.italic;
          if (t.lineHeight === null || typeof t.lineHeight === 'number') text.lineHeight = t.lineHeight as number | null;
          if (typeof t.letterSpacing === 'number') text.letterSpacing = t.letterSpacing;
          if (t.textDecoration === 'NONE' || t.textDecoration === 'UNDERLINE' || t.textDecoration === 'STRIKETHROUGH') text.textDecoration = t.textDecoration;
          if (t.textCase === 'ORIGINAL' || t.textCase === 'UPPER' || t.textCase === 'LOWER' || t.textCase === 'TITLE') text.textCase = t.textCase;
          if (typeof t.paragraphSpacing === 'number') text.paragraphSpacing = Math.max(0, t.paragraphSpacing);
          next.text = text;
        }
        let out = setTable(doc, 'styles', { [style.id]: next });
        // Layers that use the style follow it.
        const ref = ({ PAINT: null, MOTION: null, TEXT: 'text', EFFECT: 'effects', GRID: 'grids' } as const)[style.type];
        const users = (key: keyof StyleRefs) => Object.keys(out.nodes).filter((id) => (out.nodes[id] as LayerNode).styleRefs?.[key] === style.id);
        if (ref) out = applyStyle(out, users(ref), ref, style.id);
        else {
          out = applyStyle(out, users('fills'), 'fills', style.id);
          out = applyStyle(out, users('strokes'), 'strokes', style.id);
        }
        return out;
      }
      case 'styleRemove': {
        const style = this.style(doc, op.id);
        let out = doc;
        for (const key of ['fills', 'strokes', 'text', 'effects', 'grids'] as const) {
          const users = Object.keys(out.nodes).filter((id) => (out.nodes[id] as LayerNode).styleRefs?.[key] === style.id);
          if (users.length > 0) out = applyStyle(out, users, key, null);
        }
        return setTable(out, 'styles', { [style.id]: null });
      }
      case 'styleBind': {
        const style = this.style(doc, op.id);
        const variableId = op.variableId === null ? null : str(op.variableId, 'a variable ID');
        const next = bindStyleVariable(doc, style.id, str(op.path, 'a style field'), variableId);
        if (variableId !== null && next === doc) throw new FigmaHostError('That part of the style cannot be bound to that variable.');
        return next;
      }
      case 'applyStyle': {
        const node = this.layer(doc, op.id);
        const field = op.field as keyof StyleRefs;
        if (!['fills', 'strokes', 'text', 'effects', 'grids'].includes(field)) throw new FigmaHostError('A style is used for fills, strokes, text, effects or grids.');
        const styleId = op.styleId === null ? null : str(op.styleId, 'a style ID');
        const next = applyStyle(doc, [node.id], field, styleId);
        if (styleId !== null && next === doc && node.styleRefs[field] !== styleId) throw new FigmaHostError('That style cannot be used there.');
        return next;
      }
      case 'collection': {
        const id = str(op.id, 'a collection ID');
        const modeId = str(op.modeId, 'a mode ID');
        if (!ID.test(id) || doc.variableCollections[id]) throw new FigmaHostError('A new collection needs a new ID.');
        const made = createCollection(doc, typeof op.name === 'string' && op.name.trim() ? op.name.trim().slice(0, 200) : undefined);
        const collection = made.doc.variableCollections[made.id]!;
        return setTable(made.doc, 'variableCollections', { [made.id]: null, [id]: { ...collection, id, modes: collection.modes.map((mode, i) => (i === 0 ? { ...mode, id: modeId } : mode)) } });
      }
      case 'collectionSet': {
        const collection = this.collection(doc, op.id);
        const props = isObject(op.props) ? op.props : {};
        let next = doc;
        if (typeof props.name === 'string' && props.name.trim()) next = renameCollection(next, collection.id, props.name.trim().slice(0, 200));
        if (typeof props.hiddenFromPublishing === 'boolean') {
          const current = next.variableCollections[collection.id]!;
          next = setTable(next, 'variableCollections', { [collection.id]: { ...current, hiddenFromPublishing: props.hiddenFromPublishing || undefined } });
        }
        return next;
      }
      case 'collectionRemove':
        return deleteCollection(doc, this.collection(doc, op.id).id);
      case 'modeAdd': {
        const collection = this.collection(doc, op.id);
        const modeId = str(op.modeId, 'a mode ID');
        if (collection.modes.some((mode) => mode.id === modeId)) throw new FigmaHostError('The collection already has that mode.');
        const made = addMode(doc, collection.id, typeof op.name === 'string' ? op.name.slice(0, 200) : undefined);
        if (!made) throw new FigmaHostError('A mode cannot be added to that collection.');
        let next = made.doc;
        const current = next.variableCollections[collection.id]!;
        next = setTable(next, 'variableCollections', { [collection.id]: { ...current, modes: current.modes.map((mode) => (mode.id === made.id ? { ...mode, id: modeId } : mode)) } });
        const variables: Record<string, (typeof next.variables)[string]> = {};
        for (const id in next.variables) {
          const variable = next.variables[id]!;
          if (variable.collectionId !== collection.id || !(made.id in variable.valuesByMode)) continue;
          const values: Record<string, VariableValue> = { ...variable.valuesByMode };
          values[modeId] = values[made.id] as VariableValue;
          delete values[made.id];
          variables[id] = { ...variable, valuesByMode: values };
        }
        return setTable(next, 'variables', variables);
      }
      case 'modeRename':
        return renameMode(doc, this.collection(doc, op.id).id, str(op.modeId, 'a mode ID'), typeof op.name === 'string' ? op.name.slice(0, 200) : '');
      case 'modeRemove':
        return removeMode(doc, this.collection(doc, op.id).id, str(op.modeId, 'a mode ID'));
      case 'variable': {
        const id = str(op.id, 'a variable ID');
        if (!ID.test(id) || doc.variables[id]) throw new FigmaHostError('A new variable needs a new ID.');
        const collection = this.collection(doc, op.collectionId);
        const made = createVariable(doc, collection.id, op.type as VariableType, typeof op.name === 'string' ? op.name.slice(0, 200) : undefined);
        if (!made) throw new FigmaHostError('A variable cannot be added to that collection.');
        const variable = made.doc.variables[made.id]!;
        return setTable(made.doc, 'variables', { [made.id]: null, [id]: { ...variable, id } });
      }
      case 'variableSet': {
        const variable = this.variable(doc, op.id);
        const props = isObject(op.props) ? op.props : {};
        const change: Parameters<typeof updateVariable>[2] = {};
        if (typeof props.name === 'string') change.name = props.name.slice(0, 200);
        if (typeof props.description === 'string') change.description = props.description.slice(0, 2000);
        if (Array.isArray(props.scopes)) change.scopes = props.scopes.filter((scope): scope is string => typeof scope === 'string').slice(0, 40);
        if (typeof props.hiddenFromPublishing === 'boolean') change.hiddenFromPublishing = props.hiddenFromPublishing || undefined;
        let next = updateVariable(doc, variable.id, change);
        if (isObject(props.codeSyntax)) {
          const syntax: Record<string, string> = {};
          for (const key of ['WEB', 'ANDROID', 'iOS']) if (typeof props.codeSyntax[key] === 'string') syntax[key] = (props.codeSyntax[key] as string).slice(0, 500);
          next = setTable(next, 'variables', { [variable.id]: { ...next.variables[variable.id]!, codeSyntax: syntax } });
        }
        return next;
      }
      case 'variableValue': {
        const variable = this.variable(doc, op.id);
        const modeId = str(op.modeId, 'a mode ID');
        const value = jsonValue(op.value) as VariableValue | undefined;
        if (value === undefined) throw new FigmaHostError('A variable\'s value must be plain data.');
        const next = setVariableValue(doc, variable.id, modeId, value);
        if (next === doc && JSON.stringify(doc.variables[variable.id]?.valuesByMode[modeId]) !== JSON.stringify(value)) {
          throw new FigmaHostError(`That value does not fit the ${variable.type} variable "${variable.name}" in that mode.`);
        }
        return next;
      }
      case 'variableRemove':
        return deleteVariable(doc, this.variable(doc, op.id).id);
      case 'bind': {
        const node = this.layer(doc, op.id);
        const key = str(op.key, 'a property to bind');
        const variableId = op.variableId === null ? null : str(op.variableId, 'a variable ID');
        if (variableId === null && !(key in node.boundVariables)) return doc;
        const next = bindVariable(doc, [node.id], key, variableId);
        if (variableId !== null && next === doc && node.boundVariables[key] !== variableId) throw new FigmaHostError(`"${key}" of that layer cannot be bound to that variable.`);
        return next;
      }
      case 'mode': {
        const id = str(op.id, 'a layer or page ID');
        if (!doc.nodes[id]) throw new FigmaHostError(`There is no layer or page with the ID "${id}".`);
        const modeId = op.modeId === null ? null : str(op.modeId, 'a mode ID');
        const next = setVariableMode(doc, id, str(op.collectionId, 'a collection ID'), modeId);
        if (next === doc && modeId !== null && doc.nodes[id]?.variableModes[String(op.collectionId)] !== modeId) throw new FigmaHostError('There is no such collection or mode.');
        return next;
      }
    }
    throw new FigmaHostError(`Unknown operation "${op.op}".`);
  }

  private sameParent(doc: Document, value: unknown): NodeId[] {
    const ids = Array.isArray(value) ? value.map((id) => this.layer(doc, id).id) : [];
    if (ids.length === 0) throw new FigmaHostError('Expected at least one layer.');
    const parent = (doc.nodes[ids[0] as NodeId] as LayerNode).parentId;
    if (ids.some((id) => (doc.nodes[id] as LayerNode).parentId !== parent)) throw new FigmaHostError('The layers must be in one parent.');
    this.parent(doc, parent);
    return ids;
  }

  private owner(doc: Document, value: unknown): NodeId {
    const node = this.layer(doc, value);
    if (node.type !== 'FRAME' || (node.kind !== 'COMPONENT' && node.kind !== 'COMPONENT_SET')) throw new FigmaHostError('Component properties belong to a component or a component set.');
    return node.id;
  }

  private style(doc: Document, value: unknown): Style {
    const style = doc.styles[str(value, 'a style ID')];
    if (!style) throw new FigmaHostError(`There is no style with the ID "${String(value)}".`);
    if (style.remote) throw new FigmaHostError(`"${style.name}" comes from a library and can only be changed there.`);
    return style;
  }

  private collection(doc: Document, value: unknown) {
    const collection = doc.variableCollections[str(value, 'a collection ID')];
    if (!collection) throw new FigmaHostError(`There is no variable collection with the ID "${String(value)}".`);
    if (collection.remote) throw new FigmaHostError(`"${collection.name}" comes from a library and can only be changed there.`);
    return collection;
  }

  private variable(doc: Document, value: unknown) {
    const variable = doc.variables[str(value, 'a variable ID')];
    if (!variable) throw new FigmaHostError(`There is no variable with the ID "${String(value)}".`);
    if (variable.remote) throw new FigmaHostError(`"${variable.name}" comes from a library and can only be changed there.`);
    return variable;
  }

  /** Plugin data on a layer or a page: the plugin's own, a shared namespace, its relaunch buttons, or the document's (kept on its first page). */
  private pluginData(doc: Document, op: Op): Document {
    const id = str(op.id, 'a layer or page ID');
    const node = doc.nodes[id];
    if (!node || (node.type === 'PAGE' && node.library)) throw new FigmaHostError(`There is no layer or page with the ID "${id}".`);
    if (isLayer(node) && widgetFrameOf(doc, id)) throw new FigmaHostError('Layers drawn by a widget cannot be changed by other plugins.');
    const pluginId = this.ctx.env.manifest.id;
    const owner = str(op.owner, 'an owner');
    const allowed = [pluginId, `relaunch:${pluginId}`, `figma-root:${pluginId}`];
    const shared = /^(figma-root:)?shared:[A-Za-z0-9_.]{3,60}$/.test(owner);
    if (!allowed.includes(owner) && !shared) throw new FigmaHostError('A plugin keeps data under its own ID or a shared namespace only.');
    const key = op.key;
    const value = op.value;
    if (typeof key !== 'string' || !key || key.length > 120) throw new FigmaHostError('A plugin data key is text of 1 to 120 characters.');
    if (typeof value !== 'string') throw new FigmaHostError('Plugin data is text.');
    const entries = { ...(node.pluginData?.[owner] ?? {}) };
    if (value === '') delete entries[key];
    else entries[key] = value;
    const all: Record<string, Record<string, string>> = { ...(node.pluginData ?? {}), [owner]: entries };
    if (Object.keys(entries).length === 0) delete all[owner];
    let size = 0;
    for (const group in all) if (group !== 'evora:deletedMain') for (const k in all[group]) size += k.length + (all[group]![k] as string).length;
    if (size > PLUGIN_DATA_LIMIT) throw new FigmaHostError('A layer holds at most 100,000 characters of plugin data.');
    const next = { ...node } as DesignNode & { pluginData?: Record<string, Record<string, string>> };
    if (Object.keys(all).length > 0) next.pluginData = all;
    else delete next.pluginData;
    return setNodes(doc, { [id]: next as DesignNode });
  }

  /** A copy of a layer and what is in it, with the IDs the sandbox chose, above the original (or where asked). */
  private clone(doc: Document, op: Op): Document {
    const source = this.layer(doc, op.id, false);
    if (!isObject(op.map)) throw new FigmaHostError('A copy needs the IDs of its layers.');
    const map = op.map as Record<string, unknown>;
    const all = [source.id, ...getDescendantIds(doc, source.id)];
    const seen = new Set<string>();
    for (const id of all) {
      const to = map[id];
      if (typeof to !== 'string' || !ID.test(to) || doc.nodes[to] || seen.has(to)) throw new FigmaHostError('A copy needs a new ID for each of its layers.');
      seen.add(to);
    }
    const parentId = this.parent(doc, op.parentId);
    const changes: Record<NodeId, DesignNode> = {};
    for (const id of all) {
      const node = doc.nodes[id] as LayerNode;
      const copy = structuredClone(node) as LayerNode & { pluginData?: Record<string, Record<string, string>> };
      copy.id = map[id] as string;
      copy.parentId = id === source.id ? parentId : (map[node.parentId] as string);
      changes[copy.id] = copy;
    }
    // A copied layer of an instance stays one only when its instance was copied with it, and has the ID the copy's instance gives it.
    for (const id in changes) {
      const node = changes[id] as LayerNode;
      if (node.sourceId === null) continue;
      let owner: NodeId | null = null;
      for (let up = node.parentId as NodeId | null; up; up = (changes[up] as LayerNode | undefined)?.parentId ?? null) {
        if (isInstance(changes[up]) && mirrorId(up, node.sourceId) === id) {
          owner = up;
          break;
        }
        if (!changes[up]) break;
      }
      if (!owner) changes[id] = { ...node, sourceId: null } as LayerNode;
    }
    let next = setNodes(doc, changes);
    next = placeAt(next, map[source.id] as string, parentId, op.index);
    if (isObject(op.props) && Object.keys(op.props).length > 0) {
      const root = next.nodes[map[source.id] as string] as DesignNode;
      next = setNodes(next, { [root.id]: withProps(root, op.props, new Set(['x', 'y', 'rotation'])) });
    }
    if (getPageIdOf(next, map[source.id] as string) === null) throw new FigmaHostError('The copy has no page to go on.');
    return next;
  }
}

/** Operations that read an instance as it is: its layers must be in step first. */
const INSTANCE_OPS = new Set(['detach', 'swap', 'instanceProp', 'instanceVariant', 'resetOverrides', 'clone']);

/** Operations whose "id" is new (made by the operation), not one that must exist. */
const MAKES_ID = new Set(['create', 'group', 'boolean', 'flatten', 'combine', 'instance', 'createPage', 'svg', 'createStyle', 'collection', 'variable']);

/** Whether an operation names a layer the document does not have (yet). */
function refersToMissing(doc: Document, op: Op): boolean {
  const ids: unknown[] = [op.parentId, op.owner];
  if (!MAKES_ID.has(op.op)) ids.push(op.id);
  if (Array.isArray(op.ids)) ids.push(...op.ids);
  if (op.op === 'componentFromNode') ids.push(op.id);
  return ids.some((id) => typeof id === 'string' && id.length === 16 && !doc.nodes[id] && !doc.styles[id] && !doc.variables[id] && !doc.variableCollections[id]);
}

/** The kind of an image file, from its first bytes (as `sniffImageType` in api.ts). */
function imageType(bytes: Uint8Array): string | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  return null;
}

/** Image hashes chosen in the sandbox, replaced by the file's own once the image is kept. */
function swapHashes(op: Op, images: Record<string, string>): Op {
  if (Object.keys(images).length === 0) return op;
  const text = JSON.stringify(op);
  if (!text.includes('pending-')) return op;
  return JSON.parse(text.replace(/"(pending-[A-Za-z0-9]{32})"/g, (whole, hash: string) => (images[hash] ? JSON.stringify(images[hash]) : whole))) as Op;
}

const OP_NAMES: Record<string, string> = {
  create: 'Creating a layer',
  set: 'Changing a layer',
  move: 'appendChild / insertChild',
  remove: 'remove',
  clone: 'clone',
  group: 'figma.group',
  ungroup: 'figma.ungroup',
  boolean: 'A boolean operation',
  flatten: 'figma.flatten',
  componentFromNode: 'figma.createComponentFromNode',
  combine: 'figma.combineAsVariants',
  instance: 'createInstance',
  detach: 'detachInstance',
  swap: 'swapComponent',
  instanceProp: 'setProperties',
  instanceVariant: 'setProperties',
  pluginData: 'setPluginData',
  svg: 'figma.createNodeFromSvg',
  bind: 'setBoundVariable',
};

function describeOp(name: string): string {
  return OP_NAMES[name] ?? name;
}
