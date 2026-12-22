/*
 * Evora's `figma` global: Figma's Plugin API, for plugins written for Figma,
 * running in Evora's plugin sandbox. Plain JavaScript (ES2020), put into the
 * sandbox's document as it is, after the runtime (src/plugins/runtime.ts).
 * Its body is the body of a function of (window, evora, host, config).
 *
 * Figma's API is synchronous: `figma.createRectangle()` answers with a node
 * at once, and `node.x = 10` takes effect at once. A plugin in Evora reaches
 * the file only through messages, so this keeps a copy of the document in
 * the sandbox (sent by the app when the plugin starts), reads from it, makes
 * each change to it at once, and sends the changes to the app as a list of
 * operations at the end of the turn (a microtask). The app checks and
 * carries them out (src/plugins/figma/host.ts) as one undo step, and sends
 * back what changed ("figma.sync"), so what the app works out (Auto Layout,
 * group bounds, instances) reaches the copy after the plugin's next `await`.
 * IDs of new layers, variables and styles are chosen here, so they are the
 * same here and in the file.
 */
'use strict';

var MIXED = typeof Symbol === 'function' ? Symbol('figma.mixed') : { mixed: true };
var ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
var CONTAINERS = { PAGE: 1, FRAME: 1, GROUP: 1, BOOLEAN_OPERATION: 1 };
var TRANSPARENT = { GROUP: 1, BOOLEAN_OPERATION: 1 };
var GUIDE = ' (Evora runs plugins written for Figma through a compatibility layer: see "Plugins written for Figma" in plugins/PLUGINS.md.)';

var cryptoSource = window.crypto || (typeof crypto !== 'undefined' ? crypto : null);

function newId() {
  var out = '';
  var bytes = new Uint8Array(32);
  while (out.length < 16) {
    if (cryptoSource) cryptoSource.getRandomValues(bytes);
    else for (var j = 0; j < bytes.length; j++) bytes[j] = Math.floor(Math.random() * 256);
    for (var i = 0; i < bytes.length && out.length < 16; i++) if (bytes[i] < 248) out += ALPHABET[bytes[i] % 62];
  }
  return out;
}

/** The ID of the layer an instance holds for a layer of its component (the same as src/core/components/instances.ts). */
function mirrorId(instanceId, sourceId) {
  var text = instanceId + ':' + sourceId;
  var out = '';
  for (var round = 0; out.length < 16; round++) {
    var hash = (0x811c9dc5 ^ (round * 0x9e3779b1)) >>> 0;
    for (var i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    for (var k = 0; k < 5 && out.length < 16; k++) {
      out += ALPHABET[hash % 62];
      hash = Math.floor(hash / 62);
    }
  }
  return out;
}

function copy(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.keys(value).forEach(function (key) { freeze(value[key]); });
  }
  return value;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function finite(value, what) {
  if (typeof value !== 'number' || !isFinite(value)) throw new TypeError('Expected ' + what + ' to be a finite number, got ' + describeValue(value));
  return value;
}

function describeValue(value) {
  if (typeof value === 'string') return '"' + value + '"';
  if (typeof value === 'symbol') return 'figma.mixed';
  try { return JSON.stringify(value); } catch (e) { return String(value); }
}

function oneOf(value, list, what) {
  if (list.indexOf(value) < 0) throw new TypeError('Invalid value for ' + what + ': ' + describeValue(value) + '. Expected one of ' + list.map(function (v) { return '"' + v + '"'; }).join(', ') + '.');
  return value;
}

/** The error for a part of Figma's API that Evora does not have. */
function unsupported(name) {
  return new Error(name + ' is not supported in Evora.' + GUIDE);
}

function unsupportedFn(name) {
  return function () { throw unsupported(name); };
}

// ------------------------------------------------------------------ state

var S = {
  canRead: config.permissions.indexOf('read') >= 0,
  canWrite: config.permissions.indexOf('write') >= 0,
  readOnly: false,
  docId: '',
  docName: '',
  nodes: {},
  styles: {},
  variables: {},
  collections: {},
  assets: {},
  pageId: null,
  selection: [],
  viewport: { x: 0, y: 0, zoom: 1, width: 1200, height: 800 },
  templates: {},
  user: null,
  kids: null,
  queue: [],
  inFlight: 0,
  chain: Promise.resolve(),
  buffered: [],
  resync: false,
  closed: false,
  loadedFonts: {},
  autoRename: {},
  imageAlias: {},
  undoNext: false,
};

function needRead(what) {
  if (!S.canRead) throw new Error(config.pluginName + ' does not have the "read" permission, which ' + what + ' needs.');
}

function needWrite(what) {
  if (S.closed) throw new Error('The plugin has been closed: ' + what + ' cannot change the file any more.');
  if (!S.canWrite) throw new Error(config.pluginName + ' does not have the "write" permission, which ' + what + ' needs.');
  if (S.readOnly) throw new Error('This file can only be viewed here, so plugins cannot change it.');
}

function compareSiblings(a, b) {
  if (a.order < b.order) return -1;
  if (a.order > b.order) return 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Children by parent ID ('' for pages), bottom to top, made when first needed after a change from the app. */
function kidsIndex() {
  if (S.kids) return S.kids;
  var groups = new Map();
  for (var id in S.nodes) {
    var node = S.nodes[id];
    var key = node.parentId === null || node.parentId === undefined ? '' : node.parentId;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(node);
  }
  var index = new Map();
  groups.forEach(function (list, key) {
    list.sort(compareSiblings);
    index.set(key, list.map(function (node) { return node.id; }));
  });
  S.kids = index;
  return index;
}

function kidsOf(id) {
  var index = kidsIndex();
  var key = id === null ? '' : id;
  var list = index.get(key);
  if (!list) {
    list = [];
    index.set(key, list);
  }
  return list;
}

function pageIds() {
  return kidsOf(null).filter(function (id) { return S.nodes[id] && !S.nodes[id].library; });
}

function pageOf(id) {
  var current = S.nodes[id];
  var guard = 0;
  while (current && current.type !== 'PAGE' && guard++ < 1000) current = S.nodes[current.parentId];
  return current ? current.id : null;
}

function ancestors(id) {
  var out = [];
  var current = S.nodes[id];
  var guard = 0;
  while (current && current.parentId && guard++ < 1000) {
    out.push(current.parentId);
    current = S.nodes[current.parentId];
  }
  return out;
}

function descendants(id, into) {
  var list = into || [];
  kidsOf(id).forEach(function (child) {
    list.push(child);
    descendants(child, list);
  });
  return list;
}

function isInstanceNode(node) {
  return !!node && node.type === 'FRAME' && node.kind === 'INSTANCE';
}

/** Whether a layer is inside an instance (and is the instance's to show, not the plugin's to arrange). */
function inInstance(id) {
  return ancestors(id).some(function (a) { return isInstanceNode(S.nodes[a]); });
}

function inWidget(id) {
  return [id].concat(ancestors(id)).some(function (a) { return S.nodes[a] && S.nodes[a].widget; });
}

// ------------------------------------------------------------- operations

var scheduled = false;

function push(op) {
  S.queue.push(op);
  if (!scheduled) {
    scheduled = true;
    Promise.resolve().then(flush);
  }
}

/** Sends what was changed to the app. Answers when the app has carried it out. */
function flush() {
  scheduled = false;
  if (S.queue.length === 0) return S.chain;
  var ops = S.queue;
  S.queue = [];
  S.inFlight++;
  var undo = S.undoNext;
  S.undoNext = false;
  S.chain = S.chain
    .then(function () { return host.call('figma.apply', [ops, { commitUndo: undo }]); })
    .then(
      function (result) {
        if (result && result.images) for (var temp in result.images) S.imageAlias[temp] = result.images[temp];
        if (result && result.errors && result.errors.length) {
          result.errors.forEach(function (text) { report(new Error(text)); });
          S.resync = true;
        }
      },
      function (error) {
        report(error);
        S.resync = true;
      }
    )
    .then(function () {
      S.inFlight--;
      drain();
    });
  return S.chain;
}

function report(error) {
  if (typeof window.__evoraReport === 'function') window.__evoraReport(error);
}

/** Changes from the app wait while the plugin's own changes are on their way, and are taken in order once they are all in. */
function drain() {
  if (S.inFlight > 0 || S.queue.length > 0) return;
  if (S.resync) {
    S.resync = false;
    S.buffered = [];
    S.inFlight++;
    host.call('figma.init', []).then(function (snapshot) { load(snapshot); }, report).then(function () {
      S.inFlight--;
      drain();
    });
    return;
  }
  var list = S.buffered;
  S.buffered = [];
  list.forEach(applySync);
}

function load(snapshot) {
  S.readOnly = !!snapshot.readOnly;
  S.templates = snapshot.templates || {};
  S.user = snapshot.user || null;
  S.viewport = snapshot.viewport || S.viewport;
  S.assets = snapshot.assets || {};
  if (snapshot.doc) {
    S.docId = snapshot.doc.id;
    S.docName = snapshot.doc.name;
    S.nodes = snapshot.doc.nodes;
    S.styles = snapshot.doc.styles;
    S.variables = snapshot.doc.variables;
    S.collections = snapshot.doc.variableCollections;
  }
  S.pageId = snapshot.pageId;
  S.selection = snapshot.selection || [];
  S.kids = null;
}

// -------------------------------------------------------------- matrices
// [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f (src/core/math/matrix.ts).

var IDENTITY = [1, 0, 0, 1, 0, 0];

function mul(m, n) {
  return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
}

function inv(m) {
  var det = m[0] * m[3] - m[1] * m[2];
  if (!det) return IDENTITY.slice();
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}

function apply(m, x, y) {
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}

function boxMatrix(n) {
  var r = ((n.rotation || 0) * Math.PI) / 180;
  var cos = Math.cos(r);
  var sin = Math.sin(r);
  var hw = n.width / 2;
  var hh = n.height / 2;
  return [cos, sin, -sin, cos, n.x + hw - cos * hw + sin * hh, n.y + hh - sin * hw - cos * hh];
}

function world(id) {
  var node = S.nodes[id];
  if (!node || node.type === 'PAGE') return IDENTITY;
  return mul(world(node.parentId), boxMatrix(node));
}

/** The layer whose space Figma places a layer in: its parent, past groups and boolean operations (which have no space of their own in Figma). */
function containerOf(id) {
  var parent = S.nodes[S.nodes[id].parentId];
  while (parent && TRANSPARENT[parent.type]) parent = S.nodes[parent.parentId];
  return parent ? parent.id : null;
}

/** A layer's transform in Figma's terms: its box to its container's space. */
function relative(id) {
  return mul(inv(world(containerOf(id))), world(id));
}

function clean(value) {
  return Math.abs(value - Math.round(value)) < 1e-6 ? Math.round(value) : Math.round(value * 1e6) / 1e6;
}

/** Places a layer by a transform in its container's space (Figma's `relativeTransform`); its size stays. */
function placeBy(id, m) {
  var node = S.nodes[id];
  var local = mul(inv(world(node.parentId)), mul(world(containerOf(id)), m));
  var angle = (Math.atan2(local[1], local[0]) * 180) / Math.PI;
  var cos = Math.cos((angle * Math.PI) / 180);
  var sin = Math.sin((angle * Math.PI) / 180);
  var cx = local[4] + (cos * node.width) / 2 - (sin * node.height) / 2;
  var cy = local[5] + (sin * node.width) / 2 + (cos * node.height) / 2;
  return { x: clean(cx - node.width / 2), y: clean(cy - node.height / 2), rotation: clean(Math.abs(angle) < 1e-9 ? 0 : angle) };
}

function bounds(m, width, height) {
  var points = [apply(m, 0, 0), apply(m, width, 0), apply(m, width, height), apply(m, 0, height)];
  var xs = points.map(function (p) { return p.x; });
  var ys = points.map(function (p) { return p.y; });
  var x = Math.min.apply(null, xs);
  var y = Math.min.apply(null, ys);
  return { x: clean(x), y: clean(y), width: clean(Math.max.apply(null, xs) - x), height: clean(Math.max.apply(null, ys) - y) };
}

function toTransform(m) {
  return [[clean(m[0]), clean(m[2]), clean(m[4])], [clean(m[1]), clean(m[3]), clean(m[5])]];
}

function fromTransform(t, what) {
  if (!Array.isArray(t) || t.length !== 2 || !Array.isArray(t[0]) || !Array.isArray(t[1]) || t[0].length !== 3 || t[1].length !== 3) {
    throw new TypeError('Expected ' + what + ' to be a Transform: [[a, c, tx], [b, d, ty]].');
  }
  return [finite(t[0][0], what), finite(t[1][0], what), finite(t[0][1], what), finite(t[1][1], what), finite(t[0][2], what), finite(t[1][2], what)];
}

// ----------------------------------------------------------------- paints

var BLEND = ['PASS_THROUGH', 'NORMAL', 'DARKEN', 'MULTIPLY', 'LINEAR_BURN', 'COLOR_BURN', 'LIGHTEN', 'SCREEN', 'LINEAR_DODGE', 'COLOR_DODGE', 'OVERLAY', 'SOFT_LIGHT', 'HARD_LIGHT', 'DIFFERENCE', 'EXCLUSION', 'HUE', 'SATURATION', 'COLOR', 'LUMINOSITY'];

function evoraBlend(mode) {
  oneOf(mode, BLEND, 'blendMode');
  if (mode === 'PASS_THROUGH') return 'NORMAL';
  if (mode === 'LINEAR_BURN') return 'COLOR_BURN';
  if (mode === 'LINEAR_DODGE') return 'COLOR_DODGE';
  return mode;
}

function color(value, what, alpha) {
  if (!isObject(value)) throw new TypeError('Expected ' + what + ' to be a color {r, g, b' + (alpha ? ', a' : '') + '} with values from 0 to 1.');
  var out = { r: finite(value.r, what + '.r'), g: finite(value.g, what + '.g'), b: finite(value.b, what + '.b') };
  if (alpha) out.a = value.a === undefined ? 1 : finite(value.a, what + '.a');
  return out;
}

function alias(id) {
  return { type: 'VARIABLE_ALIAS', id: id };
}

/** The gradient's handles in Evora's terms (`from`, `to` in the layer's unit box) to Figma's `gradientTransform` and back. */
function gradientScale(type) {
  return type === 'GRADIENT_LINEAR' ? { u0: 0, k: 1 } : { u0: 0.5, k: 2 };
}

function gradientTransform(p) {
  var s = gradientScale(p.type);
  var dx = p.to.x - p.from.x;
  var dy = p.to.y - p.from.y;
  var g = [s.k * dx, s.k * dy, -s.k * dy, s.k * dx, p.from.x - s.u0 * s.k * dx + 0.5 * s.k * dy, p.from.y - s.u0 * s.k * dy - 0.5 * s.k * dx];
  return toTransform(inv(g));
}

function gradientHandles(type, transform) {
  var g = inv(fromTransform(transform, 'gradientTransform'));
  var s = gradientScale(type);
  var from = apply(g, s.u0, 0.5);
  var to = apply(g, 1, 0.5);
  return { from: { x: clean(from.x), y: clean(from.y) }, to: { x: clean(to.x), y: clean(to.y) } };
}

function toFigmaPaint(p, bound) {
  var out;
  var base = { visible: p.visible !== false, opacity: p.opacity === undefined ? 1 : p.opacity, blendMode: 'NORMAL' };
  if (p.type === 'SOLID') {
    out = { type: 'SOLID', visible: base.visible, opacity: base.opacity, blendMode: 'NORMAL', color: { r: p.color.r, g: p.color.g, b: p.color.b } };
    if (bound) out.boundVariables = { color: alias(bound) };
  } else if (p.type.indexOf('GRADIENT_') === 0) {
    out = {
      type: p.type, visible: base.visible, opacity: base.opacity, blendMode: 'NORMAL',
      gradientStops: p.stops.map(function (stop) { return { position: stop.position, color: { r: stop.color.r, g: stop.color.g, b: stop.color.b, a: stop.opacity === undefined ? 1 : stop.opacity } }; }),
      gradientTransform: gradientTransform(p),
    };
  } else if (p.type === 'IMAGE') {
    out = {
      type: p.video ? 'VIDEO' : 'IMAGE', visible: base.visible, opacity: base.opacity, blendMode: 'NORMAL',
      scaleMode: p.scaleMode, imageHash: p.imageHash, scalingFactor: p.tileScale, rotation: p.rotation || 0,
      filters: { exposure: p.exposure || 0, contrast: p.contrast || 0, saturation: p.saturation || 0, temperature: p.temperature || 0, tint: p.tint || 0, highlights: p.highlights || 0, shadows: p.shadows || 0 },
    };
    if (p.scaleMode === 'CROP' && p.crop) out.imageTransform = [[p.crop.width, 0, p.crop.x], [0, p.crop.height, p.crop.y]];
    if (p.video) out.videoHash = p.video.hash || null;
  } else {
    out = copy(p);
  }
  return out;
}

function fromFigmaPaint(p, i) {
  var what = 'paints[' + i + ']';
  if (!isObject(p)) throw new TypeError('Expected ' + what + ' to be a Paint.');
  var visible = p.visible === undefined ? true : !!p.visible;
  var opacity = p.opacity === undefined ? 1 : finite(p.opacity, what + '.opacity');
  if (p.type === 'SOLID') return { paint: { type: 'SOLID', color: color(p.color, what + '.color'), opacity: opacity, visible: visible }, bound: p.boundVariables && p.boundVariables.color ? p.boundVariables.color.id : null };
  if (p.type === 'GRADIENT_LINEAR' || p.type === 'GRADIENT_RADIAL' || p.type === 'GRADIENT_ANGULAR' || p.type === 'GRADIENT_DIAMOND') {
    if (!Array.isArray(p.gradientStops) || p.gradientStops.length < 1) throw new TypeError('Expected ' + what + '.gradientStops to be a list of color stops.');
    var handles = gradientHandles(p.type, p.gradientTransform || [[1, 0, 0], [0, 1, 0]]);
    return {
      paint: {
        type: p.type, from: handles.from, to: handles.to, opacity: opacity, visible: visible,
        stops: p.gradientStops.map(function (stop, j) {
          var c = color(stop.color, what + '.gradientStops[' + j + '].color', true);
          return { position: finite(stop.position, what + '.gradientStops[' + j + '].position'), color: { r: c.r, g: c.g, b: c.b }, opacity: c.a };
        }),
      },
      bound: null,
    };
  }
  if (p.type === 'IMAGE') {
    if (typeof p.imageHash !== 'string' && p.imageHash !== null) throw new TypeError('Expected ' + what + '.imageHash to be the hash of an image (figma.createImage).');
    var hash = p.imageHash ? S.imageAlias[p.imageHash] || p.imageHash : '';
    var f = p.filters || {};
    var paint = {
      type: 'IMAGE', imageHash: hash, scaleMode: oneOf(p.scaleMode || 'FILL', ['FILL', 'FIT', 'CROP', 'TILE'], what + '.scaleMode'),
      crop: { x: 0, y: 0, width: 1, height: 1 }, tileScale: p.scalingFactor === undefined ? 1 : finite(p.scalingFactor, what + '.scalingFactor'),
      exposure: f.exposure || 0, contrast: f.contrast || 0, saturation: f.saturation || 0, flipX: false, flipY: false, opacity: opacity, visible: visible,
    };
    ['temperature', 'tint', 'highlights', 'shadows'].forEach(function (key) { if (f[key]) paint[key] = f[key]; });
    if (p.rotation) paint.rotation = p.rotation;
    if (p.scaleMode === 'CROP' && p.imageTransform) {
      var t = fromTransform(p.imageTransform, what + '.imageTransform');
      paint.crop = { x: t[4], y: t[5], width: t[0], height: t[3] };
    }
    return { paint: paint, bound: null };
  }
  if (p.type === 'VIDEO') throw unsupported('A VIDEO paint set by a plugin');
  if (p.type === 'PATTERN' || p.type === 'SHADER') return { paint: copy(p), bound: null };
  throw new TypeError('Invalid paint type ' + describeValue(p.type) + ' in ' + what + '.');
}

function readPaints(node, key) {
  var list = node[key] || [];
  var bound = node.boundVariables || {};
  return freeze(list.map(function (p, i) { return toFigmaPaint(p, bound[key + '.' + i]); }));
}

/** Paints given by a plugin, in Evora's terms, with the variables their colours are bound to. */
function writePaints(value, what) {
  if (!Array.isArray(value)) throw new TypeError('Expected ' + what + ' to be a list of paints.');
  var bound = {};
  var paints = value.map(function (p, i) {
    var out = fromFigmaPaint(p, i);
    if (out.bound) bound[i] = out.bound;
    return out.paint;
  });
  return { paints: paints, bound: bound };
}

// ---------------------------------------------------------------- effects

function toFigmaEffect(e, node, i) {
  var bound = (node && node.boundVariables) || {};
  if (e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW') {
    var out = { type: e.type, color: { r: e.color.r, g: e.color.g, b: e.color.b, a: e.opacity }, offset: { x: e.offsetX, y: e.offsetY }, radius: e.blur, spread: e.spread, visible: e.visible !== false, blendMode: 'NORMAL' };
    if (e.type === 'DROP_SHADOW') out.showShadowBehindNode = false;
    if (bound['effects.' + i + '.color']) out.boundVariables = { color: alias(bound['effects.' + i + '.color']) };
    return out;
  }
  if (e.type === 'LAYER_BLUR' || e.type === 'BACKGROUND_BLUR') {
    var blur = { type: e.type, radius: e.radius, visible: e.visible !== false, blurType: e.blurType || 'NORMAL' };
    if (e.blurType === 'PROGRESSIVE') {
      blur.startRadius = e.startRadius;
      blur.startOffset = copy(e.startOffset);
      blur.endOffset = copy(e.endOffset);
    }
    return blur;
  }
  return copy(e);
}

function fromFigmaEffect(e, i) {
  var what = 'effects[' + i + ']';
  if (!isObject(e)) throw new TypeError('Expected ' + what + ' to be an Effect.');
  var visible = e.visible === undefined ? true : !!e.visible;
  if (e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW') {
    var c = color(e.color, what + '.color', true);
    var offset = e.offset || { x: 0, y: 0 };
    return { type: e.type, color: { r: c.r, g: c.g, b: c.b }, opacity: c.a, offsetX: finite(offset.x, what + '.offset.x'), offsetY: finite(offset.y, what + '.offset.y'), blur: finite(e.radius, what + '.radius'), spread: e.spread === undefined ? 0 : finite(e.spread, what + '.spread'), visible: visible };
  }
  if (e.type === 'LAYER_BLUR' || e.type === 'BACKGROUND_BLUR') {
    var progressive = e.blurType === 'PROGRESSIVE';
    return {
      type: e.type, radius: finite(e.radius, what + '.radius'), blurType: progressive ? 'PROGRESSIVE' : 'NORMAL',
      startRadius: progressive && typeof e.startRadius === 'number' ? e.startRadius : 0,
      startOffset: progressive && e.startOffset ? copy(e.startOffset) : { x: 0.5, y: 0 },
      endOffset: progressive && e.endOffset ? copy(e.endOffset) : { x: 0.5, y: 1 },
      visible: visible,
    };
  }
  if (e.type === 'NOISE' || e.type === 'TEXTURE' || e.type === 'GLASS') return copy(e);
  throw new TypeError('Invalid effect type ' + describeValue(e.type) + ' in ' + what + '.');
}

// ------------------------------------------------------------ layout grids

function toFigmaGrid(g) {
  var c = { r: g.color.r, g: g.color.g, b: g.color.b, a: g.opacity };
  if (g.pattern === 'GRID') return { pattern: 'GRID', sectionSize: g.size, visible: g.visible !== false, color: c };
  var out = { pattern: g.pattern, alignment: g.alignment, gutterSize: g.gutter, count: g.count, visible: g.visible !== false, color: c, offset: g.offset };
  if (g.alignment !== 'STRETCH') out.sectionSize = g.sectionSize;
  return out;
}

function fromFigmaGrid(g, i) {
  var what = 'layoutGrids[' + i + ']';
  if (!isObject(g)) throw new TypeError('Expected ' + what + ' to be a LayoutGrid.');
  var pattern = oneOf(g.pattern, ['GRID', 'COLUMNS', 'ROWS'], what + '.pattern');
  var c = g.color ? color(g.color, what + '.color', true) : { r: 1, g: 0, b: 0, a: 0.1 };
  return {
    pattern: pattern, size: pattern === 'GRID' ? finite(g.sectionSize === undefined ? 10 : g.sectionSize, what + '.sectionSize') : 10,
    count: typeof g.count === 'number' ? g.count : 5, gutter: typeof g.gutterSize === 'number' ? g.gutterSize : 20, offset: typeof g.offset === 'number' ? g.offset : 0,
    alignment: g.alignment ? oneOf(g.alignment, ['MIN', 'CENTER', 'MAX', 'STRETCH'], what + '.alignment') : 'STRETCH',
    sectionSize: typeof g.sectionSize === 'number' ? g.sectionSize : 60, color: { r: c.r, g: c.g, b: c.b }, opacity: c.a, visible: g.visible === undefined ? true : !!g.visible,
  };
}

// ------------------------------------------------------------------ fonts

var WEIGHTS = [[100, 'Thin'], [200, 'Extra Light'], [300, 'Light'], [400, 'Regular'], [500, 'Medium'], [600, 'Semi Bold'], [700, 'Bold'], [800, 'Extra Bold'], [900, 'Black']];

function styleName(weight, italic) {
  var best = WEIGHTS[3];
  WEIGHTS.forEach(function (entry) { if (Math.abs(entry[0] - weight) < Math.abs(best[0] - weight)) best = entry; });
  if (!italic) return best[1];
  return best[0] === 400 ? 'Italic' : best[1] + ' Italic';
}

function parseStyle(style) {
  var s = String(style).toLowerCase().replace(/[\s_-]+/g, '');
  var italic = /italic|oblique/.test(s);
  s = s.replace(/italic|oblique/g, '');
  var table = { thin: 100, hairline: 100, extralight: 200, ultralight: 200, light: 300, '': 400, regular: 400, normal: 400, book: 400, roman: 400, medium: 500, semibold: 600, demibold: 600, bold: 700, extrabold: 800, ultrabold: 800, black: 900, heavy: 900 };
  return { weight: Object.prototype.hasOwnProperty.call(table, s) ? table[s] : 400, italic: italic };
}

function fontName(family, weight, italic) {
  return { family: family, style: styleName(weight, italic) };
}

function fontKey(name) {
  var parsed = parseStyle(name.style);
  return name.family + '|' + parsed.weight + '|' + (parsed.italic ? 'i' : 'n');
}

function checkFontName(value, what) {
  if (!isObject(value) || typeof value.family !== 'string' || typeof value.style !== 'string') throw new TypeError('Expected ' + what + ' to be a FontName {family, style}.');
  return value;
}

/** Figma refuses to change text whose fonts the plugin has not loaded: so does this, with Figma's words. */
function needFonts(node, start, end, extra) {
  var names = [];
  var seen = {};
  textStyles(node).slice(start === undefined ? 0 : start, end === undefined ? undefined : end).forEach(function (style) {
    var name = fontName(style.fontFamily !== undefined ? style.fontFamily : node.fontFamily, style.fontWeight !== undefined ? style.fontWeight : node.fontWeight, style.italic !== undefined ? style.italic : node.italic);
    var key = fontKey(name);
    if (!seen[key]) {
      seen[key] = true;
      names.push(name);
    }
  });
  if (names.length === 0) names.push(fontName(node.fontFamily, node.fontWeight, node.italic));
  if (extra) names.push(extra);
  names.forEach(function (name) {
    if (!S.loadedFonts[fontKey(name)]) {
      throw new Error('Cannot write to node with unloaded font "' + name.family + ' ' + name.style + '". Please call figma.loadFontAsync({ family: "' + name.family + '", style: "' + name.style + '" }) and await the returned promise first.');
    }
  });
}

function needFont(name) {
  if (!S.loadedFonts[fontKey(name)]) {
    throw new Error('Cannot use unloaded font "' + name.family + ' ' + name.style + '". Please call figma.loadFontAsync({ family: "' + name.family + '", style: "' + name.style + '" }) and await the returned promise first.');
  }
}

// ------------------------------------------------------------ text ranges

var RANGE_KEYS = ['fontFamily', 'fontSize', 'fontWeight', 'italic', 'letterSpacing', 'letterSpacingPercent', 'lineHeight', 'lineHeightPercent', 'textDecoration', 'textDecorationStyle', 'textDecorationThickness', 'textDecorationOffset', 'textDecorationColor', 'textDecorationSkipInk', 'fontFeatures', 'fontVariations', 'color', 'hyperlink', 'listType', 'indentLevel'];

/** The style of each character of a text layer: what its ranges set, one object per character (shared along a run). */
function textStyles(node) {
  var length = (node.characters || '').length;
  var out = new Array(length);
  var empty = {};
  for (var i = 0; i < length; i++) out[i] = empty;
  (node.styleRanges || []).forEach(function (range) {
    var style = {};
    RANGE_KEYS.forEach(function (key) { if (range[key] !== undefined) style[key] = range[key]; });
    var cache = new Map();
    for (var j = Math.max(0, range.start); j < Math.min(length, range.end); j++) {
      var before = out[j];
      var merged = cache.get(before);
      if (!merged) {
        merged = Object.assign({}, before, style);
        cache.set(before, merged);
      }
      out[j] = merged;
    }
  });
  return out;
}

function packRanges(styles) {
  var out = [];
  var current = null;
  var currentText = '';
  for (var i = 0; i <= styles.length; i++) {
    var style = styles[i];
    var text = style && Object.keys(style).length ? JSON.stringify(style, Object.keys(style).sort()) : '';
    if (current && (i === styles.length || text !== currentText)) {
      current.end = i;
      out.push(current);
      current = null;
    }
    if (i < styles.length && text && !current) {
      current = Object.assign({ start: i, end: i + 1 }, copy(style));
      currentText = text;
    }
  }
  return out;
}

function checkRange(node, start, end) {
  var length = (node.characters || '').length;
  if (typeof start !== 'number' || typeof end !== 'number' || start < 0 || end > length || start >= end || Math.floor(start) !== start || Math.floor(end) !== end) {
    throw new RangeError('Invalid range: start ' + start + ', end ' + end + ' for a text of ' + length + ' characters.');
  }
}

/** A text layer's own value of a range key. */
function layerValue(node, key) {
  if (key === 'color') {
    var solid = (node.fills || [])[0];
    return solid && solid.type === 'SOLID' ? solid.color : undefined;
  }
  return node[key];
}

function rangeValue(node, start, end, read) {
  var styles = textStyles(node).slice(start, end);
  var first;
  var firstText;
  for (var i = 0; i < styles.length; i++) {
    var value = read(styles[i]);
    var text = JSON.stringify(value);
    if (i === 0) {
      first = value;
      firstText = text;
    } else if (text !== firstText) return MIXED;
  }
  return first;
}

function styleGetter(node, key) {
  return function (style) { return style[key] !== undefined ? style[key] : layerValue(node, key); };
}

function setRangeStyle(id, start, end, patch) {
  var node = S.nodes[id];
  var styles = textStyles(node);
  var cache = new Map();
  for (var i = start; i < end; i++) {
    var before = styles[i];
    var next = cache.get(before);
    if (!next) {
      next = Object.assign({}, before);
      for (var key in patch) {
        if (patch[key] === undefined) delete next[key];
        else next[key] = patch[key];
      }
      cache.set(before, next);
    }
    styles[i] = next;
  }
  setProps(id, { styleRanges: packRanges(styles) });
}

// ------------------------------------------------------------ local edits

/** Changes a layer's properties (Evora's names) here and, at the end of the turn, in the file. */
function setProps(id, props) {
  var node = S.nodes[id];
  for (var key in props) node[key] = props[key];
  push({ op: 'set', id: id, props: copy(props) });
}

function detachLocal(id) {
  var node = S.nodes[id];
  var list = kidsOf(node.parentId);
  var at = list.indexOf(id);
  if (at >= 0) list.splice(at, 1);
}

function attachLocal(id, parentId, index) {
  var list = kidsOf(parentId);
  // The index may have been made after the node was added to the copy: it is put in once.
  var already = list.indexOf(id);
  if (already >= 0) list.splice(already, 1);
  var at = index === undefined || index === null || index > list.length ? list.length : Math.max(0, index);
  list.splice(at, 0, id);
  S.nodes[id].parentId = parentId;
}

function removeLocal(id) {
  descendants(id).concat([id]).forEach(function (gone) {
    if (S.nodes[gone]) {
      detachLocal(gone);
      delete S.nodes[gone];
    }
    kidsIndex().delete(gone);
  });
  S.selection = S.selection.filter(function (sel) { return S.nodes[sel]; });
}

function template(type) {
  var base = S.templates[type];
  if (!base) throw unsupported('Creating a ' + type + ' layer');
  return copy(base);
}

var FIGMA_DEFAULTS = {
  RECTANGLE: { name: 'Rectangle', fills: [{ type: 'SOLID', color: { r: 0.85, g: 0.85, b: 0.85 }, opacity: 1, visible: true }] },
  ELLIPSE: { name: 'Ellipse', fills: [{ type: 'SOLID', color: { r: 0.85, g: 0.85, b: 0.85 }, opacity: 1, visible: true }] },
  POLYGON: { name: 'Polygon', pointCount: 3, fills: [{ type: 'SOLID', color: { r: 0.85, g: 0.85, b: 0.85 }, opacity: 1, visible: true }] },
  STAR: { name: 'Star', pointCount: 5, innerRadius: 0.382, fills: [{ type: 'SOLID', color: { r: 0.85, g: 0.85, b: 0.85 }, opacity: 1, visible: true }] },
  FRAME: { name: 'Frame', fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 }, opacity: 1, visible: true }], clipsContent: true },
  LINE: { name: 'Line', height: 0, fills: [], strokes: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 1, visible: true }], strokeWeight: 1 },
  VECTOR: { name: 'Vector', fills: [], strokes: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 1, visible: true }] },
  TEXT: { name: 'Text', characters: '', fontFamily: 'Inter', fontSize: 12, fontWeight: 400, italic: false, fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 1, visible: true }], textAutoResize: 'WIDTH_AND_HEIGHT', width: 0, height: 15 },
  GROUP: { name: 'Group', fills: [] },
  BOOLEAN_OPERATION: { name: 'Boolean', fills: [{ type: 'SOLID', color: { r: 0.85, g: 0.85, b: 0.85 }, opacity: 1, visible: true }] },
};

/** Makes a layer here (its ID chosen here) and asks the file for it. */
function createLocal(type, parentId, index, props, kind) {
  needWrite('figma.create' + type.charAt(0) + type.slice(1).toLowerCase());
  kidsIndex();
  var id = newId();
  var node = template(type);
  Object.assign(node, copy(FIGMA_DEFAULTS[type] || {}), props || {});
  node.id = id;
  node.parentId = parentId;
  node.order = '';
  if (kind) node.kind = kind;
  S.nodes[id] = node;
  attachLocal(id, parentId, index);
  var given = copy(Object.assign({}, FIGMA_DEFAULTS[type] || {}, props || {}));
  push({ op: 'create', id: id, type: type, parentId: parentId, index: kidsOf(parentId).indexOf(id), props: given, kind: kind || null });
  return id;
}

function currentPageId() {
  needRead('figma.currentPage');
  return S.pageId;
}

function checkParent(parentId, childId) {
  var parent = S.nodes[parentId];
  if (!parent || !CONTAINERS[parent.type]) throw new Error('Cannot add children to a ' + (parent ? figmaType(parent) : 'removed node') + ' node.');
  if (childId && (parentId === childId || ancestors(parentId).indexOf(childId) >= 0)) throw new Error('Cannot move a node inside itself.');
  if (isInstanceNode(parent) || inInstance(parentId)) throw new Error('Cannot move node. New parent is an instance or is inside of an instance');
  if (inWidget(parentId)) throw new Error('Layers cannot be put inside a widget: its plugin draws what is in it.');
}

/** Moves a layer to another parent or place, keeping its transform in Figma's terms (as Figma's appendChild does). */
function moveLocal(id, parentId, index) {
  var node = S.nodes[id];
  if (!node) throw new Error('The node with id "' + id + '" does not exist');
  if (node.type === 'PAGE') throw new Error('A page can only be a child of the document.');
  checkParent(parentId, id);
  if (inInstance(id) && node.sourceId) throw new Error('Cannot move node. The node is inside of an instance');
  needWrite('appendChild');
  var keep = relative(id);
  var sameContainer = node.parentId === parentId;
  var list = kidsOf(parentId);
  var at = index === undefined || index === null ? list.length : index;
  if (sameContainer) {
    var was = list.indexOf(id);
    if (was >= 0 && was < at) at--;
  }
  detachLocal(id);
  attachLocal(id, parentId, Math.min(at, kidsOf(parentId).length));
  var props = {};
  if (!sameContainer) {
    var place = placeBy(id, keep);
    node.x = place.x;
    node.y = place.y;
    node.rotation = place.rotation;
    props = place;
  }
  push({ op: 'move', id: id, parentId: parentId, index: kidsOf(parentId).indexOf(id), props: props });
}

// ------------------------------------------------------------- the nodes

var wrappers = new Map();
var removedWrappers = new Map();

function figmaType(node) {
  if (node.type === 'FRAME') {
    if (node.kind === 'COMPONENT' || node.kind === 'COMPONENT_SET' || node.kind === 'INSTANCE' || node.kind === 'SECTION') return node.kind;
    return 'FRAME';
  }
  return node.type;
}

function wrap(id) {
  if (id === null || id === undefined) return null;
  var node = S.nodes[id];
  if (!node) return null;
  var proto = PROTOS[figmaType(node)] || PROTOS.FRAME;
  var existing = wrappers.get(id);
  if (existing && Object.getPrototypeOf(existing) === proto) return existing;
  var made = Object.create(proto);
  Object.defineProperty(made, '__id', { value: id });
  wrappers.set(id, made);
  return made;
}

function nodeOf(self) {
  var id = self.__id;
  var node = S.nodes[id];
  if (!node) throw new Error('The node with id "' + id + '" does not exist');
  return node;
}

function idOf(value, what) {
  if (value && typeof value === 'object' && typeof value.__id === 'string') return value.__id;
  throw new TypeError('Expected ' + (what || 'a node') + ', got ' + describeValue(value));
}

function sceneId(value, what) {
  var id = idOf(value, what);
  if (!S.nodes[id]) throw new Error('The node with id "' + id + '" does not exist');
  if (id === ROOT_ID || S.nodes[id].type === 'PAGE') throw new TypeError('Expected ' + (what || 'a layer') + ', got a ' + (id === ROOT_ID ? 'document' : 'page'));
  return id;
}

/** Puts accessors and methods on a prototype: a value is a method, {get, set} an accessor; an accessor without set is read-only. */
function define(proto, members) {
  Object.keys(members).forEach(function (key) {
    var member = members[key];
    if (typeof member === 'function') Object.defineProperty(proto, key, { value: member, writable: true, configurable: true });
    else {
      Object.defineProperty(proto, key, {
        get: member.get,
        set: member.set || function () { throw new TypeError('Cannot assign to read only property \'' + key + '\' of object \'' + this + '\''); },
        configurable: true,
        enumerable: true,
      });
    }
  });
}

/** A property of the layer itself, read and written under the same name in Figma and Evora. */
function plain(key, check) {
  return {
    get: function () { return copy(nodeOf(this)[key]); },
    set: function (value) {
      nodeOf(this);
      needWrite(key);
      var props = {};
      props[key] = check ? check(value, key) : value;
      setProps(this.__id, props);
    },
  };
}

function bool(value, key) {
  if (typeof value !== 'boolean') throw new TypeError('Expected ' + key + ' to be a boolean, got ' + describeValue(value));
  return value;
}

function number(value, key) {
  return finite(value, key);
}

function nonNegative(value, key) {
  finite(value, key);
  if (value < 0) throw new RangeError('Expected ' + key + ' to be at least 0, got ' + value);
  return value;
}

function enumOf(list) {
  return function (value, key) { return oneOf(value, list, key); };
}

function nullableNumber(value, key) {
  return value === null ? null : finite(value, key);
}

// ---- data plugins keep on layers, pages and the document

var ROOT_ID = '0:0';

function pluginDataHolder(id) {
  if (id === ROOT_ID) return { nodeId: pageIds()[0], prefix: 'figma-root:' };
  return { nodeId: id, prefix: '' };
}

function getData(id, owner, key) {
  var holder = pluginDataHolder(id);
  var node = S.nodes[holder.nodeId];
  var entries = node && node.pluginData && node.pluginData[holder.prefix + owner];
  return entries && typeof entries[key] === 'string' ? entries[key] : '';
}

function dataKeys(id, owner) {
  var holder = pluginDataHolder(id);
  var node = S.nodes[holder.nodeId];
  var entries = node && node.pluginData && node.pluginData[holder.prefix + owner];
  return entries ? Object.keys(entries) : [];
}

function setData(id, owner, key, value) {
  if (typeof key !== 'string' || !key) throw new TypeError('A plugin data key must be a non-empty string.');
  if (typeof value !== 'string') throw new TypeError('Plugin data must be a string: use JSON.stringify for anything else.');
  needWrite('setPluginData');
  var holder = pluginDataHolder(id);
  var node = S.nodes[holder.nodeId];
  if (!node) throw new Error('There is no page to keep the document\'s plugin data on.');
  var all = Object.assign({}, node.pluginData || {});
  var full = holder.prefix + owner;
  var entries = Object.assign({}, all[full] || {});
  if (value === '') delete entries[key];
  else entries[key] = value;
  if (Object.keys(entries).length) all[full] = entries;
  else delete all[full];
  node.pluginData = all;
  push({ op: 'pluginData', id: holder.nodeId, owner: full, key: key, value: value });
}

function sharedOwner(namespace) {
  if (typeof namespace !== 'string' || !/^[A-Za-z0-9_.]{3,60}$/.test(namespace)) throw new TypeError('A shared plugin data namespace is 3 to 60 letters, digits, "_" or ".".');
  return 'shared:' + namespace;
}

var DATA_MEMBERS = {
  getPluginData: function (key) { return getData(this.__id, config.pluginId, key); },
  setPluginData: function (key, value) { setData(this.__id, config.pluginId, key, value); },
  getPluginDataKeys: function () { return dataKeys(this.__id, config.pluginId); },
  getSharedPluginData: function (namespace, key) { return getData(this.__id, sharedOwner(namespace), key); },
  setSharedPluginData: function (namespace, key, value) { setData(this.__id, sharedOwner(namespace), key, value); },
  getSharedPluginDataKeys: function (namespace) { return dataKeys(this.__id, sharedOwner(namespace)); },
  setRelaunchData: function (data) {
    if (!isObject(data)) throw new TypeError('Expected relaunch data to be an object of { command: description }.');
    var known = (config.relaunchButtons || []).map(function (button) { return button.command; });
    Object.keys(data).forEach(function (command) {
      if (known.indexOf(command) < 0) throw new Error('The relaunch command "' + command + '" is not in the manifest\'s relaunchButtons.');
      if (typeof data[command] !== 'string') throw new TypeError('A relaunch description must be a string.');
    });
    dataKeys(this.__id, 'relaunch:' + config.pluginId).forEach(function (command) {
      if (!(command in data)) setData(this.__id, 'relaunch:' + config.pluginId, command, '');
    }, this);
    Object.keys(data).forEach(function (command) { setData(this.__id, 'relaunch:' + config.pluginId, command, data[command] || ' '); }, this);
  },
  getRelaunchData: function () {
    var out = {};
    dataKeys(this.__id, 'relaunch:' + config.pluginId).forEach(function (command) { out[command] = getData(this.__id, 'relaunch:' + config.pluginId, command).trim(); }, this);
    return out;
  },
};

// ---- children and searching

function walk(id, visit) {
  var list = kidsOf(id);
  for (var i = 0; i < list.length; i++) {
    if (visit(list[i]) === false) return false;
    if (walk(list[i], visit) === false) return false;
  }
  return true;
}

function scope(self) {
  if (self.__id === ROOT_ID) return pageIds();
  nodeOf(self);
  return [self.__id];
}

var CHILDREN_MEMBERS = {
  children: {
    get: function () {
      var ids = this.__id === ROOT_ID ? pageIds() : (nodeOf(this), kidsOf(this.__id));
      return Object.freeze(ids.map(wrap));
    },
  },
  appendChild: function (child) {
    if (this.__id === ROOT_ID) return ROOT_MEMBERS_PAGES.appendPage(child);
    moveLocal(sceneId(child, 'a layer'), this.__id, undefined);
  },
  insertChild: function (index, child) {
    if (this.__id === ROOT_ID) return ROOT_MEMBERS_PAGES.insertPage(index, child);
    finite(index, 'index');
    var count = kidsOf(this.__id).length;
    if (index < 0 || index > count) throw new RangeError('Index ' + index + ' is out of range: the node has ' + count + ' children.');
    moveLocal(sceneId(child, 'a layer'), this.__id, index);
  },
  findChildren: function (callback) {
    var all = this.children;
    return callback ? all.filter(function (node) { return callback(node); }) : all.slice();
  },
  findChild: function (callback) {
    return this.children.find(function (node) { return callback(node); }) || null;
  },
  findAll: function (callback) {
    var out = [];
    scope(this).forEach(function (start) {
      if (start !== this.__id) {
        var page = wrap(start);
        if (!callback || callback(page)) out.push(page);
      }
      walk(start, function (id) {
        var node = wrap(id);
        if (!callback || callback(node)) out.push(node);
      });
    }, this);
    return out;
  },
  findOne: function (callback) {
    var found = null;
    scope(this).some(function (start) {
      if (start !== this.__id) {
        var page = wrap(start);
        if (!callback || callback(page)) {
          found = page;
          return true;
        }
      }
      walk(start, function (id) {
        var node = wrap(id);
        if (!callback || callback(node)) {
          found = node;
          return false;
        }
        return true;
      });
      return found !== null;
    }, this);
    return found;
  },
  findAllWithCriteria: function (criteria) {
    var c = criteria || {};
    var types = Array.isArray(c.types) ? c.types : null;
    var data = c.pluginData;
    var shared = c.sharedPluginData;
    return this.findAll(function (node) {
      if (types && types.indexOf(node.type) < 0) return false;
      if (data) {
        var keys = node.getPluginDataKeys();
        if (data.keys ? !data.keys.some(function (key) { return keys.indexOf(key) >= 0; }) : keys.length === 0) return false;
      }
      if (shared) {
        var sharedKeys = node.getSharedPluginDataKeys(shared.namespace);
        if (shared.keys ? !shared.keys.some(function (key) { return sharedKeys.indexOf(key) >= 0; }) : sharedKeys.length === 0) return false;
      }
      return true;
    });
  },
  findWidgetNodesByWidgetId: function () { return []; },
};

// ---- the members every node has

var BASE_MEMBERS = {
  id: { get: function () { return this.__id; } },
  type: { get: function () { return this.__id === ROOT_ID ? 'DOCUMENT' : figmaType(nodeOf(this)); } },
  removed: { get: function () { return this.__id !== ROOT_ID && !S.nodes[this.__id]; } },
  toString: function () { return '[object ' + (S.nodes[this.__id] ? figmaType(S.nodes[this.__id]) : 'Node') + ']'; },
  name: {
    get: function () { return this.__id === ROOT_ID ? S.docName : nodeOf(this).name; },
    set: function (value) {
      if (this.__id === ROOT_ID) throw new Error('The document\'s name cannot be changed by a plugin.');
      var node = nodeOf(this);
      needWrite('name');
      var name = String(value);
      delete S.autoRename[this.__id];
      if (node.type === 'PAGE') {
        node.name = name;
        push({ op: 'pageSet', id: this.__id, props: { name: name } });
        return;
      }
      setProps(this.__id, { name: name });
      var parent = S.nodes[node.parentId];
      if (node.type === 'FRAME' && node.kind === 'COMPONENT' && parent && parent.kind === 'COMPONENT_SET' && name.indexOf('=') > 0) {
        name.split(',').forEach(function (part) {
          var pair = part.split('=');
          if (pair.length === 2 && pair[0].trim()) push({ op: 'variantValue', id: this.__id, name: pair[0].trim(), value: pair[1].trim() });
        }, this);
      }
    },
  },
  parent: {
    get: function () {
      if (this.__id === ROOT_ID) return null;
      var node = nodeOf(this);
      if (node.type === 'PAGE') return ROOT;
      return wrap(node.parentId);
    },
  },
  remove: function () {
    if (this.__id === ROOT_ID) throw new Error('The document cannot be removed.');
    var node = nodeOf(this);
    needWrite('remove');
    if (node.type === 'PAGE') {
      if (pageIds().length <= 1) throw new Error('Cannot remove the last page of a document.');
      if (this.__id === S.pageId) throw new Error('Cannot remove the current page. Switch to another page first.');
      removeLocal(this.__id);
      push({ op: 'removePage', id: this.__id });
      return;
    }
    if (node.sourceId && inInstance(this.__id)) throw new Error('Cannot remove a node inside of an instance.');
    removeLocal(this.__id);
    push({ op: 'remove', id: this.__id });
  },
  isAsset: { get: function () { var node = nodeOf(this); return node.type === 'FRAME' && (node.kind === 'COMPONENT' || node.kind === 'COMPONENT_SET'); } },
  getCSSAsync: function () {
    var id = this.__id;
    return flush().then(function () { return host.call('figma.css', [id]); });
  },
  getDevResourcesAsync: unsupportedFn('getDevResourcesAsync'),
  addDevResourceAsync: unsupportedFn('addDevResourceAsync'),
  editDevResourceAsync: unsupportedFn('editDevResourceAsync'),
  deleteDevResourceAsync: unsupportedFn('deleteDevResourceAsync'),
  setDevResourcePreviewAsync: unsupportedFn('setDevResourcePreviewAsync'),
};
Object.assign(BASE_MEMBERS, DATA_MEMBERS);

// ---- variables bound to a layer's properties

/** Figma's names of bindable fields, and Evora's. */
var BINDABLE = {
  width: 'width', height: 'height', characters: 'characters', itemSpacing: 'itemSpacing', counterAxisSpacing: 'counterAxisSpacing',
  paddingLeft: 'paddingLeft', paddingRight: 'paddingRight', paddingTop: 'paddingTop', paddingBottom: 'paddingBottom', visible: 'visible', opacity: 'opacity',
  topLeftRadius: 'cornerRadii.0', topRightRadius: 'cornerRadii.1', bottomRightRadius: 'cornerRadii.2', bottomLeftRadius: 'cornerRadii.3',
  minWidth: 'minWidth', maxWidth: 'maxWidth', minHeight: 'minHeight', maxHeight: 'maxHeight', strokeWeight: 'strokeWeight',
  strokeTopWeight: 'strokeSides.top', strokeRightWeight: 'strokeSides.right', strokeBottomWeight: 'strokeSides.bottom', strokeLeftWeight: 'strokeSides.left',
  fontSize: 'fontSize', fontWeight: 'fontWeight', letterSpacing: 'letterSpacing', lineHeight: 'lineHeight', paragraphSpacing: 'paragraphSpacing', paragraphIndent: 'paragraphIndent', fontFamily: 'fontFamily',
  gridRowGap: 'counterAxisSpacing', gridColumnGap: 'itemSpacing',
};

function variableIdOf(value) {
  if (value === null) return null;
  if (value && typeof value === 'object' && value.__variable) return value.id;
  if (value && typeof value === 'object' && value.type === 'VARIABLE_ALIAS' && typeof value.id === 'string') return value.id;
  throw new TypeError('Expected a Variable (or null).');
}

function boundVariablesOf(node) {
  var out = {};
  var bound = node.boundVariables || {};
  Object.keys(BINDABLE).forEach(function (field) {
    if (bound[BINDABLE[field]] && !out[field]) out[field] = alias(bound[BINDABLE[field]]);
  });
  ['fills', 'strokes', 'effects', 'layoutGrids'].forEach(function (field) {
    var evoraField = field === 'layoutGrids' ? 'layoutGrids' : field;
    var list = [];
    Object.keys(bound).forEach(function (key) {
      var match = new RegExp('^' + evoraField + '\\.(\\d+)').exec(key);
      if (match) list[Number(match[1])] = alias(bound[key]);
    });
    if (list.length) out[field] = list.map(function (entry) { return entry || null; });
  });
  return out;
}

var VARIABLE_MEMBERS = {
  boundVariables: { get: function () { return freeze(boundVariablesOf(nodeOf(this))); } },
  setBoundVariable: function (field, variable) {
    nodeOf(this);
    needWrite('setBoundVariable');
    var key = BINDABLE[field];
    if (!key) throw new Error('The field "' + field + '" cannot be bound to a variable here. Bind paints with figma.variables.setBoundVariableForPaint.');
    var variableId = variableIdOf(variable);
    var node = S.nodes[this.__id];
    var bound = Object.assign({}, node.boundVariables || {});
    if (variableId === null) delete bound[key];
    else bound[key] = variableId;
    node.boundVariables = bound;
    push({ op: 'bind', id: this.__id, key: key, variableId: variableId });
  },
  explicitVariableModes: { get: function () { return freeze(copy(nodeOf(this).variableModes || {})); } },
  resolvedVariableModes: {
    get: function () {
      var out = {};
      var chain = [this.__id].concat(ancestors(this.__id)).reverse();
      Object.keys(S.collections).forEach(function (collectionId) {
        var collection = S.collections[collectionId];
        out[collectionId] = collection.modes[0] ? collection.modes[0].id : '';
        chain.forEach(function (id) {
          var modes = S.nodes[id] && S.nodes[id].variableModes;
          if (modes && modes[collectionId]) out[collectionId] = modes[collectionId];
        });
      });
      return freeze(out);
    },
  },
  setExplicitVariableModeForCollection: function (collection, modeId) {
    nodeOf(this);
    needWrite('setExplicitVariableModeForCollection');
    var collectionId = typeof collection === 'string' ? collection : collection && collection.id;
    var target = S.collections[collectionId];
    if (!target) throw new Error('There is no variable collection with the id "' + collectionId + '".');
    if (!target.modes.some(function (mode) { return mode.id === modeId; })) throw new Error('The collection "' + target.name + '" has no mode with the id "' + modeId + '".');
    var node = S.nodes[this.__id];
    var modes = Object.assign({}, node.variableModes || {});
    modes[collectionId] = modeId;
    node.variableModes = modes;
    push({ op: 'mode', id: this.__id, collectionId: collectionId, modeId: modeId });
  },
  clearExplicitVariableModeForCollection: function (collection) {
    nodeOf(this);
    needWrite('clearExplicitVariableModeForCollection');
    var collectionId = typeof collection === 'string' ? collection : collection && collection.id;
    var node = S.nodes[this.__id];
    var modes = Object.assign({}, node.variableModes || {});
    delete modes[collectionId];
    node.variableModes = modes;
    push({ op: 'mode', id: this.__id, collectionId: collectionId, modeId: null });
  },
  clearExplicitVariableModes: function () {
    var modes = nodeOf(this).variableModes || {};
    Object.keys(modes).forEach(function (collectionId) { this.clearExplicitVariableModeForCollection(collectionId); }, this);
  },
};

// ---- styles a layer uses

function styleRefMember(ref, figmaKey) {
  return {
    get: function () {
      var node = nodeOf(this);
      if (ref === 'text' && node.styleRanges && node.styleRanges.length) {
        // A text style applies to the whole layer in Evora.
      }
      return (node.styleRefs && node.styleRefs[ref]) || '';
    },
    set: function (value) {
      nodeOf(this);
      needWrite(figmaKey);
      var styleId = value === '' || value === null ? null : String(value);
      if (styleId !== null && !S.styles[styleId]) throw new Error('There is no style with the id "' + styleId + '".');
      var node = S.nodes[this.__id];
      var refs = Object.assign({}, node.styleRefs || {});
      if (styleId === null) delete refs[ref];
      else refs[ref] = styleId;
      node.styleRefs = refs;
      push({ op: 'applyStyle', id: this.__id, field: ref, styleId: styleId });
    },
  };
}

function styleSetter(figmaKey) {
  return function (styleId) {
    this[figmaKey] = styleId && typeof styleId === 'object' ? styleId.id : styleId;
    return Promise.resolve();
  };
}

// ---- the members of layers (scene nodes)

function figmaRotation(id) {
  var m = relative(id);
  return clean((-Math.atan2(m[1], m[0]) * 180) / Math.PI);
}

function keepFixed(id, props) {
  var node = S.nodes[id];
  if (node.layoutSizingHorizontal && node.layoutSizingHorizontal !== 'FIXED') props.layoutSizingHorizontal = 'FIXED';
  if (node.layoutSizingVertical && node.layoutSizingVertical !== 'FIXED') props.layoutSizingVertical = 'FIXED';
}

/** Resizes from the top-left corner (Figma's origin), whatever the rotation. */
function resizeLocal(id, width, height, constraints) {
  var node = S.nodes[id];
  var keep = relative(id);
  var props = { width: width, height: height };
  keepFixed(id, props);
  if (node.type === 'TEXT') {
    if (node.textAutoResize === 'WIDTH_AND_HEIGHT') props.textAutoResize = 'NONE';
  }
  var oldWidth = node.width;
  var oldHeight = node.height;
  Object.assign(node, props);
  var place = placeBy(id, keep);
  props.x = place.x;
  props.y = place.y;
  Object.assign(node, { x: place.x, y: place.y });
  if (constraints && node.type === 'FRAME' && (!node.layoutMode || node.layoutMode === 'NONE')) resizeChildren(id, oldWidth, oldHeight, width, height);
  setProps(id, props);
}

/** What Figma's `resize` does to the layers in a frame, by their constraints. */
function resizeChildren(parentId, oldWidth, oldHeight, width, height) {
  kidsOf(parentId).forEach(function (childId) {
    var child = S.nodes[childId];
    if (!child.constraints) return;
    var props = {};
    var axis = function (pos, size, oldParent, parent, kind, posKey, sizeKey) {
      var delta = parent - oldParent;
      if (kind === 'MAX') props[posKey] = clean(pos + delta);
      else if (kind === 'CENTER') props[posKey] = clean(pos + delta / 2);
      else if (kind === 'STRETCH') props[sizeKey] = Math.max(0, clean(size + delta));
      else if (kind === 'SCALE' && oldParent > 0) {
        props[posKey] = clean((pos * parent) / oldParent);
        props[sizeKey] = Math.max(0, clean((size * parent) / oldParent));
      }
    };
    axis(child.x, child.width, oldWidth, width, child.constraints.horizontal, 'x', 'width');
    axis(child.y, child.height, oldHeight, height, child.constraints.vertical, 'y', 'height');
    if (Object.keys(props).length) setProps(childId, props);
  });
}

function parentLayoutMode(id) {
  var parent = S.nodes[S.nodes[id].parentId];
  return parent && parent.type === 'FRAME' && parent.layoutMode && parent.layoutMode !== 'NONE' ? parent.layoutMode : 'NONE';
}

var SCENE_MEMBERS = {
  visible: plain('visible', bool),
  locked: plain('locked', bool),
  opacity: plain('opacity', function (value) {
    finite(value, 'opacity');
    if (value < 0 || value > 1) throw new RangeError('Expected opacity to be from 0 to 1, got ' + value);
    return value;
  }),
  blendMode: {
    get: function () {
      var node = nodeOf(this);
      return node.blendMode === 'NORMAL' && (node.type === 'GROUP' || node.type === 'FRAME' || node.type === 'BOOLEAN_OPERATION') ? 'PASS_THROUGH' : node.blendMode;
    },
    set: function (value) {
      nodeOf(this);
      needWrite('blendMode');
      setProps(this.__id, { blendMode: evoraBlend(value) });
    },
  },
  isMask: plain('isMask', bool),
  maskType: {
    get: function () { return nodeOf(this).maskType || 'ALPHA'; },
    set: function (value) {
      nodeOf(this);
      needWrite('maskType');
      setProps(this.__id, { maskType: oneOf(value, ['ALPHA', 'VECTOR', 'LUMINANCE'], 'maskType') });
    },
  },
  effects: {
    get: function () {
      var node = nodeOf(this);
      return freeze((node.effects || []).map(function (e, i) { return toFigmaEffect(e, node, i); }));
    },
    set: function (value) {
      nodeOf(this);
      needWrite('effects');
      if (!Array.isArray(value)) throw new TypeError('Expected effects to be a list of effects.');
      var bound = {};
      var effects = value.map(function (e, i) {
        if (e && e.boundVariables && e.boundVariables.color) bound[i] = e.boundVariables.color.id;
        return fromFigmaEffect(e, i);
      });
      setProps(this.__id, { effects: effects });
      bindList(this.__id, 'effects', bound, '.color', effects.length);
    },
  },
  effectStyleId: styleRefMember('effects', 'effectStyleId'),
  setEffectStyleIdAsync: styleSetter('effectStyleId'),
  x: {
    get: function () { nodeOf(this); return clean(relative(this.__id)[4]); },
    set: function (value) {
      nodeOf(this);
      needWrite('x');
      var m = relative(this.__id);
      m[4] = finite(value, 'x');
      setProps(this.__id, placeBy(this.__id, m));
    },
  },
  y: {
    get: function () { nodeOf(this); return clean(relative(this.__id)[5]); },
    set: function (value) {
      nodeOf(this);
      needWrite('y');
      var m = relative(this.__id);
      m[5] = finite(value, 'y');
      setProps(this.__id, placeBy(this.__id, m));
    },
  },
  width: { get: function () { return nodeOf(this).width; } },
  height: { get: function () { return nodeOf(this).height; } },
  rotation: {
    get: function () { nodeOf(this); return figmaRotation(this.__id); },
    set: function (value) {
      nodeOf(this);
      needWrite('rotation');
      var m = relative(this.__id);
      var r = (-finite(value, 'rotation') * Math.PI) / 180;
      setProps(this.__id, placeBy(this.__id, [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), m[4], m[5]]));
    },
  },
  relativeTransform: {
    get: function () { nodeOf(this); return freeze(toTransform(relative(this.__id))); },
    set: function (value) {
      nodeOf(this);
      needWrite('relativeTransform');
      setProps(this.__id, placeBy(this.__id, fromTransform(value, 'relativeTransform')));
    },
  },
  absoluteTransform: { get: function () { nodeOf(this); return freeze(toTransform(world(this.__id))); } },
  absoluteBoundingBox: {
    get: function () {
      var node = nodeOf(this);
      return freeze(bounds(world(this.__id), node.width, node.height));
    },
  },
  absoluteRenderBounds: {
    get: function () {
      var node = nodeOf(this);
      if (!node.visible) return null;
      return freeze(bounds(world(this.__id), node.width, node.height));
    },
  },
  resize: function (width, height) {
    nodeOf(this);
    needWrite('resize');
    if (finite(width, 'width') < 0.01 || finite(height, 'height') < 0.01) {
      if (!(S.nodes[this.__id].type === 'LINE' && height === 0)) throw new RangeError('Expected width and height to be at least 0.01.');
    }
    resizeLocal(this.__id, width, height, true);
  },
  resizeWithoutConstraints: function (width, height) {
    nodeOf(this);
    needWrite('resizeWithoutConstraints');
    resizeLocal(this.__id, finite(width, 'width'), finite(height, 'height'), false);
  },
  rescale: function (scale) {
    var node = nodeOf(this);
    needWrite('rescale');
    finite(scale, 'scale');
    if (scale < 0.01) throw new RangeError('Expected the scale to be at least 0.01.');
    var scaleNode = function (id, top) {
      var n = S.nodes[id];
      var props = { width: clean(n.width * scale), height: clean(n.height * scale) };
      if (!top) {
        props.x = clean(n.x * scale);
        props.y = clean(n.y * scale);
      }
      if (n.strokeWeight) props.strokeWeight = clean(n.strokeWeight * scale);
      if (n.cornerRadius) props.cornerRadius = clean(n.cornerRadius * scale);
      if (n.type === 'TEXT') props.fontSize = clean(n.fontSize * scale);
      if (n.type === 'FRAME') ['itemSpacing', 'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom'].forEach(function (key) { if (n[key]) props[key] = clean(n[key] * scale); });
      if (n.effects && n.effects.length) props.effects = n.effects.map(function (e) {
        var out = copy(e);
        ['offsetX', 'offsetY', 'blur', 'spread', 'radius'].forEach(function (key) { if (typeof out[key] === 'number') out[key] = clean(out[key] * scale); });
        return out;
      });
      setProps(id, props);
      kidsOf(id).forEach(function (child) { scaleNode(child, false); });
    };
    if (node.type === 'TEXT') needFonts(node);
    var keep = relative(this.__id);
    scaleNode(this.__id, true);
    setProps(this.__id, placeBy(this.__id, keep));
  },
  constrainProportions: plain('constrainProportions', bool),
  lockAspectRatio: function () { this.constrainProportions = true; },
  unlockAspectRatio: function () { this.constrainProportions = false; },
  targetAspectRatio: {
    get: function () {
      var node = nodeOf(this);
      return node.constrainProportions ? { x: node.width, y: node.height } : null;
    },
  },
  constraints: {
    get: function () { return freeze(copy(nodeOf(this).constraints || { horizontal: 'MIN', vertical: 'MIN' })); },
    set: function (value) {
      nodeOf(this);
      needWrite('constraints');
      if (!isObject(value)) throw new TypeError('Expected constraints to be {horizontal, vertical}.');
      var list = ['MIN', 'CENTER', 'MAX', 'STRETCH', 'SCALE'];
      setProps(this.__id, { constraints: { horizontal: oneOf(value.horizontal, list, 'constraints.horizontal'), vertical: oneOf(value.vertical, list, 'constraints.vertical') } });
    },
  },
  layoutPositioning: plain('layoutPositioning', enumOf(['AUTO', 'ABSOLUTE'])),
  layoutSizingHorizontal: plain('layoutSizingHorizontal', enumOf(['FIXED', 'HUG', 'FILL'])),
  layoutSizingVertical: plain('layoutSizingVertical', enumOf(['FIXED', 'HUG', 'FILL'])),
  layoutGrow: {
    get: function () {
      var node = nodeOf(this);
      var mode = parentLayoutMode(this.__id);
      if (mode === 'HORIZONTAL') return node.layoutSizingHorizontal === 'FILL' ? 1 : 0;
      if (mode === 'VERTICAL') return node.layoutSizingVertical === 'FILL' ? 1 : 0;
      return 0;
    },
    set: function (value) {
      nodeOf(this);
      needWrite('layoutGrow');
      var grow = finite(value, 'layoutGrow') > 0;
      var mode = parentLayoutMode(this.__id);
      if (mode === 'HORIZONTAL') setProps(this.__id, { layoutSizingHorizontal: grow ? 'FILL' : 'FIXED' });
      else if (mode === 'VERTICAL') setProps(this.__id, { layoutSizingVertical: grow ? 'FILL' : 'FIXED' });
    },
  },
  layoutAlign: {
    get: function () {
      var node = nodeOf(this);
      var mode = parentLayoutMode(this.__id);
      if (mode === 'HORIZONTAL') return node.layoutSizingVertical === 'FILL' ? 'STRETCH' : 'INHERIT';
      if (mode === 'VERTICAL') return node.layoutSizingHorizontal === 'FILL' ? 'STRETCH' : 'INHERIT';
      return 'INHERIT';
    },
    set: function (value) {
      nodeOf(this);
      needWrite('layoutAlign');
      oneOf(value, ['INHERIT', 'STRETCH', 'MIN', 'CENTER', 'MAX'], 'layoutAlign');
      var mode = parentLayoutMode(this.__id);
      var key = mode === 'HORIZONTAL' ? 'layoutSizingVertical' : mode === 'VERTICAL' ? 'layoutSizingHorizontal' : null;
      if (!key) return;
      var props = {};
      props[key] = value === 'STRETCH' ? 'FILL' : 'FIXED';
      setProps(this.__id, props);
    },
  },
  minWidth: plain('minWidth', nullableNumber),
  maxWidth: plain('maxWidth', nullableNumber),
  minHeight: plain('minHeight', nullableNumber),
  maxHeight: plain('maxHeight', nullableNumber),
  gridRowAnchorIndex: { get: function () { var n = nodeOf(this); return n.gridRowAnchorIndex === undefined ? -1 : n.gridRowAnchorIndex; } },
  gridColumnAnchorIndex: { get: function () { var n = nodeOf(this); return n.gridColumnAnchorIndex === undefined ? -1 : n.gridColumnAnchorIndex; } },
  gridRowSpan: { get: function () { return nodeOf(this).gridRowSpan || 1; }, set: function (value) { nodeOf(this); needWrite('gridRowSpan'); setProps(this.__id, { gridRowSpan: finite(value, 'gridRowSpan') }); } },
  gridColumnSpan: { get: function () { return nodeOf(this).gridColumnSpan || 1; }, set: function (value) { nodeOf(this); needWrite('gridColumnSpan'); setProps(this.__id, { gridColumnSpan: finite(value, 'gridColumnSpan') }); } },
  gridChildHorizontalAlign: { get: function () { return nodeOf(this).gridChildHorizontalAlign || 'AUTO'; }, set: function (value) { nodeOf(this); needWrite('gridChildHorizontalAlign'); setProps(this.__id, { gridChildHorizontalAlign: oneOf(value, ['AUTO', 'MIN', 'CENTER', 'MAX'], 'gridChildHorizontalAlign') }); } },
  gridChildVerticalAlign: { get: function () { return nodeOf(this).gridChildVerticalAlign || 'AUTO'; }, set: function (value) { nodeOf(this); needWrite('gridChildVerticalAlign'); setProps(this.__id, { gridChildVerticalAlign: oneOf(value, ['AUTO', 'MIN', 'CENTER', 'MAX'], 'gridChildVerticalAlign') }); } },
  setGridChildPosition: function (row, column) {
    nodeOf(this);
    needWrite('setGridChildPosition');
    setProps(this.__id, { gridRowAnchorIndex: finite(row, 'rowIndex'), gridColumnAnchorIndex: finite(column, 'columnIndex') });
  },
  exportSettings: {
    get: function () {
      return freeze((nodeOf(this).exportSettings || []).map(function (s) {
        var out = { format: s.format, suffix: s.suffix || '' };
        if (s.constraint) out.constraint = copy(s.constraint);
        return out;
      }));
    },
  },
  exportAsync: function (settings) {
    var node = nodeOf(this);
    var id = this.__id;
    var s = settings || {};
    var format = s.format || 'PNG';
    if (format === 'JSON_REST_V1') return Promise.reject(unsupported('exportAsync with the JSON_REST_V1 format'));
    oneOf(format, ['PNG', 'JPG', 'SVG', 'SVG_STRING', 'PDF'], 'format');
    var scale = 1;
    if (s.constraint) {
      var value = finite(s.constraint.value, 'constraint.value');
      if (s.constraint.type === 'WIDTH') scale = value / Math.max(0.01, node.width);
      else if (s.constraint.type === 'HEIGHT') scale = value / Math.max(0.01, node.height);
      else scale = value;
    }
    return flush().then(function () {
      return evora.exportAsync(id, { format: format === 'SVG_STRING' ? 'SVG' : format, scale: scale });
    }).then(function (bytes) {
      if (format !== 'SVG_STRING') return bytes;
      return typeof TextDecoder !== 'undefined' ? new TextDecoder().decode(bytes) : String.fromCharCode.apply(null, Array.prototype.slice.call(bytes));
    });
  },
  clone: function () {
    var node = nodeOf(this);
    needWrite('clone');
    kidsIndex();
    var map = {};
    var all = [this.__id].concat(descendants(this.__id));
    // A layer of an instance that is copied with its instance gets the ID the instance's copy will give it; others a new one.
    var owner = function (id) {
      var n = S.nodes[id];
      if (!n.sourceId) return null;
      var up = ancestors(id);
      for (var i = 0; i < up.length; i++) if (isInstanceNode(S.nodes[up[i]]) && mirrorId(up[i], n.sourceId) === id) return up[i];
      return null;
    };
    all.forEach(function (id) {
      var instance = owner(id);
      map[id] = instance && map[instance] ? mirrorId(map[instance], S.nodes[id].sourceId) : newId();
    });
    var parentId = node.parentId;
    if (inInstance(this.__id)) parentId = pageOf(this.__id);
    var list = kidsOf(parentId);
    var index = parentId === node.parentId ? list.indexOf(this.__id) + 1 : list.length;
    all.forEach(function (id) {
      var made = copy(S.nodes[id]);
      made.id = map[id];
      made.parentId = id === all[0] ? parentId : map[made.parentId];
      if (made.sourceId && !(owner(id) && map[owner(id)])) made.sourceId = null;
      S.nodes[made.id] = made;
      if (id !== all[0]) kidsOf(made.parentId).push(made.id);
    });
    attachLocal(map[this.__id], parentId, index);
    if (parentId !== node.parentId) {
      var place = placeBy(map[this.__id], world(this.__id));
      Object.assign(S.nodes[map[this.__id]], place);
    }
    push({ op: 'clone', id: this.__id, map: map, parentId: parentId, index: index, props: parentId !== node.parentId ? placeBy(map[this.__id], world(this.__id)) : {} });
    return wrap(map[this.__id]);
  },
  getTopLevelFrame: function () {
    var chain = [this.__id].concat(ancestors(this.__id));
    for (var i = chain.length - 1; i >= 0; i--) {
      var n = S.nodes[chain[i]];
      if (n && n.type === 'FRAME' && n.kind !== 'SECTION' && S.nodes[n.parentId] && S.nodes[n.parentId].type === 'PAGE') return wrap(n.id);
    }
    return null;
  },
  componentPropertyReferences: {
    get: function () {
      var refs = nodeOf(this).propRefs || {};
      var out = {};
      var owner = propOwnerOf(this.__id);
      var keyOf = function (propId) {
        var prop = owner && (S.nodes[owner].componentProps || []).find(function (p) { return p.id === propId; });
        return prop ? prop.name + '#' + prop.id : propId;
      };
      if (refs.visible) out.visible = keyOf(refs.visible);
      if (refs.characters) out.characters = keyOf(refs.characters);
      if (refs.componentId) out.mainComponent = keyOf(refs.componentId);
      return Object.keys(out).length ? freeze(out) : null;
    },
    set: function (value) {
      nodeOf(this);
      needWrite('componentPropertyReferences');
      var refs = value || {};
      var id = this.__id;
      var node = S.nodes[id];
      var next = {};
      [['visible', 'visible'], ['characters', 'characters'], ['mainComponent', 'componentId']].forEach(function (pair) {
        var key = refs[pair[0]];
        var propId = key ? String(key).split('#').pop() : null;
        if (propId) next[pair[1]] = propId;
        push({ op: 'bindProp', id: id, key: pair[1], propId: propId });
      });
      node.propRefs = Object.assign({}, node.propRefs && node.propRefs.slot ? { slot: node.propRefs.slot } : {}, next);
    },
  },
  reactions: { get: function () { throw unsupported('reactions (prototype interactions)'); }, set: function () { throw unsupported('reactions (prototype interactions)'); } },
  setReactionsAsync: unsupportedFn('setReactionsAsync'),
  annotations: { get: function () { throw unsupported('annotations'); }, set: function () { throw unsupported('annotations'); } },
  attachedConnectors: { get: function () { return []; } },
  stuckNodes: { get: function () { return []; } },
  devStatus: {
    get: function () {
      var status = nodeOf(this).devStatus;
      return status === 'READY' || status === 'COMPLETED' ? { type: status === 'READY' ? 'READY_FOR_DEV' : 'COMPLETED' } : null;
    },
  },
};
Object.assign(SCENE_MEMBERS, VARIABLE_MEMBERS);

function bindList(id, field, bound, suffix, count) {
  var node = S.nodes[id];
  var all = Object.assign({}, node.boundVariables || {});
  var changed = false;
  Object.keys(all).forEach(function (key) {
    if (key.indexOf(field + '.') === 0) {
      delete all[key];
      changed = true;
    }
  });
  for (var i = 0; i < count; i++) {
    if (bound[i]) {
      all[field + '.' + i + suffix] = bound[i];
      changed = true;
    }
  }
  if (!changed) return;
  var before = node.boundVariables || {};
  node.boundVariables = all;
  Object.keys(before).forEach(function (key) { if (key.indexOf(field + '.') === 0 && !all[key]) push({ op: 'bind', id: id, key: key, variableId: null }); });
  Object.keys(all).forEach(function (key) { if (key.indexOf(field + '.') === 0 && all[key] !== before[key]) push({ op: 'bind', id: id, key: key, variableId: all[key] }); });
}

// ---- paints and strokes

var GEOMETRY_MEMBERS = {
  fills: {
    get: function () {
      var node = nodeOf(this);
      if (node.type === 'TEXT' && node.styleRanges && node.styleRanges.some(function (r) { return r.color; })) return MIXED;
      return readPaints(node, 'fills');
    },
    set: function (value) {
      var node = nodeOf(this);
      needWrite('fills');
      if (value === MIXED) throw new TypeError('Cannot set fills to figma.mixed.');
      var out = writePaints(value, 'fills');
      var props = { fills: out.paints };
      if (node.type === 'TEXT' && node.styleRanges && node.styleRanges.some(function (r) { return r.color; })) {
        props.styleRanges = node.styleRanges.map(function (r) { var c = copy(r); delete c.color; return c; }).filter(function (r) { return Object.keys(r).length > 2; });
      }
      setProps(this.__id, props);
      bindList(this.__id, 'fills', out.bound, '', out.paints.length);
    },
  },
  strokes: {
    get: function () { return readPaints(nodeOf(this), 'strokes'); },
    set: function (value) {
      nodeOf(this);
      needWrite('strokes');
      var out = writePaints(value, 'strokes');
      setProps(this.__id, { strokes: out.paints });
      bindList(this.__id, 'strokes', out.bound, '', out.paints.length);
    },
  },
  fillStyleId: styleRefMember('fills', 'fillStyleId'),
  strokeStyleId: styleRefMember('strokes', 'strokeStyleId'),
  setFillStyleIdAsync: styleSetter('fillStyleId'),
  setStrokeStyleIdAsync: styleSetter('strokeStyleId'),
  strokeWeight: {
    get: function () {
      var node = nodeOf(this);
      var sides = node.strokeSides;
      if (sides && !(sides.top === sides.right && sides.right === sides.bottom && sides.bottom === sides.left)) return MIXED;
      return sides ? sides.top : node.strokeWeight;
    },
    set: function (value) {
      nodeOf(this);
      needWrite('strokeWeight');
      setProps(this.__id, { strokeWeight: nonNegative(value, 'strokeWeight'), strokeSides: null });
    },
  },
  strokeAlign: plain('strokeAlign', enumOf(['INSIDE', 'CENTER', 'OUTSIDE'])),
  strokeCap: plain('strokeCap', function (value) {
    if (value === 'ARROW_LINES' || value === 'ARROW_EQUILATERAL' || value === 'TRIANGLE_FILLED' || value === 'CIRCLE_FILLED' || value === 'DIAMOND_FILLED') throw unsupported('strokeCap "' + value + '" (use a line\'s arrows)');
    return oneOf(value, ['NONE', 'ROUND', 'SQUARE'], 'strokeCap');
  }),
  strokeJoin: plain('strokeJoin', enumOf(['MITER', 'BEVEL', 'ROUND'])),
  strokeMiterLimit: { get: function () { return 4; }, set: function () { throw unsupported('strokeMiterLimit'); } },
  dashPattern: plain('dashPattern', function (value) {
    if (!Array.isArray(value)) throw new TypeError('Expected dashPattern to be a list of numbers.');
    return value.map(function (v) { return nonNegative(v, 'dashPattern'); });
  }),
  outlineStroke: unsupportedFn('outlineStroke'),
  fillGeometry: { get: function () { throw unsupported('fillGeometry'); } },
  strokeGeometry: { get: function () { throw unsupported('strokeGeometry'); } },
};

function sideMember(side) {
  return {
    get: function () {
      var node = nodeOf(this);
      return node.strokeSides ? node.strokeSides[side] : node.strokeWeight;
    },
    set: function (value) {
      var node = nodeOf(this);
      needWrite('stroke weight');
      var sides = node.strokeSides ? copy(node.strokeSides) : { top: node.strokeWeight, right: node.strokeWeight, bottom: node.strokeWeight, left: node.strokeWeight };
      sides[side] = nonNegative(value, 'stroke' + side + 'Weight');
      setProps(this.__id, { strokeSides: sides });
    },
  };
}

var SIDES_MEMBERS = {
  strokeTopWeight: sideMember('top'),
  strokeRightWeight: sideMember('right'),
  strokeBottomWeight: sideMember('bottom'),
  strokeLeftWeight: sideMember('left'),
};

// ---- corners

function cornerMember(index) {
  return {
    get: function () {
      var node = nodeOf(this);
      return node.cornerRadii ? node.cornerRadii[index] : node.cornerRadius || 0;
    },
    set: function (value) {
      var node = nodeOf(this);
      needWrite('corner radius');
      var r = node.cornerRadius || 0;
      var radii = node.cornerRadii ? node.cornerRadii.slice() : [r, r, r, r];
      radii[index] = nonNegative(value, 'corner radius');
      setProps(this.__id, { cornerRadii: radii });
    },
  };
}

var CORNER_MEMBERS = {
  cornerRadius: {
    get: function () {
      var node = nodeOf(this);
      var radii = node.cornerRadii;
      if (radii && !(radii[0] === radii[1] && radii[1] === radii[2] && radii[2] === radii[3])) return MIXED;
      return radii ? radii[0] : node.cornerRadius || 0;
    },
    set: function (value) {
      var node = nodeOf(this);
      needWrite('cornerRadius');
      var props = { cornerRadius: nonNegative(value, 'cornerRadius') };
      if (node.type === 'FRAME' || node.type === 'RECTANGLE') props.cornerRadii = null;
      setProps(this.__id, props);
    },
  },
  cornerSmoothing: {
    get: function () {
      var value = nodeOf(this).cornerSmoothing;
      return Array.isArray(value) ? MIXED : value || 0;
    },
    set: function (value) {
      nodeOf(this);
      needWrite('cornerSmoothing');
      finite(value, 'cornerSmoothing');
      setProps(this.__id, { cornerSmoothing: Math.max(0, Math.min(1, value)) });
    },
  },
};

var RECT_CORNER_MEMBERS = {
  topLeftRadius: cornerMember(0),
  topRightRadius: cornerMember(1),
  bottomRightRadius: cornerMember(2),
  bottomLeftRadius: cornerMember(3),
};

// ---- frames: Auto Layout, grids, guides

function primaryKey(node) {
  return node.layoutMode === 'VERTICAL' ? 'layoutSizingVertical' : 'layoutSizingHorizontal';
}

function counterKey(node) {
  return node.layoutMode === 'VERTICAL' ? 'layoutSizingHorizontal' : 'layoutSizingVertical';
}

function trackList(value, what) {
  if (!Array.isArray(value)) throw new TypeError('Expected ' + what + ' to be a list of { type, value }.');
  return value.map(function (track, i) {
    if (!isObject(track)) throw new TypeError('Expected ' + what + '[' + i + '] to be { type, value }.');
    return { type: oneOf(track.type, ['FIXED', 'FLEX', 'HUG'], what + '[' + i + '].type'), value: track.value === undefined ? 1 : finite(track.value, what + '[' + i + '].value') };
  });
}

function trackCount(key) {
  return {
    get: function () {
      var node = nodeOf(this);
      var list = node[key] || [{ type: 'FLEX', value: 1 }, { type: 'FLEX', value: 1 }];
      return list.length;
    },
    set: function (value) {
      var node = nodeOf(this);
      needWrite(key === 'gridRowSizes' ? 'gridRowCount' : 'gridColumnCount');
      finite(value, 'count');
      var list = (node[key] || [{ type: 'FLEX', value: 1 }, { type: 'FLEX', value: 1 }]).slice(0, value);
      while (list.length < value) list.push({ type: key === 'gridRowSizes' ? 'HUG' : 'FLEX', value: 1 });
      var props = {};
      props[key] = list;
      setProps(this.__id, props);
    },
  };
}

var FRAME_MEMBERS = {
  clipsContent: plain('clipsContent', bool),
  layoutMode: plain('layoutMode', enumOf(['NONE', 'HORIZONTAL', 'VERTICAL', 'GRID'])),
  layoutWrap: plain('layoutWrap', enumOf(['NO_WRAP', 'WRAP'])),
  primaryAxisSizingMode: {
    get: function () {
      var node = nodeOf(this);
      return node[primaryKey(node)] === 'HUG' ? 'AUTO' : 'FIXED';
    },
    set: function (value) {
      var node = nodeOf(this);
      needWrite('primaryAxisSizingMode');
      oneOf(value, ['FIXED', 'AUTO'], 'primaryAxisSizingMode');
      var props = {};
      props[primaryKey(node)] = value === 'AUTO' ? 'HUG' : 'FIXED';
      setProps(this.__id, props);
    },
  },
  counterAxisSizingMode: {
    get: function () {
      var node = nodeOf(this);
      return node[counterKey(node)] === 'HUG' ? 'AUTO' : 'FIXED';
    },
    set: function (value) {
      var node = nodeOf(this);
      needWrite('counterAxisSizingMode');
      oneOf(value, ['FIXED', 'AUTO'], 'counterAxisSizingMode');
      var props = {};
      props[counterKey(node)] = value === 'AUTO' ? 'HUG' : 'FIXED';
      setProps(this.__id, props);
    },
  },
  primaryAxisAlignItems: {
    get: function () {
      var value = nodeOf(this).primaryAxisAlignItems;
      return value === 'SPACE_AROUND' || value === 'SPACE_EVENLY' ? 'SPACE_BETWEEN' : value;
    },
    set: function (value) {
      nodeOf(this);
      needWrite('primaryAxisAlignItems');
      setProps(this.__id, { primaryAxisAlignItems: oneOf(value, ['MIN', 'CENTER', 'MAX', 'SPACE_BETWEEN'], 'primaryAxisAlignItems') });
    },
  },
  counterAxisAlignItems: {
    get: function () {
      var value = nodeOf(this).counterAxisAlignItems;
      return value === 'STRETCH' ? 'MIN' : value;
    },
    set: function (value) {
      nodeOf(this);
      needWrite('counterAxisAlignItems');
      setProps(this.__id, { counterAxisAlignItems: oneOf(value, ['MIN', 'CENTER', 'MAX', 'BASELINE'], 'counterAxisAlignItems') });
    },
  },
  counterAxisAlignContent: plain('counterAxisAlignContent', enumOf(['AUTO', 'SPACE_BETWEEN'])),
  itemSpacing: plain('itemSpacing', number),
  counterAxisSpacing: {
    get: function () { var node = nodeOf(this); return node.layoutWrap === 'WRAP' || node.layoutMode === 'GRID' ? node.counterAxisSpacing : null; },
    set: function (value) { nodeOf(this); needWrite('counterAxisSpacing'); setProps(this.__id, { counterAxisSpacing: value === null ? 0 : finite(value, 'counterAxisSpacing') }); },
  },
  paddingLeft: plain('paddingLeft', number),
  paddingRight: plain('paddingRight', number),
  paddingTop: plain('paddingTop', number),
  paddingBottom: plain('paddingBottom', number),
  horizontalPadding: {
    get: function () { return nodeOf(this).paddingLeft; },
    set: function (value) { nodeOf(this); needWrite('horizontalPadding'); setProps(this.__id, { paddingLeft: finite(value, 'horizontalPadding'), paddingRight: value }); },
  },
  verticalPadding: {
    get: function () { return nodeOf(this).paddingTop; },
    set: function (value) { nodeOf(this); needWrite('verticalPadding'); setProps(this.__id, { paddingTop: finite(value, 'verticalPadding'), paddingBottom: value }); },
  },
  itemReverseZIndex: { get: function () { return !!nodeOf(this).itemReverseZIndex; }, set: function (value) { nodeOf(this); needWrite('itemReverseZIndex'); setProps(this.__id, { itemReverseZIndex: bool(value, 'itemReverseZIndex') }); } },
  strokesIncludedInLayout: { get: function () { return !!nodeOf(this).strokesIncludedInLayout; }, set: function (value) { nodeOf(this); needWrite('strokesIncludedInLayout'); setProps(this.__id, { strokesIncludedInLayout: bool(value, 'strokesIncludedInLayout') }); } },
  gridRowSizes: { get: function () { return freeze(copy(nodeOf(this).gridRowSizes || [{ type: 'HUG', value: 1 }, { type: 'HUG', value: 1 }])); }, set: function (value) { nodeOf(this); needWrite('gridRowSizes'); setProps(this.__id, { gridRowSizes: trackList(value, 'gridRowSizes') }); } },
  gridColumnSizes: { get: function () { return freeze(copy(nodeOf(this).gridColumnSizes || [{ type: 'FLEX', value: 1 }, { type: 'FLEX', value: 1 }])); }, set: function (value) { nodeOf(this); needWrite('gridColumnSizes'); setProps(this.__id, { gridColumnSizes: trackList(value, 'gridColumnSizes') }); } },
  gridRowCount: trackCount('gridRowSizes'),
  gridColumnCount: trackCount('gridColumnSizes'),
  gridRowGap: { get: function () { return nodeOf(this).counterAxisSpacing; }, set: function (value) { nodeOf(this); needWrite('gridRowGap'); setProps(this.__id, { counterAxisSpacing: finite(value, 'gridRowGap') }); } },
  gridColumnGap: { get: function () { return nodeOf(this).itemSpacing; }, set: function (value) { nodeOf(this); needWrite('gridColumnGap'); setProps(this.__id, { itemSpacing: finite(value, 'gridColumnGap') }); } },
  layoutGrids: {
    get: function () { return freeze((nodeOf(this).layoutGrids || []).map(toFigmaGrid)); },
    set: function (value) {
      nodeOf(this);
      needWrite('layoutGrids');
      if (!Array.isArray(value)) throw new TypeError('Expected layoutGrids to be a list.');
      setProps(this.__id, { layoutGrids: value.map(fromFigmaGrid) });
    },
  },
  gridStyleId: styleRefMember('grids', 'gridStyleId'),
  setGridStyleIdAsync: styleSetter('gridStyleId'),
  guides: {
    get: function () { return freeze((nodeOf(this).guides || []).map(function (g) { return { axis: g.axis === 'X' ? 'X' : 'Y', offset: g.position }; })); },
    set: function (value) {
      nodeOf(this);
      needWrite('guides');
      if (!Array.isArray(value)) throw new TypeError('Expected guides to be a list of { axis, offset }.');
      setProps(this.__id, { guides: value.map(function (g, i) { return { axis: oneOf(g.axis, ['X', 'Y'], 'guides[' + i + '].axis'), position: finite(g.offset, 'guides[' + i + '].offset') }; }) });
    },
  },
  overflowDirection: {
    get: function () { return nodeOf(this).overflow || 'NONE'; },
    set: function (value) { nodeOf(this); needWrite('overflowDirection'); setProps(this.__id, { overflow: oneOf(value, ['NONE', 'HORIZONTAL', 'VERTICAL', 'BOTH'], 'overflowDirection') }); },
  },
  numberOfFixedChildren: { get: function () { return 0; }, set: function (value) { if (value !== 0) throw unsupported('numberOfFixedChildren'); } },
  expanded: { get: function () { return false; }, set: function () { /* Layers panel state: nothing to keep. */ } },
};

// ---- text

function textMember(figmaKey, read, write, needsFont) {
  return {
    get: function () { return read(nodeOf(this), this.__id); },
    set: function (value) {
      var node = nodeOf(this);
      needWrite(figmaKey);
      if (value === MIXED) throw new TypeError('Cannot set ' + figmaKey + ' to figma.mixed.');
      if (needsFont) needFonts(node);
      setProps(this.__id, write(value, node));
    },
  };
}

/** Changes a text property for the whole layer: what ranges said about it goes. */
function wholeText(node, props, rangeKeys) {
  if (node.styleRanges && node.styleRanges.length) {
    props.styleRanges = node.styleRanges.map(function (r) {
      var c = copy(r);
      rangeKeys.forEach(function (key) { delete c[key]; });
      return c;
    }).filter(function (r) { return Object.keys(r).length > 2; });
  }
  return props;
}

function letterSpacingOf(style, node) {
  var percent = style.letterSpacingPercent !== undefined ? style.letterSpacingPercent : style.letterSpacing !== undefined ? undefined : node.letterSpacingPercent;
  if (percent !== undefined) return { value: percent, unit: 'PERCENT' };
  return { value: style.letterSpacing !== undefined ? style.letterSpacing : node.letterSpacing || 0, unit: 'PIXELS' };
}

function lineHeightOf(style, node) {
  var percent = style.lineHeightPercent !== undefined ? style.lineHeightPercent : style.lineHeight !== undefined ? undefined : node.lineHeightPercent;
  if (percent !== undefined) return { value: percent, unit: 'PERCENT' };
  var px = style.lineHeight !== undefined ? style.lineHeight : node.lineHeight;
  return px === null || px === undefined ? { unit: 'AUTO' } : { value: px, unit: 'PIXELS' };
}

function letterSpacingProps(value) {
  if (!isObject(value)) throw new TypeError('Expected letterSpacing to be { value, unit: "PIXELS" | "PERCENT" }.');
  oneOf(value.unit, ['PIXELS', 'PERCENT'], 'letterSpacing.unit');
  finite(value.value, 'letterSpacing.value');
  return value.unit === 'PERCENT' ? { letterSpacingPercent: value.value } : { letterSpacing: value.value, letterSpacingPercent: undefined };
}

function lineHeightProps(value) {
  if (!isObject(value)) throw new TypeError('Expected lineHeight to be { unit: "AUTO" } or { value, unit: "PIXELS" | "PERCENT" }.');
  oneOf(value.unit, ['AUTO', 'PIXELS', 'PERCENT'], 'lineHeight.unit');
  if (value.unit === 'AUTO') return { lineHeight: null, lineHeightPercent: undefined };
  finite(value.value, 'lineHeight.value');
  return value.unit === 'PERCENT' ? { lineHeightPercent: value.value } : { lineHeight: value.value, lineHeightPercent: undefined };
}

function hyperlinkOf(text) {
  if (!text) return null;
  return text.charAt(0) === '#' ? { type: 'NODE', value: text.slice(1) } : { type: 'URL', value: text };
}

function hyperlinkText(value) {
  if (value === null) return undefined;
  if (!isObject(value) || (value.type !== 'URL' && value.type !== 'NODE') || typeof value.value !== 'string') throw new TypeError('Expected a hyperlink to be { type: "URL" | "NODE", value } or null.');
  return value.type === 'NODE' ? '#' + value.value : value.value;
}

/** An estimate of a text's size until the app measures it (after the plugin's next await). */
var measurer = null;
function estimateText(node) {
  var size = node.fontSize || 12;
  var lineHeight = node.lineHeight || (node.lineHeightPercent ? (size * node.lineHeightPercent) / 100 : size * 1.21);
  var lines = (node.characters || '').split('\n');
  var widthOf = function (text) { return text.length * size * 0.55; };
  try {
    if (!measurer && window.document && window.document.createElement) {
      var canvas = window.document.createElement('canvas');
      measurer = canvas.getContext ? canvas.getContext('2d') : null;
    }
    if (measurer) {
      measurer.font = (node.italic ? 'italic ' : '') + (node.fontWeight || 400) + ' ' + size + 'px "' + node.fontFamily + '", sans-serif';
      widthOf = function (text) { return measurer.measureText(text).width; };
    }
  } catch (e) {
    // The estimate stays rough.
  }
  var width = 0;
  lines.forEach(function (line) { width = Math.max(width, widthOf(line) + (node.letterSpacing || 0) * line.length); });
  return { width: Math.ceil(width), height: Math.ceil(lineHeight * lines.length) };
}

function setCharacters(id, text) {
  var node = S.nodes[id];
  var props = { characters: text };
  if (node.styleRanges && node.styleRanges.length) {
    // As in Figma, the whole text takes the style of its first character.
    var first = textStyles(node)[0] || {};
    Object.keys(first).forEach(function (key) {
      if (key === 'color') props.fills = [{ type: 'SOLID', color: first.color, opacity: 1, visible: true }];
      else if (key !== 'hyperlink' && key !== 'listType' && key !== 'indentLevel') props[key] = first[key];
    });
    props.styleRanges = [];
  }
  if (S.autoRename[id]) props.name = text.slice(0, 100) || 'Text';
  Object.assign(node, props);
  if (node.textAutoResize === 'WIDTH_AND_HEIGHT' || node.textAutoResize === 'HEIGHT') {
    var size = estimateText(node);
    if (node.textAutoResize === 'WIDTH_AND_HEIGHT') node.width = size.width;
    node.height = size.height;
  }
  setProps(id, props);
}

var TEXT_SEGMENT_FIELDS = {
  fontSize: function (style, node) { return style.fontSize !== undefined ? style.fontSize : node.fontSize; },
  fontName: function (style, node) { return fontName(style.fontFamily !== undefined ? style.fontFamily : node.fontFamily, style.fontWeight !== undefined ? style.fontWeight : node.fontWeight, style.italic !== undefined ? style.italic : node.italic); },
  fontWeight: function (style, node) { return style.fontWeight !== undefined ? style.fontWeight : node.fontWeight; },
  textDecoration: function (style, node) { return style.textDecoration !== undefined ? style.textDecoration : node.textDecoration; },
  textCase: function (style, node) { return node.textCase; },
  lineHeight: function (style, node) { return lineHeightOf(style, node); },
  letterSpacing: function (style, node) { return letterSpacingOf(style, node); },
  fills: function (style, node) { return style.color ? [toFigmaPaint({ type: 'SOLID', color: style.color, opacity: 1, visible: true })] : (node.fills || []).map(function (p) { return toFigmaPaint(p); }); },
  textStyleId: function (style, node) { return (node.styleRefs && node.styleRefs.text) || ''; },
  fillStyleId: function (style, node) { return style.color ? '' : (node.styleRefs && node.styleRefs.fills) || ''; },
  hyperlink: function (style) { return hyperlinkOf(style.hyperlink); },
  listOptions: function (style, node) { var t = style.listType !== undefined ? style.listType : node.listType; return { type: t === 'BULLETED' ? 'UNORDERED' : t === 'NUMBERED' ? 'ORDERED' : 'NONE' }; },
  indentation: function (style) { return style.indentLevel || 0; },
  textDecorationStyle: function (style, node) { return style.textDecorationStyle || node.textDecorationStyle || 'SOLID'; },
  textWrapStyle: function (style, node) { return node.textWrap || 'AUTO'; },
  leadingTrim: function (style, node) { return node.leadingTrim || 'NONE'; },
  openTypeFeatures: function (style, node) { return copy(style.fontFeatures || node.fontFeatures || {}); },
};

var RANGE_READERS = {
  fontSize: function (node) { return styleGetter(node, 'fontSize'); },
  fontName: function (node) { return function (style) { return TEXT_SEGMENT_FIELDS.fontName(style, node); }; },
  fontWeight: function (node) { return styleGetter(node, 'fontWeight'); },
  textDecoration: function (node) { return styleGetter(node, 'textDecoration'); },
  textCase: function (node) { return function () { return node.textCase; }; },
  textWrapStyle: function (node) { return function () { return node.textWrap || 'AUTO'; }; },
  letterSpacing: function (node) { return function (style) { return letterSpacingOf(style, node); }; },
  lineHeight: function (node) { return function (style) { return lineHeightOf(style, node); }; },
  fills: function (node) { return function (style) { return TEXT_SEGMENT_FIELDS.fills(style, node); }; },
  hyperlink: function () { return function (style) { return hyperlinkOf(style.hyperlink); }; },
  listOptions: function (node) { return function (style) { return TEXT_SEGMENT_FIELDS.listOptions(style, node); }; },
  indentation: function () { return function (style) { return style.indentLevel || 0; }; },
  textStyleId: function (node) { return function () { return (node.styleRefs && node.styleRefs.text) || ''; }; },
  fillStyleId: function (node) { return function (style) { return style.color ? '' : (node.styleRefs && node.styleRefs.fills) || ''; }; },
};

function rangeGetter(name) {
  return function (start, end) {
    var node = nodeOf(this);
    checkRange(node, start, end);
    var value = rangeValue(node, start, end, RANGE_READERS[name](node));
    return value === MIXED ? MIXED : freeze(copy(value));
  };
}

function rangeSetter(name, toPatch, needsFont) {
  return function (start, end, value) {
    var node = nodeOf(this);
    needWrite('setRange' + name.charAt(0).toUpperCase() + name.slice(1));
    checkRange(node, start, end);
    if (name === 'fontName') needFont(checkFontName(value, 'fontName'));
    else if (needsFont) needFonts(node, start, end);
    var patch = toPatch(value, node);
    if (patch.__layer) {
      var layer = patch.__layer;
      delete patch.__layer;
      setProps(this.__id, layer);
      return;
    }
    setRangeStyle(this.__id, start, end, patch);
  };
}

var TEXT_MEMBERS = {
  characters: {
    get: function () { return nodeOf(this).characters; },
    set: function (value) {
      var node = nodeOf(this);
      needWrite('characters');
      if (typeof value !== 'string') throw new TypeError('Expected characters to be a string, got ' + describeValue(value));
      needFonts(node);
      setCharacters(this.__id, value);
    },
  },
  hasMissingFont: { get: function () { nodeOf(this); return false; } },
  autoRename: {
    get: function () { nodeOf(this); return !!S.autoRename[this.__id]; },
    set: function (value) {
      nodeOf(this);
      if (value) S.autoRename[this.__id] = true;
      else delete S.autoRename[this.__id];
    },
  },
  fontName: {
    get: function () { var node = nodeOf(this); return node.characters.length ? rangeValue(node, 0, node.characters.length, RANGE_READERS.fontName(node)) : fontName(node.fontFamily, node.fontWeight, node.italic); },
    set: function (value) {
      var node = nodeOf(this);
      needWrite('fontName');
      checkFontName(value, 'fontName');
      needFont(value);
      var parsed = parseStyle(value.style);
      setProps(this.__id, wholeText(node, { fontFamily: value.family, fontWeight: parsed.weight, italic: parsed.italic }, ['fontFamily', 'fontWeight', 'italic']));
    },
  },
  fontWeight: { get: function () { var node = nodeOf(this); return node.characters.length ? rangeValue(node, 0, node.characters.length, RANGE_READERS.fontWeight(node)) : node.fontWeight; } },
  fontSize: {
    get: function () { var node = nodeOf(this); return node.characters.length ? rangeValue(node, 0, node.characters.length, RANGE_READERS.fontSize(node)) : node.fontSize; },
    set: function (value) {
      var node = nodeOf(this);
      needWrite('fontSize');
      finite(value, 'fontSize');
      if (value < 1) throw new RangeError('Expected fontSize to be at least 1, got ' + value);
      needFonts(node);
      setProps(this.__id, wholeText(node, { fontSize: value }, ['fontSize']));
    },
  },
  textAlignHorizontal: textMember('textAlignHorizontal', function (node) { return node.textAlign; }, function (value) { return { textAlign: oneOf(value, ['LEFT', 'CENTER', 'RIGHT', 'JUSTIFIED'], 'textAlignHorizontal') }; }),
  textAlignVertical: textMember('textAlignVertical', function (node) { return node.verticalAlign === 'MIDDLE' ? 'CENTER' : node.verticalAlign; }, function (value) { return { verticalAlign: oneOf(value, ['TOP', 'CENTER', 'BOTTOM'], 'textAlignVertical') === 'CENTER' ? 'MIDDLE' : value }; }),
  textAutoResize: textMember('textAutoResize', function (node) { return node.textTruncation === 'ENDING' && node.textAutoResize === 'NONE' ? 'TRUNCATE' : node.textAutoResize; }, function (value) {
    oneOf(value, ['NONE', 'WIDTH_AND_HEIGHT', 'HEIGHT', 'TRUNCATE'], 'textAutoResize');
    return value === 'TRUNCATE' ? { textAutoResize: 'NONE', textTruncation: 'ENDING' } : { textAutoResize: value };
  }),
  textTruncation: textMember('textTruncation', function (node) { return node.textTruncation === 'ENDING' ? 'ENDING' : 'DISABLED'; }, function (value) { return { textTruncation: oneOf(value, ['DISABLED', 'ENDING'], 'textTruncation') }; }),
  maxLines: textMember('maxLines', function (node) { return node.maxLines === undefined ? null : node.maxLines; }, function (value) { return { maxLines: value === null ? null : finite(value, 'maxLines') }; }),
  textCase: textMember('textCase', function (node) { return node.textCase; }, function (value) {
    if (value === 'SMALL_CAPS' || value === 'SMALL_CAPS_FORCED') throw unsupported('textCase "' + value + '"');
    return { textCase: oneOf(value, ['ORIGINAL', 'UPPER', 'LOWER', 'TITLE'], 'textCase') };
  }, true),
  textDecoration: textMember('textDecoration', function (node) { return node.characters.length ? rangeValue(node, 0, node.characters.length, RANGE_READERS.textDecoration(node)) : node.textDecoration; }, function (value, node) {
    return wholeText(node, { textDecoration: oneOf(value, ['NONE', 'UNDERLINE', 'STRIKETHROUGH'], 'textDecoration') }, ['textDecoration']);
  }, true),
  letterSpacing: textMember('letterSpacing', function (node) { return node.characters.length ? freeze(copy(rangeValue(node, 0, node.characters.length, RANGE_READERS.letterSpacing(node)))) : letterSpacingOf({}, node); }, function (value, node) {
    return wholeText(node, letterSpacingProps(value), ['letterSpacing', 'letterSpacingPercent']);
  }, true),
  lineHeight: textMember('lineHeight', function (node) { return node.characters.length ? freeze(copy(rangeValue(node, 0, node.characters.length, RANGE_READERS.lineHeight(node)))) : lineHeightOf({}, node); }, function (value, node) {
    return wholeText(node, lineHeightProps(value), ['lineHeight', 'lineHeightPercent']);
  }, true),
  paragraphSpacing: textMember('paragraphSpacing', function (node) { return node.paragraphSpacing || 0; }, function (value) { return { paragraphSpacing: nonNegative(value, 'paragraphSpacing') }; }, true),
  paragraphIndent: textMember('paragraphIndent', function (node) { return node.paragraphIndent || 0; }, function (value) { return { paragraphIndent: nonNegative(value, 'paragraphIndent') }; }, true),
  listSpacing: textMember('listSpacing', function (node) { return node.listSpacing || 0; }, function (value) { return { listSpacing: nonNegative(value, 'listSpacing') }; }, true),
  textWrapStyle: textMember('textWrapStyle', function (node) { return node.textWrap || 'AUTO'; }, function (value) { return { textWrap: oneOf(value, ['AUTO', 'BALANCE', 'PRETTY'], 'textWrapStyle') }; }, true),
  leadingTrim: textMember('leadingTrim', function (node) { return node.leadingTrim || 'NONE'; }, function (value) { return { leadingTrim: oneOf(value, ['NONE', 'CAP_HEIGHT'], 'leadingTrim') }; }, true),
  hangingPunctuation: textMember('hangingPunctuation', function (node) { return !!node.hangingPunctuation; }, function (value) { return { hangingPunctuation: bool(value, 'hangingPunctuation') }; }),
  hyperlink: {
    get: function () { var node = nodeOf(this); return node.characters.length ? rangeValue(node, 0, node.characters.length, RANGE_READERS.hyperlink(node)) : null; },
    set: function (value) {
      var node = nodeOf(this);
      needWrite('hyperlink');
      if (!node.characters.length) return;
      setRangeStyle(this.__id, 0, node.characters.length, { hyperlink: hyperlinkText(value) });
    },
  },
  textStyleId: styleRefMember('text', 'textStyleId'),
  setTextStyleIdAsync: function (styleId) {
    needFonts(nodeOf(this));
    this.textStyleId = styleId && typeof styleId === 'object' ? styleId.id : styleId;
    return Promise.resolve();
  },
  insertCharacters: function (start, characters, useStyle) {
    var node = nodeOf(this);
    needWrite('insertCharacters');
    if (typeof characters !== 'string') throw new TypeError('Expected characters to be a string.');
    if (typeof start !== 'number' || start < 0 || start > node.characters.length) throw new RangeError('Invalid start: ' + start);
    needFonts(node);
    var styles = textStyles(node);
    var source = useStyle === 'AFTER' ? styles[start] : styles[start - 1] || styles[start];
    var inserted = [];
    for (var i = 0; i < characters.length; i++) inserted.push(source || {});
    styles.splice.apply(styles, [start, 0].concat(inserted));
    var text = node.characters.slice(0, start) + characters + node.characters.slice(start);
    node.styleRanges = [];
    setCharacters(this.__id, text);
    setProps(this.__id, { styleRanges: packRanges(styles) });
  },
  deleteCharacters: function (start, end) {
    var node = nodeOf(this);
    needWrite('deleteCharacters');
    checkRange(node, start, end);
    needFonts(node);
    var styles = textStyles(node);
    styles.splice(start, end - start);
    var text = node.characters.slice(0, start) + node.characters.slice(end);
    node.styleRanges = [];
    setCharacters(this.__id, text);
    setProps(this.__id, { styleRanges: packRanges(styles) });
  },
  getRangeFontSize: rangeGetter('fontSize'),
  getRangeFontName: rangeGetter('fontName'),
  getRangeAllFontNames: function (start, end) {
    var node = nodeOf(this);
    checkRange(node, start, end);
    var seen = {};
    var out = [];
    textStyles(node).slice(start, end).forEach(function (style) {
      var name = TEXT_SEGMENT_FIELDS.fontName(style, node);
      var key = fontKey(name);
      if (!seen[key]) {
        seen[key] = true;
        out.push(name);
      }
    });
    return freeze(out);
  },
  getRangeFontWeight: rangeGetter('fontWeight'),
  getRangeTextDecoration: rangeGetter('textDecoration'),
  getRangeTextCase: rangeGetter('textCase'),
  getRangeTextWrapStyle: rangeGetter('textWrapStyle'),
  getRangeLetterSpacing: rangeGetter('letterSpacing'),
  getRangeLineHeight: rangeGetter('lineHeight'),
  getRangeFills: rangeGetter('fills'),
  getRangeHyperlink: rangeGetter('hyperlink'),
  getRangeListOptions: rangeGetter('listOptions'),
  getRangeIndentation: rangeGetter('indentation'),
  getRangeTextStyleId: rangeGetter('textStyleId'),
  getRangeFillStyleId: rangeGetter('fillStyleId'),
  setRangeFontSize: rangeSetter('fontSize', function (value) {
    finite(value, 'fontSize');
    if (value < 1) throw new RangeError('Expected fontSize to be at least 1, got ' + value);
    return { fontSize: value };
  }, true),
  setRangeFontName: rangeSetter('fontName', function (value) {
    var parsed = parseStyle(value.style);
    return { fontFamily: value.family, fontWeight: parsed.weight, italic: parsed.italic };
  }, true),
  setRangeTextDecoration: rangeSetter('textDecoration', function (value) { return { textDecoration: oneOf(value, ['NONE', 'UNDERLINE', 'STRIKETHROUGH'], 'textDecoration') }; }, true),
  setRangeTextWrapStyle: rangeSetter('textWrapStyle', function () { throw unsupported('setRangeTextWrapStyle (Evora sets how a whole text layer wraps: use textWrapStyle)'); }, true),
  setRangeTextCase: rangeSetter('textCase', function () { throw unsupported('setRangeTextCase (Evora sets the case of a whole text layer: use textCase)'); }, true),
  setRangeLetterSpacing: rangeSetter('letterSpacing', function (value) {
    var props = letterSpacingProps(value);
    return { letterSpacing: props.letterSpacing, letterSpacingPercent: props.letterSpacingPercent };
  }, true),
  setRangeLineHeight: rangeSetter('lineHeight', function (value) {
    var props = lineHeightProps(value);
    if (props.lineHeight === null) return { lineHeight: undefined, lineHeightPercent: undefined };
    return { lineHeight: props.lineHeight, lineHeightPercent: props.lineHeightPercent };
  }, true),
  setRangeFills: rangeSetter('fills', function (value) {
    var out = writePaints(value, 'fills');
    var solid = out.paints.filter(function (p) { return p.type === 'SOLID' && p.visible; }).pop();
    if (!solid && out.paints.length) throw unsupported('setRangeFills with a paint that is not a solid colour (Evora colours parts of a text with one solid colour)');
    return { color: solid ? solid.color : undefined };
  }, false),
  setRangeHyperlink: rangeSetter('hyperlink', function (value) { return { hyperlink: hyperlinkText(value) }; }, false),
  setRangeListOptions: rangeSetter('listOptions', function (value) {
    if (!isObject(value)) throw new TypeError('Expected listOptions to be { type: "ORDERED" | "UNORDERED" | "NONE" }.');
    oneOf(value.type, ['ORDERED', 'UNORDERED', 'NONE'], 'listOptions.type');
    return { listType: type === 'ORDERED' ? 'NUMBERED' : type === 'UNORDERED' ? 'BULLETED' : 'NONE' };
  }, true),
  setRangeIndentation: rangeSetter('indentation', function (value) { return { indentLevel: Math.max(0, Math.min(4, finite(value, 'indentation'))) }; }, true),
  setRangeTextStyleId: unsupportedFn('setRangeTextStyleId (Evora applies a text style to a whole layer: use textStyleId)'),
  setRangeTextStyleIdAsync: unsupportedFn('setRangeTextStyleIdAsync (Evora applies a text style to a whole layer: use textStyleId)'),
  setRangeFillStyleId: unsupportedFn('setRangeFillStyleId'),
  setRangeFillStyleIdAsync: unsupportedFn('setRangeFillStyleIdAsync'),
  getStyledTextSegments: function (fields, start, end) {
    var node = nodeOf(this);
    if (!Array.isArray(fields)) throw new TypeError('Expected the fields to be a list.');
    fields.forEach(function (field) { if (!TEXT_SEGMENT_FIELDS[field]) throw unsupported('getStyledTextSegments with the field "' + field + '"'); });
    var from = start === undefined ? 0 : start;
    var to = end === undefined ? node.characters.length : end;
    if (to > from) checkRange(node, from, to);
    var styles = textStyles(node);
    var out = [];
    var current = null;
    var currentKey = '';
    for (var i = from; i < to; i++) {
      var values = {};
      fields.forEach(function (field) { values[field] = TEXT_SEGMENT_FIELDS[field](styles[i], node); });
      var key = JSON.stringify(values);
      if (!current || key !== currentKey) {
        if (current) out.push(current);
        current = Object.assign({ characters: '', start: i, end: i }, values);
        currentKey = key;
      }
      current.characters += node.characters.charAt(i);
      current.end = i + 1;
    }
    if (current) out.push(current);
    return freeze(out);
  },
};

// ---- shapes

var ELLIPSE_MEMBERS = {
  arcData: {
    get: function () {
      var node = nodeOf(this);
      var start = ((node.arcStart || 0) * Math.PI) / 180;
      return freeze({ startingAngle: start, endingAngle: start + (((node.arcSweep === undefined ? 360 : node.arcSweep) * Math.PI) / 180), innerRadius: node.arcRatio || 0 });
    },
    set: function (value) {
      nodeOf(this);
      needWrite('arcData');
      if (!isObject(value)) throw new TypeError('Expected arcData to be { startingAngle, endingAngle, innerRadius }.');
      var start = (finite(value.startingAngle, 'arcData.startingAngle') * 180) / Math.PI;
      var sweep = ((finite(value.endingAngle, 'arcData.endingAngle') - value.startingAngle) * 180) / Math.PI;
      setProps(this.__id, { arcStart: clean(start), arcSweep: clean(Math.max(1, Math.min(360, sweep))), arcRatio: Math.max(0, Math.min(0.99, finite(value.innerRadius, 'arcData.innerRadius'))) });
    },
  },
};

var POLYGON_MEMBERS = {
  pointCount: plain('pointCount', function (value) {
    finite(value, 'pointCount');
    if (value < 3) throw new RangeError('Expected pointCount to be at least 3, got ' + value);
    return Math.round(value);
  }),
};

var STAR_MEMBERS = {
  innerRadius: plain('innerRadius', function (value) {
    finite(value, 'innerRadius');
    if (value < 0 || value > 1) throw new RangeError('Expected innerRadius to be from 0 to 1, got ' + value);
    return value;
  }),
};

function pathData(network) {
  var out = [];
  var at = null;
  (network.segments || []).forEach(function (seg) {
    var a = network.vertices[seg.start];
    var b = network.vertices[seg.end];
    if (!a || !b) return;
    if (at !== seg.start) out.push('M ' + clean(a.x) + ' ' + clean(a.y));
    var t1 = seg.tangentStart || { x: 0, y: 0 };
    var t2 = seg.tangentEnd || { x: 0, y: 0 };
    if (!t1.x && !t1.y && !t2.x && !t2.y) out.push('L ' + clean(b.x) + ' ' + clean(b.y));
    else out.push('C ' + clean(a.x + t1.x) + ' ' + clean(a.y + t1.y) + ' ' + clean(b.x + t2.x) + ' ' + clean(b.y + t2.y) + ' ' + clean(b.x) + ' ' + clean(b.y));
    at = seg.end;
  });
  return out.join(' ');
}

var VECTOR_MEMBERS = {
  vectorNetwork: {
    get: function () {
      var network = nodeOf(this).network || { vertices: [], segments: [] };
      return freeze({ vertices: copy(network.vertices), segments: copy(network.segments), regions: [] });
    },
    set: function (value) { this.setVectorNetworkAsync(value); },
  },
  setVectorNetworkAsync: function (value) {
    nodeOf(this);
    needWrite('vectorNetwork');
    if (!isObject(value) || !Array.isArray(value.vertices) || !Array.isArray(value.segments)) throw new TypeError('Expected a VectorNetwork { vertices, segments }.');
    var network = {
      vertices: value.vertices.map(function (v, i) {
        var out = { x: finite(v.x, 'vertices[' + i + '].x'), y: finite(v.y, 'vertices[' + i + '].y') };
        if (typeof v.cornerRadius === 'number') out.cornerRadius = v.cornerRadius;
        return out;
      }),
      segments: value.segments.map(function (s, i) {
        return { start: finite(s.start, 'segments[' + i + '].start'), end: finite(s.end, 'segments[' + i + '].end'), tangentStart: s.tangentStart ? { x: s.tangentStart.x, y: s.tangentStart.y } : { x: 0, y: 0 }, tangentEnd: s.tangentEnd ? { x: s.tangentEnd.x, y: s.tangentEnd.y } : { x: 0, y: 0 } };
      }),
    };
    setProps(this.__id, { network: network });
    return Promise.resolve();
  },
  vectorPaths: {
    get: function () {
      var node = nodeOf(this);
      return freeze([{ windingRule: node.windingRule || 'NONZERO', data: pathData(node.network || { vertices: [], segments: [] }) }]);
    },
    set: function (value) {
      nodeOf(this);
      needWrite('vectorPaths');
      if (!Array.isArray(value)) throw new TypeError('Expected vectorPaths to be a list of { windingRule, data }.');
      var paths = value.map(function (p, i) {
        if (!isObject(p) || typeof p.data !== 'string') throw new TypeError('Expected vectorPaths[' + i + '] to be { windingRule, data }.');
        return { windingRule: p.windingRule === 'EVENODD' ? 'EVENODD' : 'NONZERO', data: p.data };
      });
      push({ op: 'vectorPaths', id: this.__id, paths: paths });
    },
  },
  handleMirroring: { get: function () { return 'NONE'; }, set: function () { throw unsupported('handleMirroring'); } },
};

var BOOLEAN_MEMBERS = {
  booleanOperation: {
    get: function () { return nodeOf(this).operation; },
    set: function (value) {
      nodeOf(this);
      needWrite('booleanOperation');
      setProps(this.__id, { operation: oneOf(value, ['UNION', 'INTERSECT', 'SUBTRACT', 'EXCLUDE'], 'booleanOperation') });
    },
  },
};

// ---- components, sets and instances

function propOwnerOf(id) {
  var chain = [id].concat(ancestors(id));
  for (var i = 0; i < chain.length; i++) {
    var n = S.nodes[chain[i]];
    if (n && n.type === 'FRAME' && n.kind === 'COMPONENT') {
      var parent = S.nodes[n.parentId];
      return parent && parent.kind === 'COMPONENT_SET' ? parent.id : n.id;
    }
    if (n && n.type === 'FRAME' && n.kind === 'COMPONENT_SET') return n.id;
  }
  return null;
}

function setOfComponent(id) {
  var node = S.nodes[id];
  var parent = node && S.nodes[node.parentId];
  return parent && parent.kind === 'COMPONENT_SET' ? parent : null;
}

function variantOptions(setId) {
  var options = {};
  var order = [];
  kidsOf(setId).forEach(function (childId) {
    var values = S.nodes[childId].variantProps || {};
    Object.keys(values).forEach(function (name) {
      if (!options[name]) {
        options[name] = [];
        order.push(name);
      }
      if (options[name].indexOf(values[name]) < 0) options[name].push(values[name]);
    });
  });
  return order.map(function (name) { return { name: name, values: options[name] }; });
}

function propDefault(prop) {
  if (prop.defaultValue !== undefined) return prop.defaultValue;
  return prop.type === 'BOOLEAN' ? true : '';
}

function preferredValues(prop) {
  return (prop.preferred || []).filter(function (id) { return S.nodes[id]; }).map(function (id) {
    return { type: S.nodes[id].kind === 'COMPONENT_SET' ? 'COMPONENT_SET' : 'COMPONENT', key: id };
  });
}

function definitionsOf(ownerId) {
  var owner = S.nodes[ownerId];
  var out = {};
  if (owner.kind === 'COMPONENT_SET') {
    var first = kidsOf(ownerId)[0];
    variantOptions(ownerId).forEach(function (option) {
      out[option.name] = { type: 'VARIANT', defaultValue: (first && (S.nodes[first].variantProps || {})[option.name]) || option.values[0], variantOptions: option.values };
    });
  }
  (owner.componentProps || []).forEach(function (prop) {
    var def = { type: prop.type, defaultValue: propDefault(prop) };
    if (prop.type === 'INSTANCE_SWAP') def.preferredValues = preferredValues(prop);
    if (prop.description) def.description = prop.description;
    out[prop.name + '#' + prop.id] = def;
  });
  return out;
}

function propKey(ownerId, key) {
  var owner = S.nodes[ownerId];
  var propId = String(key).split('#').pop();
  var prop = (owner.componentProps || []).find(function (p) { return p.id === propId || p.name + '#' + p.id === key; });
  return prop || null;
}

function ownerFor(self, what) {
  var node = nodeOf(self);
  if (node.kind === 'COMPONENT' && setOfComponent(self.__id)) throw new Error('Cannot call ' + what + ' on a variant. Call it on its component set instead.');
  if (node.kind !== 'COMPONENT' && node.kind !== 'COMPONENT_SET') throw new Error(what + ' can only be called on a component or a component set.');
  needWrite(what);
  return self.__id;
}

var COMPONENT_OWNER_MEMBERS = {
  componentPropertyDefinitions: {
    get: function () {
      var node = nodeOf(this);
      if (node.kind === 'COMPONENT' && setOfComponent(this.__id)) throw new Error('Can only get definitions of a component set or non-variant component');
      return freeze(definitionsOf(this.__id));
    },
  },
  addComponentProperty: function (name, type, defaultValue, options) {
    var ownerId = ownerFor(this, 'addComponentProperty');
    if (typeof name !== 'string' || !name.trim()) throw new TypeError('A component property needs a name.');
    oneOf(type, ['BOOLEAN', 'TEXT', 'INSTANCE_SWAP', 'VARIANT', 'SLOT'], 'type');
    var owner = S.nodes[ownerId];
    if (type === 'VARIANT') {
      if (owner.kind !== 'COMPONENT_SET') throw new Error('VARIANT properties can only be added to a component set.');
      if (typeof defaultValue !== 'string') throw new TypeError('A VARIANT property needs its default value as a string.');
      kidsOf(ownerId).forEach(function (childId) {
        var child = S.nodes[childId];
        child.variantProps = Object.assign({}, child.variantProps || {});
        child.variantProps[name] = defaultValue;
      });
      push({ op: 'addVariantProp', owner: ownerId, name: name, defaultValue: defaultValue });
      return name;
    }
    if (type === 'BOOLEAN' && typeof defaultValue !== 'boolean') throw new TypeError('A BOOLEAN property needs a boolean default value.');
    if ((type === 'TEXT' || type === 'INSTANCE_SWAP') && typeof defaultValue !== 'string') throw new TypeError('A ' + type + ' property needs a string default value.');
    var propId = newId().slice(0, 8);
    var prop = { id: propId, name: name.trim(), type: type, defaultValue: defaultValue };
    var preferred = options && Array.isArray(options.preferredValues) ? options.preferredValues.map(function (v) { return v.key; }) : [];
    if (preferred.length) prop.preferred = preferred;
    owner.componentProps = (owner.componentProps || []).concat([prop]);
    push({ op: 'addProp', owner: ownerId, propId: propId, name: prop.name, type: type, defaultValue: defaultValue === undefined ? null : defaultValue, preferred: preferred });
    return prop.name + '#' + propId;
  },
  editComponentProperty: function (key, value) {
    var ownerId = ownerFor(this, 'editComponentProperty');
    var owner = S.nodes[ownerId];
    var changes = value || {};
    if (owner.kind === 'COMPONENT_SET' && !String(key).includes('#')) {
      var option = variantOptions(ownerId).find(function (o) { return o.name === key; });
      if (!option) throw new Error('There is no component property "' + key + '".');
      if (changes.name && changes.name !== key) {
        kidsOf(ownerId).forEach(function (childId) {
          var child = S.nodes[childId];
          var values = {};
          Object.keys(child.variantProps || {}).forEach(function (k) { values[k === key ? changes.name : k] = child.variantProps[k]; });
          child.variantProps = values;
        });
        push({ op: 'renameVariantProp', owner: ownerId, from: key, to: changes.name });
        return changes.name;
      }
      return key;
    }
    var prop = propKey(ownerId, key);
    if (!prop) throw new Error('There is no component property "' + key + '".');
    var next = Object.assign({}, prop);
    if (typeof changes.name === 'string' && changes.name.trim()) next.name = changes.name.trim();
    if (changes.defaultValue !== undefined) next.defaultValue = changes.defaultValue;
    if (Array.isArray(changes.preferredValues)) next.preferred = changes.preferredValues.map(function (v) { return v.key; });
    owner.componentProps = owner.componentProps.map(function (p) { return p.id === prop.id ? next : p; });
    push({ op: 'editProp', owner: ownerId, propId: prop.id, name: next.name, defaultValue: changes.defaultValue === undefined ? null : changes.defaultValue, preferred: Array.isArray(changes.preferredValues) ? next.preferred : null });
    return next.name + '#' + next.id;
  },
  deleteComponentProperty: function (key) {
    var ownerId = ownerFor(this, 'deleteComponentProperty');
    var owner = S.nodes[ownerId];
    if (owner.kind === 'COMPONENT_SET' && !String(key).includes('#')) {
      kidsOf(ownerId).forEach(function (childId) {
        var child = S.nodes[childId];
        child.variantProps = Object.assign({}, child.variantProps || {});
        delete child.variantProps[key];
      });
      push({ op: 'removeVariantProp', owner: ownerId, name: key });
      return;
    }
    var prop = propKey(ownerId, key);
    if (!prop) throw new Error('There is no component property "' + key + '".');
    owner.componentProps = owner.componentProps.filter(function (p) { return p.id !== prop.id; });
    push({ op: 'deleteProp', owner: ownerId, propId: prop.id });
  },
  description: {
    get: function () { return nodeOf(this).description || ''; },
    set: function (value) { nodeOf(this); needWrite('description'); setProps(this.__id, { description: String(value) }); },
  },
  descriptionMarkdown: {
    get: function () { return nodeOf(this).description || ''; },
    set: function (value) { nodeOf(this); needWrite('descriptionMarkdown'); setProps(this.__id, { description: String(value) }); },
  },
  documentationLinks: {
    get: function () { return freeze((nodeOf(this).docLinks || []).map(function (link) { return { uri: link.url }; })); },
    set: function (value) {
      nodeOf(this);
      needWrite('documentationLinks');
      if (!Array.isArray(value)) throw new TypeError('Expected documentationLinks to be a list of { uri }.');
      setProps(this.__id, { docLinks: value.map(function (link) { return { title: link.uri, url: String(link.uri) }; }) });
    },
  },
  key: { get: function () { return this.__id; } },
  remote: { get: function () { var page = S.nodes[pageOf(this.__id)]; return !!(page && page.library); } },
  getPublishStatusAsync: function () { return Promise.resolve(nodeOf(this).hiddenFromPublishing ? 'UNPUBLISHED' : 'CURRENT'); },
};

function instancesOf(componentId) {
  return Object.keys(S.nodes).filter(function (id) { return isInstanceNode(S.nodes[id]) && S.nodes[id].componentId === componentId; });
}

/** Makes an instance's layers here, as the app will (instances.ts), so a plugin can reach into it at once. */
function mirrorInto(instanceId, componentId, depth) {
  if (depth > 20) return;
  kidsIndex();
  var walkSource = function (sourceParent, targetParent) {
    kidsOf(sourceParent).forEach(function (sourceId) {
      var source = S.nodes[sourceId];
      var id = mirrorId(instanceId, sourceId);
      if (S.nodes[id]) return;
      var made = copy(source);
      made.id = id;
      made.parentId = targetParent;
      made.sourceId = sourceId;
      delete made.pluginData;
      S.nodes[id] = made;
      kidsOf(targetParent).push(id);
      if (isInstanceNode(source)) mirrorInto(id, source.componentId, depth + 1);
      else walkSource(sourceId, id);
    });
  };
  walkSource(componentId, instanceId);
}

/** An instance shows another component: its layers are made again here (the app keeps what was changed in it). */
function remirror(id, componentId) {
  descendants(id).forEach(function (child) {
    if (S.nodes[child]) {
      delete S.nodes[child];
      kidsIndex().delete(child);
    }
  });
  kidsIndex().set(id, []);
  S.nodes[id].componentId = componentId;
  mirrorInto(id, componentId, 0);
  Object.keys(S.nodes[id].propValues || {}).forEach(function (propId) {
    showPropValue(id, propId, null, S.nodes[id].propValues[propId]);
  });
}

/** What a component property's value shows in an instance's layers, here at once (the app does the same). */
function showPropValue(instanceId, propId, type, value) {
  descendants(instanceId).forEach(function (child) {
    var n = S.nodes[child];
    var refs = n && n.propRefs;
    if (!refs) return;
    if (refs.characters === propId && typeof value === 'string' && n.type === 'TEXT') n.characters = value;
    if (refs.visible === propId && typeof value === 'boolean') n.visible = value;
  });
}

function createInstanceLocal(componentId) {
  needWrite('createInstance');
  var component = S.nodes[componentId];
  var set = setOfComponent(componentId);
  var parentId = currentPageId();
  kidsIndex();
  var made = copy(component);
  var id = newId();
  ['description', 'componentProps', 'variantProps', 'pluginData', 'docLinks', 'hiddenFromPublishing'].forEach(function (key) { delete made[key]; });
  made.id = id;
  made.parentId = parentId;
  made.kind = 'INSTANCE';
  made.componentId = componentId;
  made.overrides = {};
  made.propValues = {};
  made.name = set ? set.name : component.name;
  var corner = apply(world(componentId), 0, 0);
  made.x = clean(corner.x + component.width + 40);
  made.y = clean(corner.y);
  made.rotation = 0;
  S.nodes[id] = made;
  attachLocal(id, parentId, undefined);
  mirrorInto(id, componentId, 0);
  push({ op: 'instance', id: id, componentId: componentId, parentId: parentId, index: kidsOf(parentId).indexOf(id), x: made.x, y: made.y });
  return wrap(id);
}

var COMPONENT_MEMBERS = {
  createInstance: function () {
    nodeOf(this);
    return createInstanceLocal(this.__id);
  },
  getInstancesAsync: function () { return Promise.resolve(instancesOf(this.__id).map(wrap)); },
  instances: { get: function () { return instancesOf(this.__id).map(wrap); } },
  variantProperties: {
    get: function () {
      var node = nodeOf(this);
      return setOfComponent(this.__id) ? freeze(copy(node.variantProps || {})) : null;
    },
  },
};

var COMPONENT_SET_MEMBERS = {
  defaultVariant: { get: function () { var first = kidsOf(this.__id)[0]; return first ? wrap(first) : null; } },
  variantGroupProperties: {
    get: function () {
      var out = {};
      variantOptions(this.__id).forEach(function (option) { out[option.name] = { values: option.values }; });
      return freeze(out);
    },
  },
};

function instanceProperties(id) {
  var node = S.nodes[id];
  var component = S.nodes[node.componentId];
  var out = {};
  if (!component) return out;
  var set = setOfComponent(component.id);
  if (set) {
    Object.keys(component.variantProps || {}).forEach(function (name) { out[name] = { type: 'VARIANT', value: component.variantProps[name] }; });
  }
  var owner = set || component;
  (owner.componentProps || []).forEach(function (prop) {
    var value = node.propValues && prop.id in node.propValues ? node.propValues[prop.id] : propDefault(prop);
    var entry = { type: prop.type, value: value };
    if (prop.type === 'INSTANCE_SWAP') entry.preferredValues = preferredValues(prop);
    out[prop.name + '#' + prop.id] = entry;
  });
  return out;
}

var INSTANCE_MEMBERS = {
  mainComponent: {
    get: function () { var node = nodeOf(this); return wrap(node.componentId); },
    set: function (component) { this.swapComponent(component); },
  },
  getMainComponentAsync: function () { var node = nodeOf(this); return Promise.resolve(wrap(node.componentId)); },
  swapComponent: function (component) {
    var node = nodeOf(this);
    needWrite('swapComponent');
    var componentId = idOf(component, 'a component');
    var target = S.nodes[componentId];
    if (!target || target.kind !== 'COMPONENT') throw new TypeError('Expected a component.');
    var id = this.__id;
    node.overrides = {};
    remirror(id, componentId);
    push({ op: 'swap', id: id, componentId: componentId });
  },
  componentProperties: { get: function () { nodeOf(this); return freeze(instanceProperties(this.__id)); } },
  setProperties: function (values) {
    var node = nodeOf(this);
    needWrite('setProperties');
    if (!isObject(values)) throw new TypeError('Expected the properties as an object of { name: value }.');
    var current = instanceProperties(this.__id);
    Object.keys(values).forEach(function (key) {
      var value = values[key];
      var entry = current[key];
      if (!entry) {
        var byName = Object.keys(current).find(function (k) { return k.split('#')[0] === key; });
        if (byName) entry = current[(key = byName)];
      }
      if (!entry) throw new Error('Could not find a component property with name: \'' + key + '\'');
      if (entry.type === 'VARIANT') {
        if (typeof value !== 'string') throw new TypeError('A VARIANT property\'s value is a string.');
        push({ op: 'instanceVariant', id: this.__id, name: key, value: value });
        var set = setOfComponent(node.componentId);
        var wanted = Object.assign({}, S.nodes[node.componentId].variantProps || {});
        wanted[key] = value;
        var match = set && kidsOf(set.id).find(function (childId) {
          var props = S.nodes[childId].variantProps || {};
          return Object.keys(wanted).every(function (name) { return props[name] === wanted[name]; });
        });
        if (!match) throw new Error('There is no variant with ' + key + '=' + value + '.');
        if (match !== node.componentId) remirror(this.__id, match);
        return;
      }
      if (entry.type === 'BOOLEAN' && typeof value !== 'boolean') throw new TypeError('A BOOLEAN property\'s value is true or false.');
      if (entry.type !== 'BOOLEAN' && typeof value !== 'string') throw new TypeError('A ' + entry.type + ' property\'s value is a string.');
      var propId = key.split('#').pop();
      node.propValues = Object.assign({}, node.propValues || {});
      node.propValues[propId] = value;
      showPropValue(this.__id, propId, entry.type, value);
      push({ op: 'instanceProp', id: this.__id, propId: propId, value: value });
    }, this);
  },
  detachInstance: function () {
    var node = nodeOf(this);
    needWrite('detachInstance');
    node.kind = 'FRAME';
    node.componentId = null;
    node.overrides = {};
    descendants(this.__id).forEach(function (child) {
      var n = S.nodes[child];
      if (n && n.sourceId && !inInstance(child)) n.sourceId = null;
    });
    push({ op: 'detach', id: this.__id });
    return wrap(this.__id);
  },
  resetOverrides: function () {
    nodeOf(this);
    needWrite('resetOverrides');
    push({ op: 'resetOverrides', id: this.__id });
  },
  removeOverrides: function () { this.resetOverrides(); },
  overrides: {
    get: function () {
      var node = nodeOf(this);
      var out = [];
      var self = this.__id;
      Object.keys(node.overrides || {}).forEach(function (sourceId) {
        var fields = Object.keys(node.overrides[sourceId]);
        var id = sourceId === node.componentId ? self : mirrorId(self, sourceId);
        if (fields.length) out.push({ id: id, overriddenFields: fields });
      });
      return freeze(out);
    },
  },
  exposedInstances: { get: function () { return []; } },
  isExposedInstance: { get: function () { return nodeOf(this).exposeProps === true; }, set: function () { throw unsupported('isExposedInstance'); } },
  scaleFactor: { get: function () { return 1; } },
};

// ---- pages and the document

function pageSelection(id) {
  return id === S.pageId ? S.selection.filter(function (sel) { return S.nodes[sel]; }) : [];
}

var PAGE_MEMBERS = {
  selection: {
    get: function () { nodeOf(this); return Object.freeze(pageSelection(this.__id).map(wrap)); },
    set: function (value) {
      nodeOf(this);
      if (!Array.isArray(value)) throw new TypeError('Expected the selection to be a list of nodes.');
      var page = this.__id;
      var ids = value.map(function (node) {
        var id = sceneId(node, 'a layer');
        if (pageOf(id) !== page) throw new Error('The node ' + id + ' is not on this page.');
        return id;
      });
      if (page !== S.pageId) return;
      S.selection = ids;
      push({ op: 'select', ids: ids });
    },
  },
  selectedTextRange: { get: function () { return null; }, set: function () { throw unsupported('selectedTextRange'); } },
  backgrounds: {
    get: function () { var node = nodeOf(this); return freeze([toFigmaPaint({ type: 'SOLID', color: node.backgroundColor, opacity: 1, visible: true })]); },
    set: function (value) {
      var node = nodeOf(this);
      needWrite('backgrounds');
      var out = writePaints(value, 'backgrounds');
      var solid = out.paints.filter(function (p) { return p.type === 'SOLID'; })[0];
      if (!solid) throw unsupported('A page background that is not a solid colour');
      node.backgroundColor = solid.color;
      push({ op: 'pageSet', id: this.__id, props: { backgroundColor: solid.color } });
    },
  },
  guides: {
    get: function () { return freeze((nodeOf(this).guides || []).map(function (g) { return { axis: g.axis, offset: g.position }; })); },
    set: function (value) {
      var node = nodeOf(this);
      needWrite('guides');
      if (!Array.isArray(value)) throw new TypeError('Expected guides to be a list of { axis, offset }.');
      node.guides = value.map(function (g, i) { return { axis: oneOf(g.axis, ['X', 'Y'], 'guides[' + i + '].axis'), position: finite(g.offset, 'guides[' + i + '].offset') }; });
      push({ op: 'pageSet', id: this.__id, props: { guides: node.guides } });
    },
  },
  flowStartingPoints: {
    get: function () { return freeze((nodeOf(this).flows || []).map(function (f) { return { nodeId: f.startId || f.nodeId || '', name: f.name }; })); },
    set: function () { throw unsupported('Setting flowStartingPoints'); },
  },
  prototypeBackgrounds: { get: function () { return freeze([]); } },
  isPageDivider: { get: function () { return false; } },
  loadAsync: function () { return Promise.resolve(); },
  exportSettings: { get: function () { return freeze(copy(nodeOf(this).exportSettings || [])); } },
  explicitVariableModes: VARIABLE_MEMBERS.explicitVariableModes,
  setExplicitVariableModeForCollection: VARIABLE_MEMBERS.setExplicitVariableModeForCollection,
  clearExplicitVariableModeForCollection: VARIABLE_MEMBERS.clearExplicitVariableModeForCollection,
  clone: unsupportedFn('Cloning a page'),
  on: function (type, callback) { onPage(this.__id, type, callback, false); },
  once: function (type, callback) { onPage(this.__id, type, callback, true); },
  off: function (type, callback) { offPage(this.__id, type, callback); },
};

var ROOT_MEMBERS_PAGES = {
  appendPage: function (page) { ROOT_MEMBERS_PAGES.insertPage(pageIds().length, page); },
  insertPage: function (index, page) {
    var id = idOf(page, 'a page');
    if (!S.nodes[id] || S.nodes[id].type !== 'PAGE') throw new TypeError('Only pages can be children of the document.');
    needWrite('insertChild');
    var list = kidsOf(null);
    var visible = pageIds();
    var target = visible[Math.max(0, Math.min(index, visible.length))];
    list.splice(list.indexOf(id), 1);
    var at = target === undefined || target === id ? list.length : list.indexOf(target);
    list.splice(at < 0 ? list.length : at, 0, id);
    push({ op: 'movePage', id: id, index: pageIds().indexOf(id) });
  },
};

var DOCUMENT_MEMBERS = {
  documentColorProfile: { get: function () { return 'SRGB'; } },
};

// ---- building the prototypes

var PROTOS = {};

function proto(type, groups) {
  var p = {};
  groups.forEach(function (group) { define(p, group); });
  PROTOS[type] = p;
  return p;
}

var LAYER = [BASE_MEMBERS, SCENE_MEMBERS];
var SHAPE = LAYER.concat([GEOMETRY_MEMBERS]);
var FRAMELIKE = SHAPE.concat([CHILDREN_MEMBERS, CORNER_MEMBERS, RECT_CORNER_MEMBERS, SIDES_MEMBERS, FRAME_MEMBERS]);

proto('FRAME', FRAMELIKE);
proto('COMPONENT', FRAMELIKE.concat([COMPONENT_OWNER_MEMBERS, COMPONENT_MEMBERS]));
proto('COMPONENT_SET', FRAMELIKE.concat([COMPONENT_OWNER_MEMBERS, COMPONENT_SET_MEMBERS]));
proto('INSTANCE', FRAMELIKE.concat([INSTANCE_MEMBERS]));
proto('SECTION', FRAMELIKE.concat([{ sectionContentsHidden: { get: function () { return false; }, set: function () { throw unsupported('sectionContentsHidden'); } } }]));
proto('GROUP', LAYER.concat([CHILDREN_MEMBERS]));
proto('BOOLEAN_OPERATION', SHAPE.concat([CHILDREN_MEMBERS, BOOLEAN_MEMBERS]));
proto('RECTANGLE', SHAPE.concat([CORNER_MEMBERS, RECT_CORNER_MEMBERS, SIDES_MEMBERS]));
proto('ELLIPSE', SHAPE.concat([ELLIPSE_MEMBERS]));
proto('LINE', SHAPE);
proto('POLYGON', SHAPE.concat([CORNER_MEMBERS, POLYGON_MEMBERS]));
proto('STAR', SHAPE.concat([CORNER_MEMBERS, POLYGON_MEMBERS, STAR_MEMBERS]));
proto('VECTOR', SHAPE.concat([CORNER_MEMBERS, VECTOR_MEMBERS]));
proto('TEXT', SHAPE.concat([TEXT_MEMBERS]));
proto('PAGE', [BASE_MEMBERS, CHILDREN_MEMBERS, PAGE_MEMBERS]);
proto('DOCUMENT', [BASE_MEMBERS, CHILDREN_MEMBERS, DOCUMENT_MEMBERS]);
// Figma has these on text and shapes too: a text's own stroke sides do not exist.
delete PROTOS.TEXT.strokeTopWeight;

var ROOT = Object.create(PROTOS.DOCUMENT);
Object.defineProperty(ROOT, '__id', { value: ROOT_ID });

// ------------------------------------------------------------------ styles

function styleObject(id) {
  // Animation styles are left out: Figma's are made of parts that Evora's do not have.
  if (!S.styles[id] || S.styles[id].type === 'MOTION') return null;
  return wrapStyle(id);
}

var styleWrappers = new Map();

function styleData(self) {
  var style = S.styles[self.id];
  if (!style) throw new Error('The style with id "' + self.id + '" does not exist');
  return style;
}

function setStyle(id, props) {
  var style = S.styles[id];
  if (style.remote) throw new Error('"' + style.name + '" comes from a library and can only be changed there.');
  needWrite('a style');
  Object.assign(style, props);
  push({ op: 'styleSet', id: id, props: copy(props) });
}

var STYLE_TYPES = { PAINT: 'PAINT', TEXT: 'TEXT', EFFECT: 'EFFECT', GRID: 'GRID' };

var STYLE_BASE = {
  type: { get: function () { return styleData(this).type; } },
  name: { get: function () { return styleData(this).name; }, set: function (value) { styleData(this); setStyle(this.id, { name: String(value) }); } },
  description: { get: function () { return styleData(this).description; }, set: function (value) { styleData(this); setStyle(this.id, { description: String(value) }); } },
  descriptionMarkdown: { get: function () { return styleData(this).description; }, set: function (value) { styleData(this); setStyle(this.id, { description: String(value) }); } },
  remote: { get: function () { return !!styleData(this).remote; } },
  key: { get: function () { return this.id; } },
  removed: { get: function () { return !S.styles[this.id]; } },
  documentationLinks: { get: function () { return []; } },
  remove: function () {
    var style = styleData(this);
    needWrite('remove');
    if (style.remote) throw new Error('"' + style.name + '" comes from a library and can only be removed there.');
    delete S.styles[this.id];
    push({ op: 'styleRemove', id: this.id });
  },
  getStyleConsumersAsync: function () {
    var id = this.id;
    var type = styleData(this).type;
    var out = [];
    Object.keys(S.nodes).forEach(function (nodeId) {
      var refs = S.nodes[nodeId].styleRefs || {};
      var fields = [];
      if (refs.fills === id) fields.push(type === 'PAINT' ? 'fillStyleId' : 'fills');
      if (refs.strokes === id) fields.push('strokeStyleId');
      if (refs.text === id) fields.push('textStyleId');
      if (refs.effects === id) fields.push('effectStyleId');
      if (refs.grids === id) fields.push('gridStyleId');
      if (fields.length) out.push({ node: wrap(nodeId), fields: fields });
    });
    return Promise.resolve(out);
  },
  getPublishStatusAsync: function () { return Promise.resolve(styleData(this).hiddenFromPublishing ? 'UNPUBLISHED' : 'CURRENT'); },
  getPluginData: function () { return ''; },
  setPluginData: unsupportedFn('Plugin data on styles'),
  getPluginDataKeys: function () { return []; },
  getSharedPluginData: function () { return ''; },
  setSharedPluginData: unsupportedFn('Shared plugin data on styles'),
  getSharedPluginDataKeys: function () { return []; },
  boundVariables: { get: function () { var out = {}; var b = styleData(this).boundVariables || {}; Object.keys(b).forEach(function (k) { out[k.replace(/^text\./, '')] = alias(b[k]); }); return freeze(out); } },
  setBoundVariable: function (field, variable) {
    var style = styleData(this);
    needWrite('setBoundVariable');
    var path = style.type === 'TEXT' ? 'text.' + field : field;
    var variableId = variableIdOf(variable);
    var bound = Object.assign({}, style.boundVariables || {});
    if (variableId === null) delete bound[path];
    else bound[path] = variableId;
    style.boundVariables = bound;
    push({ op: 'styleBind', id: this.id, path: path, variableId: variableId });
  },
};

var STYLE_MEMBERS = {
  PAINT: {
    paints: {
      get: function () {
        var style = styleData(this);
        var bound = style.boundVariables || {};
        return freeze(style.paints.map(function (p, i) { return toFigmaPaint(p, bound['paints.' + i]); }));
      },
      set: function (value) {
        styleData(this);
        var out = writePaints(value, 'paints');
        setStyle(this.id, { paints: out.paints });
        var id = this.id;
        Object.keys(out.bound).forEach(function (i) { push({ op: 'styleBind', id: id, path: 'paints.' + i, variableId: out.bound[i] }); });
      },
    },
  },
  EFFECT: {
    effects: {
      get: function () { return freeze(styleData(this).effects.map(function (e) { return toFigmaEffect(e, null, 0); })); },
      set: function (value) {
        styleData(this);
        if (!Array.isArray(value)) throw new TypeError('Expected effects to be a list.');
        setStyle(this.id, { effects: value.map(fromFigmaEffect) });
      },
    },
  },
  GRID: {
    layoutGrids: {
      get: function () { return freeze(styleData(this).grids.map(toFigmaGrid)); },
      set: function (value) {
        styleData(this);
        if (!Array.isArray(value)) throw new TypeError('Expected layoutGrids to be a list.');
        setStyle(this.id, { grids: value.map(fromFigmaGrid) });
      },
    },
  },
  TEXT: {
    fontName: {
      get: function () { var t = styleData(this).text; return freeze(fontName(t.fontFamily, t.fontWeight, t.italic)); },
      set: function (value) {
        var style = styleData(this);
        checkFontName(value, 'fontName');
        if (!S.loadedFonts[fontKey(value)]) throw new Error('Cannot use unloaded font "' + value.family + ' ' + value.style + '". Please call figma.loadFontAsync({ family: "' + value.family + '", style: "' + value.style + '" }) and await the returned promise first.');
        var parsed = parseStyle(value.style);
        setStyle(this.id, { text: Object.assign({}, style.text, { fontFamily: value.family, fontWeight: parsed.weight, italic: parsed.italic }) });
      },
    },
    fontSize: { get: function () { return styleData(this).text.fontSize; }, set: function (value) { var style = styleData(this); setStyle(this.id, { text: Object.assign({}, style.text, { fontSize: finite(value, 'fontSize') }) }); } },
    textDecoration: { get: function () { return styleData(this).text.textDecoration; }, set: function (value) { var style = styleData(this); setStyle(this.id, { text: Object.assign({}, style.text, { textDecoration: oneOf(value, ['NONE', 'UNDERLINE', 'STRIKETHROUGH'], 'textDecoration') }) }); } },
    textCase: { get: function () { return styleData(this).text.textCase; }, set: function (value) { var style = styleData(this); setStyle(this.id, { text: Object.assign({}, style.text, { textCase: oneOf(value, ['ORIGINAL', 'UPPER', 'LOWER', 'TITLE'], 'textCase') }) }); } },
    letterSpacing: {
      get: function () { return freeze({ value: styleData(this).text.letterSpacing, unit: 'PIXELS' }); },
      set: function (value) {
        var style = styleData(this);
        var props = letterSpacingProps(value);
        if (props.letterSpacingPercent !== undefined) props.letterSpacing = (props.letterSpacingPercent * style.text.fontSize) / 100;
        setStyle(this.id, { text: Object.assign({}, style.text, { letterSpacing: props.letterSpacing }) });
      },
    },
    lineHeight: {
      get: function () { var px = styleData(this).text.lineHeight; return freeze(px === null ? { unit: 'AUTO' } : { value: px, unit: 'PIXELS' }); },
      set: function (value) {
        var style = styleData(this);
        var props = lineHeightProps(value);
        var px = props.lineHeight === null ? null : props.lineHeightPercent !== undefined ? (props.lineHeightPercent * style.text.fontSize) / 100 : props.lineHeight;
        setStyle(this.id, { text: Object.assign({}, style.text, { lineHeight: px }) });
      },
    },
    paragraphSpacing: { get: function () { return styleData(this).text.paragraphSpacing || 0; }, set: function (value) { var style = styleData(this); setStyle(this.id, { text: Object.assign({}, style.text, { paragraphSpacing: nonNegative(value, 'paragraphSpacing') }) }); } },
    paragraphIndent: { get: function () { return 0; }, set: function () { throw unsupported('paragraphIndent on a text style'); } },
    listSpacing: { get: function () { return 0; }, set: function () { throw unsupported('listSpacing on a text style'); } },
    hangingPunctuation: { get: function () { return false; } },
    hangingList: { get: function () { return false; } },
    leadingTrim: { get: function () { return 'NONE'; } },
  },
};

var STYLE_PROTOS = {};
Object.keys(STYLE_TYPES).forEach(function (type) {
  var p = {};
  define(p, STYLE_BASE);
  define(p, STYLE_MEMBERS[type]);
  STYLE_PROTOS[type] = p;
});

function wrapStyle(id) {
  var existing = styleWrappers.get(id);
  if (existing) return existing;
  var made = Object.create(STYLE_PROTOS[S.styles[id].type]);
  Object.defineProperty(made, 'id', { value: id, enumerable: true });
  styleWrappers.set(id, made);
  return made;
}

function localStyles(type) {
  needRead('styles');
  return Object.keys(S.styles).filter(function (id) { return S.styles[id].type === type && !S.styles[id].remote; }).map(wrapStyle);
}

var BASE_TEXT_STYLE = { fontFamily: 'Inter', fontSize: 12, fontWeight: 400, italic: false, lineHeight: null, letterSpacing: 0, textDecoration: 'NONE', textCase: 'ORIGINAL', paragraphSpacing: 0 };

function createStyle(type) {
  needWrite('figma.create' + type.charAt(0) + type.slice(1).toLowerCase() + 'Style');
  var id = newId();
  var names = { PAINT: 'Paint', TEXT: 'Text', EFFECT: 'Effect', GRID: 'Grid' };
  S.styles[id] = { id: id, name: names[type], description: '', type: type, paints: [], text: copy(BASE_TEXT_STYLE), effects: [], grids: [], remote: null };
  push({ op: 'createStyle', id: id, type: type, name: names[type] });
  return wrapStyle(id);
}

// --------------------------------------------------------------- variables

var variableWrappers = new Map();
var collectionWrappers = new Map();

function variableData(self) {
  var variable = S.variables[self.id];
  if (!variable) throw new Error('The variable with id "' + self.id + '" does not exist');
  return variable;
}

function collectionData(self) {
  var collection = S.collections[self.id];
  if (!collection) throw new Error('The variable collection with id "' + self.id + '" does not exist');
  return collection;
}

var MOTION_EASINGS = { EASE_IN_OUT: 'EASE_IN_AND_OUT', EASE_IN_OUT_BACK: 'EASE_IN_AND_OUT_BACK', CUSTOM: 'CUSTOM_CUBIC_BEZIER' };

/** An easing as Figma's MotionEasing. A spring's bounce is what its damping leaves of the critical one. */
function toFigmaEasing(value) {
  var out = { type: MOTION_EASINGS[value.easing] || value.easing };
  if (value.easing === 'CUSTOM') {
    var b = value.bezier || [0.42, 0, 0.58, 1];
    out.easingFunctionCubicBezier = { x1: b[0], y1: b[1], x2: b[2], y2: b[3] };
  }
  if (value.easing === 'CUSTOM_SPRING') {
    var s = value.spring || { mass: 1, stiffness: 100, damping: 15 };
    out.easingFunctionSpring = { bounce: Math.min(1, Math.max(0, 1 - s.damping / (2 * Math.sqrt(s.stiffness * s.mass)))) };
  }
  return out;
}

function fromFigmaEasing(value) {
  if (!value || typeof value !== 'object') throw new TypeError('An EASING variable\'s value is an easing, such as { type: \'EASE_OUT\' }.');
  var type = oneOf(value.type, ['LINEAR', 'EASE_IN', 'EASE_OUT', 'EASE_IN_AND_OUT', 'EASE_IN_BACK', 'EASE_OUT_BACK', 'EASE_IN_AND_OUT_BACK', 'CUSTOM_CUBIC_BEZIER', 'GENTLE', 'QUICK', 'BOUNCY', 'SLOW', 'CUSTOM_SPRING'], 'type');
  var easing = Object.keys(MOTION_EASINGS).filter(function (key) { return MOTION_EASINGS[key] === value.type; })[0] || value.type;
  if (easing === 'CUSTOM') {
    var b = value.easingFunctionCubicBezier || {};
    return { easing: easing, bezier: [finite(b.x1, 'x1'), finite(b.y1, 'y1'), finite(b.x2, 'x2'), finite(b.y2, 'y2')] };
  }
  if (easing === 'CUSTOM_SPRING') {
    var bounce = finite((value.easingFunctionSpring || {}).bounce, 'bounce');
    return { easing: easing, spring: { mass: 1, stiffness: 100, damping: 20 * (1 - Math.min(1, Math.max(0, bounce))) } };
  }
  return { easing: easing };
}

function toFigmaValue(value, type) {
  if (value && typeof value === 'object' && typeof value.alias === 'string') return alias(value.alias);
  if (type === 'COLOR' && value && typeof value === 'object') return { r: value.r, g: value.g, b: value.b, a: value.a === undefined ? 1 : value.a };
  // Figma counts time in seconds.
  if (type === 'TIMING') return value / 1000;
  if (type === 'EASING' && value) return toFigmaEasing(value);
  return value;
}

function fromFigmaValue(value, type) {
  if (value && typeof value === 'object' && value.type === 'VARIABLE_ALIAS') {
    if (!S.variables[value.id]) throw new Error('There is no variable with the id "' + value.id + '" to alias.');
    return { alias: value.id };
  }
  if (type === 'COLOR') {
    var c = color(value, 'value', true);
    return { r: c.r, g: c.g, b: c.b, a: c.a };
  }
  if (type === 'FLOAT') return finite(value, 'value');
  if (type === 'TIMING') {
    if (finite(value, 'value') < 0) throw new TypeError('A TIMING variable\'s value is a number of seconds, not below 0.');
    return value * 1000;
  }
  if (type === 'EASING') return fromFigmaEasing(value);
  if (type === 'STRING') {
    if (typeof value !== 'string') throw new TypeError('A STRING variable\'s value is a string.');
    return value;
  }
  if (typeof value !== 'boolean') throw new TypeError('A BOOLEAN variable\'s value is true or false.');
  return value;
}

function setVariable(id, props) {
  var variable = S.variables[id];
  if (variable.remote) throw new Error('"' + variable.name + '" comes from a library and can only be changed there.');
  needWrite('a variable');
  Object.assign(variable, props);
  push({ op: 'variableSet', id: id, props: copy(props) });
}

var VARIABLE_PROTO = {};
define(VARIABLE_PROTO, {
  __variable: { get: function () { return true; } },
  name: { get: function () { return variableData(this).name; }, set: function (value) { variableData(this); setVariable(this.id, { name: String(value) }); } },
  description: { get: function () { return variableData(this).description; }, set: function (value) { variableData(this); setVariable(this.id, { description: String(value) }); } },
  resolvedType: { get: function () { return variableData(this).type; } },
  variableCollectionId: { get: function () { return variableData(this).collectionId; } },
  key: { get: function () { return this.id; } },
  remote: { get: function () { return !!variableData(this).remote; } },
  removed: { get: function () { return !S.variables[this.id]; } },
  hiddenFromPublishing: { get: function () { return !!variableData(this).hiddenFromPublishing; }, set: function (value) { variableData(this); setVariable(this.id, { hiddenFromPublishing: bool(value, 'hiddenFromPublishing') }); } },
  scopes: {
    get: function () { var s = variableData(this).scopes; return freeze(s.length ? copy(s) : ['ALL_SCOPES']); },
    set: function (value) {
      variableData(this);
      if (!Array.isArray(value)) throw new TypeError('Expected scopes to be a list.');
      setVariable(this.id, { scopes: value.indexOf('ALL_SCOPES') >= 0 ? [] : value.map(String) });
    },
  },
  codeSyntax: { get: function () { return freeze(copy(variableData(this).codeSyntax || {})); } },
  valuesByMode: {
    get: function () {
      var variable = variableData(this);
      var out = {};
      Object.keys(variable.valuesByMode).forEach(function (mode) { out[mode] = toFigmaValue(variable.valuesByMode[mode], variable.type); });
      return freeze(out);
    },
  },
  setValueForMode: function (modeId, value) {
    var variable = variableData(this);
    needWrite('setValueForMode');
    var collection = S.collections[variable.collectionId];
    if (!collection || !collection.modes.some(function (m) { return m.id === modeId; })) throw new Error('The variable\'s collection has no mode with the id "' + modeId + '".');
    var converted = fromFigmaValue(value, variable.type);
    if (converted.alias === this.id) throw new Error('A variable cannot be an alias of itself.');
    var values = Object.assign({}, variable.valuesByMode);
    values[modeId] = converted;
    variable.valuesByMode = values;
    push({ op: 'variableValue', id: this.id, modeId: modeId, value: converted });
  },
  setVariableCodeSyntax: function (platform, value) {
    var variable = variableData(this);
    oneOf(platform, ['WEB', 'ANDROID', 'iOS'], 'platform');
    var syntax = Object.assign({}, variable.codeSyntax || {});
    syntax[platform] = String(value);
    setVariable(this.id, { codeSyntax: syntax });
  },
  removeVariableCodeSyntax: function (platform) {
    var variable = variableData(this);
    var syntax = Object.assign({}, variable.codeSyntax || {});
    delete syntax[platform];
    setVariable(this.id, { codeSyntax: syntax });
  },
  resolveForConsumer: function (consumer) {
    var variable = variableData(this);
    var nodeId = idOf(consumer, 'a node');
    var modes = wrap(nodeId).resolvedVariableModes;
    var current = variable;
    for (var guard = 0; guard < 20; guard++) {
      var mode = modes[current.collectionId] || (S.collections[current.collectionId] && S.collections[current.collectionId].modes[0].id);
      var value = current.valuesByMode[mode];
      if (value && typeof value === 'object' && typeof value.alias === 'string' && S.variables[value.alias]) {
        current = S.variables[value.alias];
        continue;
      }
      return { value: toFigmaValue(value, current.type), resolvedType: current.type };
    }
    throw new Error('The variable\'s aliases go round in a circle.');
  },
  remove: function () {
    var variable = variableData(this);
    needWrite('remove');
    if (variable.remote) throw new Error('"' + variable.name + '" comes from a library and can only be removed there.');
    delete S.variables[this.id];
    push({ op: 'variableRemove', id: this.id });
  },
  getPluginData: function () { return ''; },
  setPluginData: unsupportedFn('Plugin data on variables'),
  getPluginDataKeys: function () { return []; },
  getSharedPluginData: function () { return ''; },
  setSharedPluginData: unsupportedFn('Shared plugin data on variables'),
  getSharedPluginDataKeys: function () { return []; },
});

function wrapVariable(id) {
  if (!S.variables[id]) return null;
  var existing = variableWrappers.get(id);
  if (existing) return existing;
  var made = Object.create(VARIABLE_PROTO);
  Object.defineProperty(made, 'id', { value: id, enumerable: true });
  variableWrappers.set(id, made);
  return made;
}

function setCollection(id, props) {
  var collection = S.collections[id];
  if (collection.remote) throw new Error('"' + collection.name + '" comes from a library and can only be changed there.');
  needWrite('a variable collection');
  Object.assign(collection, props);
  push({ op: 'collectionSet', id: id, props: copy(props) });
}

var COLLECTION_PROTO = {};
define(COLLECTION_PROTO, {
  name: { get: function () { return collectionData(this).name; }, set: function (value) { collectionData(this); setCollection(this.id, { name: String(value) }); } },
  modes: { get: function () { return freeze(collectionData(this).modes.map(function (m) { return { modeId: m.id, name: m.name }; })); } },
  defaultModeId: { get: function () { return collectionData(this).modes[0].id; } },
  variableIds: {
    get: function () {
      var id = this.id;
      collectionData(this);
      return freeze(Object.keys(S.variables).filter(function (v) { return S.variables[v].collectionId === id; }));
    },
  },
  remote: { get: function () { return !!collectionData(this).remote; } },
  key: { get: function () { return this.id; } },
  removed: { get: function () { return !S.collections[this.id]; } },
  isExtension: { get: function () { return !!collectionData(this).extends; } },
  hiddenFromPublishing: { get: function () { return !!collectionData(this).hiddenFromPublishing; }, set: function (value) { collectionData(this); setCollection(this.id, { hiddenFromPublishing: bool(value, 'hiddenFromPublishing') }); } },
  addMode: function (name) {
    var collection = collectionData(this);
    needWrite('addMode');
    if (collection.remote) throw new Error('"' + collection.name + '" comes from a library and can only be changed there.');
    var modeId = newId().slice(0, 10);
    var label = typeof name === 'string' && name ? name : 'Mode ' + (collection.modes.length + 1);
    var first = collection.modes[0].id;
    collection.modes = collection.modes.concat([{ id: modeId, name: label }]);
    var id = this.id;
    Object.keys(S.variables).forEach(function (v) {
      var variable = S.variables[v];
      if (variable.collectionId !== id) return;
      variable.valuesByMode = Object.assign({}, variable.valuesByMode);
      variable.valuesByMode[modeId] = copy(variable.valuesByMode[first]);
    });
    push({ op: 'modeAdd', id: this.id, modeId: modeId, name: label });
    return modeId;
  },
  renameMode: function (modeId, name) {
    var collection = collectionData(this);
    needWrite('renameMode');
    if (!collection.modes.some(function (m) { return m.id === modeId; })) throw new Error('There is no mode with the id "' + modeId + '".');
    collection.modes = collection.modes.map(function (m) { return m.id === modeId ? { id: m.id, name: String(name) } : m; });
    push({ op: 'modeRename', id: this.id, modeId: modeId, name: String(name) });
  },
  removeMode: function (modeId) {
    var collection = collectionData(this);
    needWrite('removeMode');
    if (collection.modes.length <= 1) throw new Error('A collection keeps at least one mode.');
    collection.modes = collection.modes.filter(function (m) { return m.id !== modeId; });
    push({ op: 'modeRemove', id: this.id, modeId: modeId });
  },
  remove: function () {
    var collection = collectionData(this);
    needWrite('remove');
    if (collection.remote) throw new Error('"' + collection.name + '" comes from a library and can only be removed there.');
    var id = this.id;
    Object.keys(S.variables).forEach(function (v) { if (S.variables[v].collectionId === id) delete S.variables[v]; });
    delete S.collections[id];
    push({ op: 'collectionRemove', id: id });
  },
  getPluginData: function () { return ''; },
  setPluginData: unsupportedFn('Plugin data on variable collections'),
  getPluginDataKeys: function () { return []; },
  getSharedPluginData: function () { return ''; },
  setSharedPluginData: unsupportedFn('Shared plugin data on variable collections'),
  getSharedPluginDataKeys: function () { return []; },
});

function wrapCollection(id) {
  if (!S.collections[id]) return null;
  var existing = collectionWrappers.get(id);
  if (existing) return existing;
  var made = Object.create(COLLECTION_PROTO);
  Object.defineProperty(made, 'id', { value: id, enumerable: true });
  collectionWrappers.set(id, made);
  return made;
}

var DEFAULT_VALUES = { COLOR: { r: 0, g: 0, b: 0, a: 1 }, FLOAT: 0, STRING: '', BOOLEAN: false, EASING: { easing: 'EASE_IN_OUT' }, TIMING: 300 };

var variables = {
  getVariableById: function (id) { needRead('figma.variables'); return wrapVariable(id); },
  getVariableByIdAsync: function (id) { needRead('figma.variables'); return Promise.resolve(wrapVariable(id)); },
  getVariableCollectionById: function (id) { needRead('figma.variables'); return wrapCollection(id); },
  getVariableCollectionByIdAsync: function (id) { needRead('figma.variables'); return Promise.resolve(wrapCollection(id)); },
  getLocalVariables: function (type) {
    needRead('figma.variables');
    return Object.keys(S.variables).filter(function (id) { var v = S.variables[id]; return !v.remote && (!type || v.type === type); }).map(wrapVariable);
  },
  getLocalVariablesAsync: function (type) { return Promise.resolve(variables.getLocalVariables(type)); },
  getLocalVariableCollections: function () {
    needRead('figma.variables');
    return Object.keys(S.collections).filter(function (id) { return !S.collections[id].remote; }).map(wrapCollection);
  },
  getLocalVariableCollectionsAsync: function () { return Promise.resolve(variables.getLocalVariableCollections()); },
  createVariableCollection: function (name) {
    needWrite('figma.variables.createVariableCollection');
    var id = newId();
    var modeId = newId().slice(0, 10);
    var label = typeof name === 'string' && name ? name : 'Collection';
    S.collections[id] = { id: id, name: label, modes: [{ id: modeId, name: 'Mode 1' }], remote: null };
    push({ op: 'collection', id: id, name: label, modeId: modeId });
    return wrapCollection(id);
  },
  createVariable: function (name, collection, resolvedType) {
    needWrite('figma.variables.createVariable');
    var collectionId = typeof collection === 'string' ? collection : collection && collection.id;
    var target = S.collections[collectionId];
    if (!target) throw new Error('There is no variable collection with the id "' + collectionId + '".');
    if (target.remote) throw new Error('"' + target.name + '" comes from a library: variables are added to it there.');
    oneOf(resolvedType, ['COLOR', 'FLOAT', 'STRING', 'BOOLEAN', 'EASING', 'TIMING'], 'resolvedType');
    if (typeof name !== 'string' || !name.trim()) throw new TypeError('A variable needs a name.');
    var id = newId();
    var values = {};
    target.modes.forEach(function (mode) { values[mode.id] = copy(DEFAULT_VALUES[resolvedType]); });
    S.variables[id] = { id: id, name: name, description: '', collectionId: collectionId, type: resolvedType, scopes: [], valuesByMode: values, remote: null };
    push({ op: 'variable', id: id, collectionId: collectionId, name: name, type: resolvedType });
    return wrapVariable(id);
  },
  createVariableAlias: function (variable) { return alias(variableIdOf(variable)); },
  createVariableAliasByIdAsync: function (id) { return Promise.resolve(alias(id)); },
  setBoundVariableForPaint: function (paint, field, variable) {
    if (field !== 'color') throw new Error('Only a paint\'s "color" can be bound to a variable.');
    if (!isObject(paint) || paint.type !== 'SOLID') throw new Error('Only a SOLID paint\'s colour can be bound to a variable.');
    var out = copy(paint);
    var id = variable === null ? null : variableIdOf(variable);
    if (id === null) delete out.boundVariables;
    else {
      out.boundVariables = { color: alias(id) };
      var v = S.variables[id];
      if (v && v.type === 'COLOR') {
        var mode = S.collections[v.collectionId] && S.collections[v.collectionId].modes[0].id;
        var value = v.valuesByMode[mode];
        if (value && typeof value === 'object' && typeof value.r === 'number') out.color = { r: value.r, g: value.g, b: value.b };
      }
    }
    return out;
  },
  setBoundVariableForEffect: function (effect, field, variable) {
    if (field !== 'color') throw unsupported('Binding an effect\'s "' + field + '" to a variable');
    var out = copy(effect);
    var id = variable === null ? null : variableIdOf(variable);
    if (id === null) delete out.boundVariables;
    else out.boundVariables = { color: alias(id) };
    return out;
  },
  setBoundVariableForLayoutGrid: unsupportedFn('figma.variables.setBoundVariableForLayoutGrid'),
  importVariableByKeyAsync: unsupportedFn('figma.variables.importVariableByKeyAsync (libraries are added in Evora\'s Assets panel)'),
  extendLibraryCollectionByKeyAsync: unsupportedFn('figma.variables.extendLibraryCollectionByKeyAsync'),
};

// ------------------------------------------------------------------- events

var handlers = {};
var pageHandlers = {};
var KNOWN_EVENTS = ['selectionchange', 'currentpagechange', 'documentchange', 'close', 'run', 'stylechange', 'drop', 'timerstart', 'timerstop', 'timerpause', 'timerresume', 'timeradjust', 'timerdone', 'textreview', 'slidesviewchange', 'canvasviewchange'];

function on(type, callback, once) {
  if (typeof callback !== 'function') throw new TypeError('figma.on needs a function.');
  if (KNOWN_EVENTS.indexOf(type) < 0) throw new Error('Unknown event "' + type + '". The events are: ' + KNOWN_EVENTS.join(', ') + '.');
  if (type === 'drop' || type === 'textreview' || type.indexOf('timer') === 0 || type === 'slidesviewchange' || type === 'canvasviewchange') throw unsupported('The "' + type + '" event');
  if ((type === 'selectionchange' || type === 'currentpagechange' || type === 'documentchange' || type === 'stylechange') && !S.canRead) needRead('the "' + type + '" event');
  if (type === 'close' && !closeListening) {
    closeListening = true;
    evora.on('close', function () { emit('close'); });
  }
  (handlers[type] = handlers[type] || []).push({ fn: callback, once: once });
}

var closeListening = false;

function off(type, callback) {
  if (!handlers[type]) return;
  handlers[type] = handlers[type].filter(function (h) { return h.fn !== callback; });
}

function emit(type, data) {
  var list = (handlers[type] || []).slice();
  handlers[type] = (handlers[type] || []).filter(function (h) { return !h.once; });
  list.forEach(function (h) {
    try {
      var result = h.fn(data);
      if (result && typeof result.then === 'function') result.then(undefined, report);
    } catch (error) {
      report(error);
    }
  });
}

function onPage(pageId, type, callback, once) {
  if (type !== 'nodechange') throw new Error('Unknown page event "' + type + '". Pages have the "nodechange" event.');
  if (typeof callback !== 'function') throw new TypeError('page.on needs a function.');
  (pageHandlers[pageId] = pageHandlers[pageId] || []).push({ fn: callback, once: once });
}

function offPage(pageId, type, callback) {
  pageHandlers[pageId] = (pageHandlers[pageId] || []).filter(function (h) { return h.fn !== callback; });
}

/** Takes changes from the app into the copy, and tells the plugin of them. */
function applySync(data) {
  var changes = [];
  var styleChanges = [];
  var structural = false;
  if (data.nodes) {
    Object.keys(data.nodes).forEach(function (id) {
      var next = data.nodes[id];
      var before = S.nodes[id];
      if (next === null) {
        if (!before) return;
        changes.push({ type: 'DELETE', id: id, pageId: pageOf(id), removed: before });
        delete S.nodes[id];
        structural = true;
        return;
      }
      if (!before || before.parentId !== next.parentId || before.order !== next.order) structural = true;
      var properties = [];
      if (before) Object.keys(next).forEach(function (key) { if (JSON.stringify(before[key]) !== JSON.stringify(next[key])) properties.push(key); });
      S.nodes[id] = next;
      if (!before || properties.length) changes.push({ type: before ? 'PROPERTY_CHANGE' : 'CREATE', id: id, properties: properties });
    });
  }
  if (structural) S.kids = null;
  ['styles', 'variables', 'variableCollections'].forEach(function (table) {
    var target = table === 'variableCollections' ? S.collections : S[table];
    var given = data.tables && data.tables[table];
    if (!given) return;
    Object.keys(given).forEach(function (id) {
      var had = !!target[id];
      if (given[id] === null) delete target[id];
      else target[id] = given[id];
      if (table === 'styles') styleChanges.push({ type: given[id] === null ? 'STYLE_DELETE' : had ? 'STYLE_PROPERTY_CHANGE' : 'STYLE_CREATE', id: id, style: given[id] === null ? null : wrapStyle(id), properties: [] });
    });
  });
  if (data.assets) Object.assign(S.assets, data.assets);
  if (typeof data.readOnly === 'boolean') S.readOnly = data.readOnly;
  if (data.viewport) S.viewport = data.viewport;
  var pageChanged = data.pageId && data.pageId !== S.pageId;
  if (pageChanged) S.pageId = data.pageId;
  var selectionChanged = false;
  if (data.selection) {
    selectionChanged = JSON.stringify(data.selection) !== JSON.stringify(S.selection);
    S.selection = data.selection;
  }
  S.selection = S.selection.filter(function (id) { return S.nodes[id]; });
  if (pageChanged) emit('currentpagechange');
  if (selectionChanged) emit('selectionchange');
  if (changes.length || styleChanges.length) {
    var origin = data.origin === 'LOCAL' ? 'LOCAL' : 'REMOTE';
    var documentChanges = changes.map(function (change) {
      var out = { type: change.type, id: change.id, origin: origin, node: change.type === 'DELETE' ? removedNode(change.id, change.removed) : wrap(change.id) };
      if (change.type === 'PROPERTY_CHANGE') out.properties = change.properties.map(propertyName);
      return out;
    }).concat(styleChanges.map(function (change) { return Object.assign({ origin: origin }, change); }));
    emit('documentchange', { documentChanges: documentChanges });
    if (styleChanges.length) emit('stylechange', { styleChanges: styleChanges });
    var byPage = {};
    changes.forEach(function (change) {
      var page = change.type === 'DELETE' ? change.pageId : pageOf(change.id);
      if (!page || !pageHandlers[page]) return;
      (byPage[page] = byPage[page] || []).push({ type: change.type, id: change.id, origin: origin, node: change.type === 'DELETE' ? removedNode(change.id, change.removed) : wrap(change.id), properties: change.type === 'PROPERTY_CHANGE' ? change.properties.map(propertyName) : undefined });
    });
    Object.keys(byPage).forEach(function (page) {
      var list = pageHandlers[page].slice();
      pageHandlers[page] = pageHandlers[page].filter(function (h) { return !h.once; });
      list.forEach(function (h) {
        try { h.fn({ nodeChanges: byPage[page] }); } catch (error) { report(error); }
      });
    });
  }
}

var PROPERTY_NAMES = { textWrap: 'textWrapStyle', textAlign: 'textAlignHorizontal', verticalAlign: 'textAlignVertical', styleRanges: 'characters', network: 'vectorNetwork', cornerRadii: 'cornerRadius', fontFamily: 'fontName', fontWeight: 'fontName', italic: 'fontName', layoutSizingHorizontal: 'layoutSizingHorizontal', variantProps: 'variantProperties', componentProps: 'componentPropertyDefinitions', propValues: 'componentProperties', styleRefs: 'fillStyleId', order: 'parent', parentId: 'parent', overflow: 'overflowDirection' };

function propertyName(key) {
  return PROPERTY_NAMES[key] || key;
}

function removedNode(id, data) {
  var made = removedWrappers.get(id);
  if (made) return made;
  made = { id: id, type: data ? figmaType(data) : 'FRAME', removed: true, name: data ? data.name : '' };
  removedWrappers.set(id, made);
  return made;
}

// --------------------------------------------------------- the plugin's window

var uiState = { shown: false, visible: false };
var uiHandlers = [];
var messageListening = false;

function listenForMessages() {
  if (messageListening) return;
  messageListening = true;
  evora.on('message', function (message) {
    var props = { origin: 'null' };
    if (typeof ui.onmessage === 'function') {
      try { ui.onmessage(message, props); } catch (error) { report(error); }
    }
    var list = uiHandlers.slice();
    uiHandlers = uiHandlers.filter(function (h) { return !h.once; });
    list.forEach(function (h) {
      try { h.fn(message, props); } catch (error) { report(error); }
    });
  });
}

var ui = {
  onmessage: undefined,
  on: function (type, callback) {
    if (type !== 'message') throw new Error('figma.ui has the "message" event only.');
    listenForMessages();
    uiHandlers.push({ fn: callback, once: false });
  },
  once: function (type, callback) {
    if (type !== 'message') throw new Error('figma.ui has the "message" event only.');
    listenForMessages();
    uiHandlers.push({ fn: callback, once: true });
  },
  off: function (type, callback) { uiHandlers = uiHandlers.filter(function (h) { return h.fn !== callback; }); },
  postMessage: function (message) {
    if (!uiState.shown) throw new Error('figma.ui.postMessage: the plugin has no window. Call figma.showUI first.');
    evora.ui.postMessage(message).then(undefined, report);
  },
  resize: function (width, height) {
    finite(width, 'width');
    finite(height, 'height');
    evora.ui.resize(width, height).then(undefined, report);
  },
  reposition: function () { /* Evora's plugin windows are placed by the person who drags them. */ },
  getPosition: function () { throw unsupported('figma.ui.getPosition'); },
  close: function () {
    uiState.shown = false;
    evora.ui.close().then(undefined, report);
  },
  show: function () {
    if (!uiState.shown) throw new Error('figma.ui.show: call figma.showUI first.');
    host.call('figma.uiVisible', [true]).then(undefined, report);
  },
  hide: function () {
    if (!uiState.shown) return;
    host.call('figma.uiVisible', [false]).then(undefined, report);
  },
};

function showUI(html, options) {
  if (config.permissions.indexOf('ui') < 0) throw new Error(config.pluginName + ' does not have the "ui" permission, which figma.showUI needs.');
  if (typeof html !== 'string') throw new TypeError('figma.showUI needs the HTML of the window (usually __html__).');
  var o = options || {};
  uiState.shown = true;
  listenForMessages();
  var size = { width: typeof o.width === 'number' ? o.width : 100, height: typeof o.height === 'number' ? o.height : 100 };
  host.call('figma.showUI', [html === config.uiHtml ? null : html, { width: size.width, height: size.height, title: typeof o.title === 'string' ? o.title : config.pluginName, visible: o.visible !== false, themeColors: o.themeColors === true }]).then(undefined, report);
}

// ----------------------------------------------------------- parameters

var parameterHandlers = [];

var parameters = {
  on: function (type, callback) {
    if (type !== 'input') throw new Error('figma.parameters has the "input" event only.');
    if (typeof callback !== 'function') throw new TypeError('figma.parameters.on needs a function.');
    parameterHandlers.push({ fn: callback, once: false });
  },
  once: function (type, callback) {
    if (type !== 'input') throw new Error('figma.parameters has the "input" event only.');
    parameterHandlers.push({ fn: callback, once: true });
  },
  off: function (type, callback) { parameterHandlers = parameterHandlers.filter(function (h) { return h.fn !== callback; }); },
};

/** The app asks for suggestions while the person types a parameter (Plugins ▸ a command with parameters). */
function suggest(key, query, given) {
  return new Promise(function (resolve) {
    var done = false;
    var finish = function (value) {
      if (!done) {
        done = true;
        resolve(value);
      }
    };
    var result = {
      setSuggestions: function (list) {
        if (!Array.isArray(list)) throw new TypeError('setSuggestions needs a list.');
        finish({
          suggestions: list.slice(0, 500).map(function (item) {
            if (typeof item === 'string') return { name: item, data: item };
            return { name: String(item.name), data: item.data === undefined ? item.name : copy(item.data) };
          }),
        });
      },
      setError: function (message) { finish({ suggestions: [], error: String(message) }); },
      setLoadingMessage: function () { /* The app shows that it is waiting. */ },
    };
    var list = parameterHandlers.slice();
    parameterHandlers = parameterHandlers.filter(function (h) { return !h.once; });
    if (list.length === 0) {
      finish({ suggestions: [], freeform: true });
      return;
    }
    list.forEach(function (h) {
      try {
        h.fn({ key: key, query: query, parameters: given || {}, result: result });
      } catch (error) {
        report(error);
        finish({ suggestions: [], error: error instanceof Error ? error.message : String(error) });
      }
    });
  });
}

// ------------------------------------------------------------------- util

var NAMED_COLORS = { black: '000000', white: 'ffffff', red: 'ff0000', green: '008000', lime: '00ff00', blue: '0000ff', yellow: 'ffff00', cyan: '00ffff', aqua: '00ffff', magenta: 'ff00ff', fuchsia: 'ff00ff', gray: '808080', grey: '808080', silver: 'c0c0c0', maroon: '800000', olive: '808000', purple: '800080', teal: '008080', navy: '000080', orange: 'ffa500', pink: 'ffc0cb', transparent: '00000000' };

function hueToRgb(h, s, l) {
  var f = function (n) {
    var k = (n + h / 30) % 12;
    var a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return { r: f(0), g: f(8), b: f(4) };
}

function parseColor(value) {
  if (isObject(value)) return { r: finite(value.r, 'r'), g: finite(value.g, 'g'), b: finite(value.b, 'b'), a: value.a === undefined ? 1 : finite(value.a, 'a') };
  if (typeof value !== 'string') throw new TypeError('Expected a colour: a CSS colour string or { r, g, b }.');
  var text = value.trim().toLowerCase();
  if (NAMED_COLORS[text]) text = '#' + NAMED_COLORS[text];
  var hex = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text);
  if (hex) {
    var h = hex[1];
    if (h.length <= 4) h = h.split('').map(function (c) { return c + c; }).join('');
    return { r: parseInt(h.slice(0, 2), 16) / 255, g: parseInt(h.slice(2, 4), 16) / 255, b: parseInt(h.slice(4, 6), 16) / 255, a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 };
  }
  var fn = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(text);
  if (fn) {
    var parts = fn[2].split(/[\s,/]+/).filter(Boolean);
    var num = function (part, scale) { return part.slice(-1) === '%' ? parseFloat(part) / 100 : parseFloat(part) / scale; };
    var alpha = parts[3] === undefined ? 1 : num(parts[3], 1);
    if (fn[1].charAt(0) === 'r') return { r: num(parts[0], 255), g: num(parts[1], 255), b: num(parts[2], 255), a: alpha };
    var rgb = hueToRgb(parseFloat(parts[0]) % 360, num(parts[1], 100), num(parts[2], 100));
    return { r: rgb.r, g: rgb.g, b: rgb.b, a: alpha };
  }
  throw new Error('Invalid color format: ' + value);
}

var util = {
  rgb: function (value) { var c = parseColor(value); return { r: c.r, g: c.g, b: c.b }; },
  rgba: function (value) { return parseColor(value); },
  solidPaint: function (value, overrides) {
    var c = parseColor(value);
    return Object.assign({ type: 'SOLID', color: { r: c.r, g: c.g, b: c.b }, opacity: c.a, visible: true, blendMode: 'NORMAL' }, overrides || {});
  },
  normalizeMarkdown: function (markdown) { return String(markdown); },
};

var BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64Encode(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length; i += 3) {
    var n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
    out += BASE64[(n >> 18) & 63] + BASE64[(n >> 12) & 63] + (i + 1 < bytes.length ? BASE64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? BASE64[n & 63] : '=');
  }
  return out;
}

function base64Decode(text) {
  var clean64 = String(text).replace(/[^A-Za-z0-9+/]/g, '');
  var out = new Uint8Array(Math.floor((clean64.length * 3) / 4));
  var o = 0;
  for (var i = 0; i < clean64.length; i += 4) {
    var n = (BASE64.indexOf(clean64[i]) << 18) | (BASE64.indexOf(clean64[i + 1]) << 12) | ((BASE64.indexOf(clean64[i + 2]) & 63) << 6) | (BASE64.indexOf(clean64[i + 3]) & 63);
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length && clean64[i + 2]) out[o++] = (n >> 8) & 255;
    if (o < out.length && clean64[i + 3]) out[o++] = n & 255;
  }
  return out.slice(0, o);
}

// ------------------------------------------------------------------ images

var imageWrappers = new Map();

function wrapImage(hash) {
  var existing = imageWrappers.get(hash);
  if (existing) return existing;
  var made = {
    hash: hash,
    getBytesAsync: function () {
      return flush().then(function () { return evora.getImageBytes(S.imageAlias[hash] || hash); });
    },
    getSizeAsync: function () {
      return flush().then(function () { return host.call('figma.imageSize', [S.imageAlias[hash] || hash]); });
    },
  };
  imageWrappers.set(hash, made);
  return made;
}

function createImage(data) {
  needWrite('figma.createImage');
  if (!(data instanceof Uint8Array)) throw new TypeError('figma.createImage needs the image file\'s bytes (a Uint8Array).');
  var hash = 'pending-' + newId() + newId();
  push({ op: 'image', hash: hash, bytes: data });
  return wrapImage(hash);
}

// ------------------------------------------------------- combining layers

function nodeList(nodes, what) {
  if (!Array.isArray(nodes) || nodes.length === 0) throw new TypeError(what + ' needs a non-empty list of nodes.');
  return nodes.map(function (node) { return sceneId(node, 'a layer'); });
}

function parentArg(parent, fallbackId) {
  if (parent === undefined || parent === null) return S.nodes[fallbackId].parentId;
  var id = idOf(parent, 'a parent');
  if (id === ROOT_ID) throw new TypeError('Layers go in a page, frame or group, not in the document.');
  return id;
}

/** Moves layers into a parent keeping where they are on the page (as Figma's group and boolean operations do). */
function gather(ids, parentId) {
  ids.forEach(function (id) {
    if (S.nodes[id].parentId === parentId) return;
    var absolute = world(id);
    detachLocal(id);
    attachLocal(id, parentId, undefined);
    var place = placeBy(id, mul(inv(world(containerOf(id))), absolute));
    Object.assign(S.nodes[id], place);
    push({ op: 'move', id: id, parentId: parentId, index: kidsOf(parentId).indexOf(id), props: place });
  });
}

/** A new layer around others (a group, boolean operation, flattened vector): made here, its box round theirs. */
function wrapAround(type, ids, parentId, index, extra) {
  var top = 0;
  ids.forEach(function (id) { top = Math.max(top, kidsOf(parentId).indexOf(id)); });
  var parentWorld = world(parentId);
  var box = null;
  ids.forEach(function (id) {
    var b = bounds(mul(inv(parentWorld), world(id)), S.nodes[id].width, S.nodes[id].height);
    box = box ? { x: Math.min(box.x, b.x), y: Math.min(box.y, b.y), r: Math.max(box.r, b.x + b.width), b: Math.max(box.b, b.y + b.height) } : { x: b.x, y: b.y, r: b.x + b.width, b: b.y + b.height };
  });
  kidsIndex();
  var id = newId();
  var node = template(type);
  Object.assign(node, copy(FIGMA_DEFAULTS[type] || {}), extra || {}, { id: id, parentId: parentId, order: '', x: box.x, y: box.y, width: clean(box.r - box.x), height: clean(box.b - box.y), rotation: 0 });
  S.nodes[id] = node;
  var position = index === undefined || index === null ? top + 1 - ids.filter(function (other) { return kidsOf(parentId).indexOf(other) <= top; }).length : index;
  ids.forEach(function (child) { detachLocal(child); });
  attachLocal(id, parentId, Math.max(0, Math.min(position, kidsOf(parentId).length)));
  if (type !== 'VECTOR') {
    ids.forEach(function (child) {
      var n = S.nodes[child];
      n.x = clean(n.x - box.x);
      n.y = clean(n.y - box.y);
      attachLocal(child, id, undefined);
    });
  } else {
    ids.forEach(function (child) { removeLocal(child); });
  }
  return id;
}

function groupLocal(nodes, parent, index) {
  needWrite('figma.group');
  var ids = nodeList(nodes, 'figma.group');
  var parentId = parentArg(parent, ids[0]);
  checkParent(parentId);
  gather(ids, parentId);
  var id = wrapAround('GROUP', ids, parentId, index);
  push({ op: 'group', id: id, ids: ids, parentId: parentId, index: kidsOf(parentId).indexOf(id) });
  return wrap(id);
}

function booleanLocal(operation, nodes, parent, index) {
  needWrite('figma.' + operation.toLowerCase());
  var ids = nodeList(nodes, 'figma.' + operation.toLowerCase());
  var parentId = parentArg(parent, ids[0]);
  checkParent(parentId);
  gather(ids, parentId);
  var id = wrapAround('BOOLEAN_OPERATION', ids, parentId, index, { operation: operation, name: operation.charAt(0) + operation.slice(1).toLowerCase() });
  push({ op: 'boolean', id: id, ids: ids, operation: operation, parentId: parentId, index: kidsOf(parentId).indexOf(id) });
  return wrap(id);
}

// ----------------------------------------------------------------- figma

function pageWrapper(id) {
  return wrap(id);
}

var viewport = {};
define(viewport, {
  center: {
    get: function () { var v = S.viewport; return freeze({ x: clean(v.x + v.width / 2 / v.zoom), y: clean(v.y + v.height / 2 / v.zoom) }); },
    set: function (value) {
      var v = S.viewport;
      finite(value.x, 'center.x');
      finite(value.y, 'center.y');
      v.x = value.x - v.width / 2 / v.zoom;
      v.y = value.y - v.height / 2 / v.zoom;
      host.call('figma.viewport', [{ x: v.x, y: v.y, zoom: v.zoom }]).then(undefined, report);
    },
  },
  zoom: {
    get: function () { return S.viewport.zoom; },
    set: function (value) {
      var v = S.viewport;
      finite(value, 'zoom');
      if (value <= 0) throw new RangeError('Expected zoom to be more than 0.');
      var cx = v.x + v.width / 2 / v.zoom;
      var cy = v.y + v.height / 2 / v.zoom;
      v.zoom = value;
      v.x = cx - v.width / 2 / value;
      v.y = cy - v.height / 2 / value;
      host.call('figma.viewport', [{ x: v.x, y: v.y, zoom: v.zoom }]).then(undefined, report);
    },
  },
  bounds: {
    get: function () { var v = S.viewport; return freeze({ x: clean(v.x), y: clean(v.y), width: clean(v.width / v.zoom), height: clean(v.height / v.zoom) }); },
  },
  scrollAndZoomIntoView: function (nodes) {
    var ids = nodeList(nodes, 'figma.viewport.scrollAndZoomIntoView');
    flush().then(function () { return host.call('figma.scrollIntoView', [ids]); }).then(undefined, report);
  },
});

function getNode(id) {
  needRead('figma.getNodeById');
  if (id === ROOT_ID) return ROOT;
  return wrap(id);
}

var figma = {
  apiVersion: '1.0.0',
  command: config.figmaCommand === undefined ? '' : config.figmaCommand,
  pluginId: config.pluginId,
  editorType: 'figma',
  mode: 'default',
  fileKey: undefined,
  skipInvisibleInstanceChildren: false,
  mixed: MIXED,
  ui: ui,
  util: util,
  viewport: viewport,
  variables: variables,
  parameters: parameters,
  clientStorage: {
    getAsync: function (key) { return evora.clientStorage.getAsync(key).then(function (value) { return value === null ? undefined : value; }); },
    setAsync: function (key, value) { return evora.clientStorage.setAsync(key, value === undefined ? null : value); },
    deleteAsync: function (key) { return evora.clientStorage.deleteAsync(key); },
    keysAsync: function () { return evora.clientStorage.keysAsync(); },
  },
  on: function (type, callback) { on(type, callback, false); },
  once: function (type, callback) { on(type, callback, true); },
  off: off,
  showUI: showUI,
  closePlugin: function (message) {
    if (S.closed) return;
    var text = message === undefined ? null : String(message);
    flush().then(function () {
      S.closed = true;
      return evora.closePlugin(text);
    }).then(undefined, report);
  },
  notify: function (message, options) {
    var o = options || {};
    var timeout = o.timeout === Infinity ? 60000 : typeof o.timeout === 'number' ? o.timeout : 3000;
    evora.notify(String(message), { error: o.error === true, timeout: timeout }).then(undefined, report);
    var handle = {
      cancel: function () {
        if (typeof o.onDequeue === 'function') {
          try { o.onDequeue('dequeue'); } catch (error) { report(error); }
        }
      },
    };
    if (typeof o.onDequeue === 'function') setTimeout(function () { try { o.onDequeue('timeout'); } catch (error) { report(error); } }, timeout);
    return handle;
  },
  commitUndo: function () {
    flush();
    S.undoNext = true;
  },
  triggerUndo: function () {
    flush().then(function () { return host.call('figma.undo', []); }).then(undefined, report);
  },
  saveVersionHistoryAsync: function (title) {
    return flush().then(function () { return host.call('figma.saveVersion', [String(title || '')]); });
  },
  openExternal: function (url) { host.call('figma.openExternal', [String(url)]).then(undefined, report); },
  getSelectionColors: function () {
    needRead('figma.getSelectionColors');
    var paints = [];
    var seen = {};
    var visit = function (id) {
      var n = S.nodes[id];
      (n.fills || []).concat(n.strokes || []).forEach(function (p) {
        if (p.type !== 'SOLID') return;
        var key = JSON.stringify(p.color) + p.opacity;
        if (!seen[key]) {
          seen[key] = true;
          paints.push(toFigmaPaint(p));
        }
      });
      kidsOf(id).forEach(visit);
    };
    pageSelection(S.pageId).forEach(visit);
    return { paints: freeze(paints), styles: [] };
  },
  base64Encode: base64Encode,
  base64Decode: base64Decode,
  createImage: createImage,
  createImageAsync: function (src) {
    if (typeof fetch !== 'function') return Promise.reject(unsupported('figma.createImageAsync without fetch'));
    return fetch(src).then(function (response) {
      if (!response.ok) throw new Error('figma.createImageAsync could not fetch ' + src + ' (' + response.status + ').');
      return response.arrayBuffer();
    }).then(function (buffer) { return createImage(new Uint8Array(buffer)); });
  },
  getImageByHash: function (hash) {
    if (typeof hash !== 'string') return null;
    return S.assets[hash] || S.imageAlias[hash] || hash.indexOf('pending-') === 0 ? wrapImage(hash) : null;
  },
  loadFontAsync: function (name) {
    checkFontName(name, 'fontName');
    return host.call('figma.loadFont', [{ family: name.family, style: name.style }]).then(function () {
      S.loadedFonts[fontKey(name)] = true;
    });
  },
  listAvailableFontsAsync: function () { return host.call('figma.fonts', []); },
  hasMissingFont: false,
  loadAllPagesAsync: function () { return Promise.resolve(); },
  getNodeById: getNode,
  getNodeByIdAsync: function (id) { try { return Promise.resolve(getNode(id)); } catch (error) { return Promise.reject(error); } },
  getStyleById: function (id) { needRead('figma.getStyleById'); return styleObject(id); },
  getStyleByIdAsync: function (id) { needRead('figma.getStyleByIdAsync'); return Promise.resolve(styleObject(id)); },
  getLocalPaintStyles: function () { return localStyles('PAINT'); },
  getLocalTextStyles: function () { return localStyles('TEXT'); },
  getLocalEffectStyles: function () { return localStyles('EFFECT'); },
  getLocalGridStyles: function () { return localStyles('GRID'); },
  getLocalPaintStylesAsync: function () { return Promise.resolve(localStyles('PAINT')); },
  getLocalTextStylesAsync: function () { return Promise.resolve(localStyles('TEXT')); },
  getLocalEffectStylesAsync: function () { return Promise.resolve(localStyles('EFFECT')); },
  getLocalGridStylesAsync: function () { return Promise.resolve(localStyles('GRID')); },
  createPaintStyle: function () { return createStyle('PAINT'); },
  createTextStyle: function () { return createStyle('TEXT'); },
  createEffectStyle: function () { return createStyle('EFFECT'); },
  createGridStyle: function () { return createStyle('GRID'); },
  moveLocalPaintStyleAfter: unsupportedFn('figma.moveLocalPaintStyleAfter'),
  moveLocalTextStyleAfter: unsupportedFn('figma.moveLocalTextStyleAfter'),
  moveLocalEffectStyleAfter: unsupportedFn('figma.moveLocalEffectStyleAfter'),
  moveLocalGridStyleAfter: unsupportedFn('figma.moveLocalGridStyleAfter'),
  importComponentByKeyAsync: unsupportedFn('figma.importComponentByKeyAsync (libraries are added in Evora\'s Assets panel)'),
  importComponentSetByKeyAsync: unsupportedFn('figma.importComponentSetByKeyAsync (libraries are added in Evora\'s Assets panel)'),
  importStyleByKeyAsync: unsupportedFn('figma.importStyleByKeyAsync (libraries are added in Evora\'s Assets panel)'),
  setCurrentPageAsync: function (page) {
    var id = idOf(page, 'a page');
    if (!S.nodes[id] || S.nodes[id].type !== 'PAGE') throw new TypeError('Expected a page.');
    S.pageId = id;
    push({ op: 'setPage', id: id });
    return flush().then(function () { emit('currentpagechange'); });
  },
  createRectangle: function () { return wrap(createLocal('RECTANGLE', currentPageId())); },
  createEllipse: function () { return wrap(createLocal('ELLIPSE', currentPageId())); },
  createLine: function () { return wrap(createLocal('LINE', currentPageId())); },
  createPolygon: function () { return wrap(createLocal('POLYGON', currentPageId())); },
  createStar: function () { return wrap(createLocal('STAR', currentPageId())); },
  createVector: function () { return wrap(createLocal('VECTOR', currentPageId(), undefined, { width: 0, height: 0 })); },
  createText: function () {
    var id = createLocal('TEXT', currentPageId());
    S.autoRename[id] = true;
    return wrap(id);
  },
  createFrame: function () { return wrap(createLocal('FRAME', currentPageId())); },
  createComponent: function () { return wrap(createLocal('FRAME', currentPageId(), undefined, { name: 'Component 1' }, 'COMPONENT')); },
  createSection: function () { return wrap(createLocal('FRAME', currentPageId(), undefined, { name: 'Section', fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 }, opacity: 1, visible: true }], clipsContent: false }, 'SECTION')); },
  createPage: function () {
    needWrite('figma.createPage');
    var id = newId();
    kidsIndex();
    var page = template('PAGE');
    page.id = id;
    page.name = 'Page ' + (pageIds().length + 1);
    page.order = '';
    page.parentId = null;
    S.nodes[id] = page;
    kidsOf(null).push(id);
    push({ op: 'createPage', id: id, name: page.name, index: pageIds().length - 1 });
    return wrap(id);
  },
  createComponentFromNode: function (node) {
    var id = sceneId(node, 'a layer');
    needWrite('figma.createComponentFromNode');
    var target = S.nodes[id];
    if (inInstance(id) || propOwnerOf(id)) throw new Error('Cannot create a component from a node inside a component or an instance.');
    if (target.type === 'FRAME' && target.kind === 'FRAME') {
      target.kind = 'COMPONENT';
      push({ op: 'componentFromNode', id: id, made: id });
      return wrap(id);
    }
    var parentId = target.parentId;
    var made = wrapAround('FRAME', [id], parentId, kidsOf(parentId).indexOf(id), { name: target.name, fills: [], clipsContent: false, kind: 'COMPONENT' });
    push({ op: 'componentFromNode', id: id, made: made });
    return wrap(made);
  },
  combineAsVariants: function (nodes, parent, index) {
    needWrite('figma.combineAsVariants');
    var ids = nodeList(nodes, 'figma.combineAsVariants');
    ids.forEach(function (id) {
      if (S.nodes[id].kind !== 'COMPONENT') throw new TypeError('figma.combineAsVariants takes components only.');
      if (setOfComponent(id)) throw new Error('A component that is already a variant cannot be combined again.');
    });
    var parentId = parentArg(parent, ids[0]);
    checkParent(parentId);
    gather(ids, parentId);
    var setId = wrapAround('FRAME', ids, parentId, index, { name: S.nodes[ids[0]].name, fills: [], clipsContent: false, kind: 'COMPONENT_SET', componentProps: [] });
    ids.forEach(function (id) {
      var values = {};
      S.nodes[id].name.split(',').forEach(function (part) {
        var pair = part.split('=');
        if (pair.length === 2 && pair[0].trim()) values[pair[0].trim()] = pair[1].trim();
      });
      if (!Object.keys(values).length) values.Property = S.nodes[id].name;
      S.nodes[id].variantProps = values;
    });
    push({ op: 'combine', id: setId, ids: ids, parentId: parentId, index: kidsOf(parentId).indexOf(setId) });
    return wrap(setId);
  },
  createNodeFromSvg: function (svg) {
    needWrite('figma.createNodeFromSvg');
    if (typeof svg !== 'string') throw new TypeError('figma.createNodeFromSvg needs the SVG as text.');
    var w = /<svg[^>]*\swidth="([\d.]+)/.exec(svg);
    var h = /<svg[^>]*\sheight="([\d.]+)/.exec(svg);
    var id = createLocal('FRAME', currentPageId(), undefined, { name: 'SVG', fills: [], width: w ? Number(w[1]) : 100, height: h ? Number(h[1]) : 100 });
    S.queue.pop();
    push({ op: 'svg', id: id, svg: svg, parentId: S.pageId, index: kidsOf(S.pageId).indexOf(id) });
    return wrap(id);
  },
  createNodeFromJSXAsync: unsupportedFn('figma.createNodeFromJSXAsync'),
  createBooleanOperation: function () { throw unsupported('figma.createBooleanOperation (use figma.union, figma.subtract, figma.intersect or figma.exclude)'); },
  createSlice: unsupportedFn('figma.createSlice'),
  createTable: unsupportedFn('figma.createTable'),
  createSticky: unsupportedFn('figma.createSticky (FigJam)'),
  createShapeWithText: unsupportedFn('figma.createShapeWithText (FigJam)'),
  createConnector: unsupportedFn('figma.createConnector (FigJam)'),
  createCodeBlock: unsupportedFn('figma.createCodeBlock (FigJam)'),
  createGif: unsupportedFn('figma.createGif'),
  createVideoAsync: unsupportedFn('figma.createVideoAsync'),
  createLinkPreviewAsync: unsupportedFn('figma.createLinkPreviewAsync'),
  createSlide: unsupportedFn('figma.createSlide (Figma Slides)'),
  group: groupLocal,
  ungroup: function (node) {
    var id = sceneId(node, 'a group');
    needWrite('figma.ungroup');
    var group = S.nodes[id];
    if (group.type !== 'GROUP' && group.type !== 'FRAME') throw new TypeError('figma.ungroup takes a group or a frame.');
    if (inInstance(id)) throw new Error('Cannot ungroup a layer inside of an instance.');
    var parentId = group.parentId;
    var at = kidsOf(parentId).indexOf(id);
    var children = kidsOf(id).slice();
    children.forEach(function (child, i) {
      var absolute = world(child);
      detachLocal(child);
      attachLocal(child, parentId, at + i);
      Object.assign(S.nodes[child], placeBy(child, mul(inv(world(containerOf(child))), absolute)));
    });
    removeLocal(id);
    push({ op: 'ungroup', id: id });
    return children.map(wrap);
  },
  flatten: function (nodes, parent, index) {
    needWrite('figma.flatten');
    var ids = nodeList(nodes, 'figma.flatten');
    var parentId = parentArg(parent, ids[0]);
    checkParent(parentId);
    gather(ids, parentId);
    var id = wrapAround('VECTOR', ids, parentId, index, { network: { vertices: [], segments: [] } });
    push({ op: 'flatten', id: id, ids: ids, parentId: parentId, index: kidsOf(parentId).indexOf(id) });
    return wrap(id);
  },
  union: function (nodes, parent, index) { return booleanLocal('UNION', nodes, parent, index); },
  subtract: function (nodes, parent, index) { return booleanLocal('SUBTRACT', nodes, parent, index); },
  intersect: function (nodes, parent, index) { return booleanLocal('INTERSECT', nodes, parent, index); },
  exclude: function (nodes, parent, index) { return booleanLocal('EXCLUDE', nodes, parent, index); },
  teamLibrary: undefined,
  payments: undefined,
  codegen: undefined,
  textreview: undefined,
  timer: undefined,
  annotations: undefined,
  constants: undefined,
  devResources: undefined,
  vscode: undefined,
};

['teamLibrary', 'payments', 'codegen', 'textreview', 'timer', 'annotations', 'constants', 'devResources', 'vscode'].forEach(function (name) {
  Object.defineProperty(figma, name, { get: function () { throw unsupported('figma.' + name); }, enumerable: false, configurable: true });
});

Object.defineProperty(figma, 'root', { get: function () { needRead('figma.root'); return ROOT; }, enumerable: true });
Object.defineProperty(figma, 'currentPage', {
  get: function () { return pageWrapper(currentPageId()); },
  set: function (page) { figma.setCurrentPageAsync(page); },
  enumerable: true,
});
Object.defineProperty(figma, 'currentUser', {
  get: function () {
    if ((config.figmaPermissions || []).indexOf('currentuser') < 0) throw new Error('figma.currentUser needs the "currentuser" permission in the plugin\'s manifest.');
    return S.user;
  },
  enumerable: true,
});
Object.defineProperty(figma, 'activeUsers', {
  get: function () {
    if ((config.figmaPermissions || []).indexOf('activeusers') < 0) throw new Error('figma.activeUsers needs the "activeusers" permission in the plugin\'s manifest.');
    return S.user ? [Object.assign({ position: null, viewport: viewport.bounds, selection: S.selection.slice() }, S.user)] : [];
  },
  enumerable: true,
});

// ----------------------------------------------------- starting and talking

host.onEvent(function (name, data) {
  if (name !== 'figma.sync') return false;
  if (S.inFlight > 0 || S.queue.length > 0) S.buffered.push(data);
  else applySync(data);
  return true;
});

host.onRequest(function (method, args) {
  if (method === 'figma.input') return flush().then(function () { return suggest(args[0], args[1], args[2]); });
  if (method === 'figma.run') {
    emit('run', { command: figma.command, parameters: args[0] || undefined });
    return Promise.resolve(null);
  }
  return undefined;
});

window.figma = figma;
window.__html__ = config.uiHtml === null || config.uiHtml === undefined ? undefined : config.uiHtml;
window.__uiFiles__ = config.uiHtml ? { main: config.uiHtml } : undefined;

/** Resolves when the copy of the document is here and the plugin's code may run. */
window.__figmaStart = host.call('figma.init', []).then(function (snapshot) {
  load(snapshot);
});

window.__figmaAfterRun = function () {
  if (!config.awaitParameters) {
    Promise.resolve().then(function () { emit('run', { command: figma.command, parameters: undefined }); });
  }
};
