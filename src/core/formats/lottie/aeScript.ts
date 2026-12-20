import { decodeDataUrl } from '../common';

/**
 * "Export for After Effects": an ExtendScript (.jsx) that rebuilds an
 * animation in After Effects when run there (File ▸ Scripts ▸ Run Script
 * File…). It carries the animation as Lottie data and a small builder that
 * makes a composition for it and for each precomp, shape layers with their
 * rectangles, ellipses, paths, fills and strokes, text layers, solids, nulls,
 * image layers (pictures go in an `images` folder beside the script),
 * parenting, track mattes, and every keyframe of position, scale, rotation,
 * opacity, fill colour and rectangle size with its easing. AE cannot set
 * gradient colours from a script, so gradients become their first colour.
 */

type Json = Record<string, unknown>;

export interface AeScriptExport {
  script: string;
  /** Pictures to put in an `images` folder beside the script. */
  images: { name: string; bytes: Uint8Array }[];
}

const BUILDER = String.raw`
function evoraBuild(L, folder, scriptFolder) {
  var fr = L.fr || 30;
  var ip = L.ip || 0;
  var duration = Math.max(1 / fr, ((L.op || fr) - ip) / fr);
  var assets = {};
  var A = L.assets || [];
  for (var a = 0; a < A.length; a++) assets[A[a].id] = A[a];
  var made = {};
  var footage = {};
  function isAnim(p) { return p && (p.a === 1 || (p.k && p.k.length && typeof p.k[0] === 'object' && p.k[0] !== null && p.k[0].t !== undefined)); }
  function first(p, d) {
    if (!p) return d;
    if (isAnim(p)) return p.k[0].s !== undefined ? p.k[0].s : d;
    return p.k !== undefined ? p.k : d;
  }
  function arr(v) { return (v instanceof Array) ? v : [v]; }
  function dims(prop) {
    var t = prop.propertyValueType;
    if (t === PropertyValueType.TwoD_SPATIAL || t === PropertyValueType.ThreeD_SPATIAL) return 1;
    if (t === PropertyValueType.TwoD) return 2;
    if (t === PropertyValueType.ThreeD) return 3;
    if (t === PropertyValueType.COLOR) return 4;
    return 1;
  }
  function fix(v, map) { if (!map) return v; return map(v); }
  function num(v) { return (v instanceof Array) ? v[0] : v; }
  function setProp(prop, p, map, offset) {
    if (!prop || !p) return;
    try {
      if (!isAnim(p)) { prop.setValue(fix(p.k, map)); return; }
      var k = p.k;
      var keys = [];
      for (var n = 0; n < k.length; n++) {
        var v = k[n].s !== undefined ? k[n].s : (n > 0 ? k[n - 1].e : undefined);
        if (v === undefined) continue;
        keys.push({ t: (k[n].t + offset) / fr, v: fix(v, map), o: k[n].o, i: k[n].i, h: k[n].h === 1 });
      }
      for (n = 0; n < keys.length; n++) prop.setValueAtTime(keys[n].t, keys[n].v);
      var d = dims(prop);
      for (n = 0; n < keys.length; n++) {
        var idx = prop.nearestKeyIndex(keys[n].t);
        var cur = keys[n], next = keys[n + 1], prev = keys[n - 1];
        var outType = KeyframeInterpolationType.BEZIER, inType = KeyframeInterpolationType.BEZIER;
        if (cur.h) outType = KeyframeInterpolationType.HOLD;
        var outE = [], inE = [];
        for (var c = 0; c < d; c++) {
          var oe = new KeyframeEase(0, 33.33), ie = new KeyframeEase(0, 33.33);
          if (next && cur.o && !cur.h) {
            var x1 = num(cur.o.x), y1 = num(cur.o.y);
            var dv = (arr(next.v)[c] !== undefined ? arr(next.v)[c] : arr(next.v)[0]) - (arr(cur.v)[c] !== undefined ? arr(cur.v)[c] : arr(cur.v)[0]);
            if (d === 1 && cur.v instanceof Array && cur.v.length > 1) {
              var sum = 0;
              for (var q = 0; q < cur.v.length && q < next.v.length; q++) sum += (next.v[q] - cur.v[q]) * (next.v[q] - cur.v[q]);
              dv = Math.sqrt(sum);
            }
            var dt = next.t - cur.t;
            oe = new KeyframeEase(x1 > 0 ? (y1 / x1) * dv / dt : 0, Math.min(100, Math.max(0.1, x1 * 100)));
            if (Math.abs(x1 - y1) < 0.001 && Math.abs(num(cur.i.x) - num(cur.i.y)) < 0.001) outType = KeyframeInterpolationType.LINEAR;
          }
          if (prev && prev.i && !prev.h) {
            var x2 = num(prev.i.x), y2 = num(prev.i.y);
            var dv2 = (arr(cur.v)[c] !== undefined ? arr(cur.v)[c] : arr(cur.v)[0]) - (arr(prev.v)[c] !== undefined ? arr(prev.v)[c] : arr(prev.v)[0]);
            if (d === 1 && cur.v instanceof Array && cur.v.length > 1) {
              var sum2 = 0;
              for (var r = 0; r < cur.v.length && r < prev.v.length; r++) sum2 += (cur.v[r] - prev.v[r]) * (cur.v[r] - prev.v[r]);
              dv2 = Math.sqrt(sum2);
            }
            var dt2 = cur.t - prev.t;
            ie = new KeyframeEase(x2 < 1 ? ((1 - y2) / (1 - x2)) * dv2 / dt2 : 0, Math.min(100, Math.max(0.1, (1 - x2) * 100)));
            if (Math.abs(x2 - y2) < 0.001 && Math.abs(num(prev.o.x) - num(prev.o.y)) < 0.001) inType = KeyframeInterpolationType.LINEAR;
          }
          outE.push(oe);
          inE.push(ie);
        }
        try { prop.setTemporalEaseAtKey(idx, inE, outE); } catch (e1) {}
        try { prop.setInterpolationTypeAtKey(idx, inType, outType); } catch (e2) {}
      }
    } catch (err) {}
  }
  function hexColor(s) {
    var n = parseInt(String(s).replace('#', '').substring(0, 6), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  function rgb(v) { return [v[0], v[1], v[2]]; }
  function pct(v) { return v; }
  function transform(layer, ks, offset) {
    if (!ks) return;
    var t = layer.property('ADBE Transform Group');
    setProp(t.property('ADBE Anchor Point'), ks.a, function (v) { return [v[0], v[1]]; }, offset);
    if (ks.p && ks.p.s === true) {
      try { t.property('ADBE Position').dimensionsSeparated = true; } catch (e) {}
      setProp(t.property('ADBE Position_0'), ks.p.x, num, offset);
      setProp(t.property('ADBE Position_1'), ks.p.y, num, offset);
    } else setProp(t.property('ADBE Position'), ks.p, function (v) { return [v[0], v[1]]; }, offset);
    setProp(t.property('ADBE Scale'), ks.s, function (v) { return [v[0], v[1]]; }, offset);
    setProp(t.property('ADBE Rotate Z'), ks.r || ks.rz, num, offset);
    setProp(t.property('ADBE Opacity'), ks.o, num, offset);
  }
  function shapeValue(v) {
    var s = new Shape();
    var o = (v instanceof Array) ? v[0] : v;
    s.vertices = o.v; s.inTangents = o.i; s.outTangents = o.o; s.closed = !!o.c;
    return s;
  }
  function addItems(group, items, offset) {
    for (var n = 0; n < items.length; n++) {
      var it = items[n];
      if (!it || it.hd) continue;
      var p;
      try {
        if (it.ty === 'gr') {
          p = group.addProperty('ADBE Vector Group');
          if (it.nm) p.name = it.nm;
          addItems(p.property('ADBE Vectors Group'), it.it || [], offset);
          var tr = null;
          for (var q = 0; q < (it.it || []).length; q++) if (it.it[q].ty === 'tr') tr = it.it[q];
          if (tr) {
            var gt = p.property('ADBE Vector Transform Group');
            setProp(gt.property('ADBE Vector Anchor'), tr.a, function (v) { return [v[0], v[1]]; }, offset);
            setProp(gt.property('ADBE Vector Position'), tr.p, function (v) { return [v[0], v[1]]; }, offset);
            setProp(gt.property('ADBE Vector Scale'), tr.s, function (v) { return [v[0], v[1]]; }, offset);
            setProp(gt.property('ADBE Vector Rotation'), tr.r, num, offset);
            setProp(gt.property('ADBE Vector Group Opacity'), tr.o, num, offset);
          }
        } else if (it.ty === 'rc') {
          p = group.addProperty('ADBE Vector Shape - Rect');
          setProp(p.property('ADBE Vector Rect Size'), it.s, function (v) { return [v[0], v[1]]; }, offset);
          setProp(p.property('ADBE Vector Rect Position'), it.p, function (v) { return [v[0], v[1]]; }, offset);
          setProp(p.property('ADBE Vector Rect Roundness'), it.r, num, offset);
        } else if (it.ty === 'el') {
          p = group.addProperty('ADBE Vector Shape - Ellipse');
          setProp(p.property('ADBE Vector Ellipse Size'), it.s, function (v) { return [v[0], v[1]]; }, offset);
          setProp(p.property('ADBE Vector Ellipse Position'), it.p, function (v) { return [v[0], v[1]]; }, offset);
        } else if (it.ty === 'sh') {
          p = group.addProperty('ADBE Vector Shape - Group');
          p.property('ADBE Vector Shape').setValue(shapeValue(first(it.ks, null)));
        } else if (it.ty === 'sr') {
          p = group.addProperty('ADBE Vector Shape - Star');
          try { p.property('ADBE Vector Star Type').setValue(it.sy || 1); } catch (e3) {}
          setProp(p.property('ADBE Vector Star Points'), it.pt, num, offset);
          setProp(p.property('ADBE Vector Star Position'), it.p, function (v) { return [v[0], v[1]]; }, offset);
          setProp(p.property('ADBE Vector Star Outer Radius'), it.or, num, offset);
          if (it.ir) setProp(p.property('ADBE Vector Star Inner Radius'), it.ir, num, offset);
          setProp(p.property('ADBE Vector Star Rotation'), it.r, num, offset);
        } else if (it.ty === 'fl' || it.ty === 'gf') {
          p = group.addProperty('ADBE Vector Graphic - Fill');
          if (it.ty === 'fl') setProp(p.property('ADBE Vector Fill Color'), it.c, rgb, offset);
          else {
            var g = first(it.g && it.g.k, [0, 0, 0, 0]);
            p.property('ADBE Vector Fill Color').setValue([g[1], g[2], g[3]]);
          }
          setProp(p.property('ADBE Vector Fill Opacity'), it.o, num, offset);
          try { p.property('ADBE Vector Fill Rule').setValue(it.r === 2 ? 2 : 1); } catch (e4) {}
        } else if (it.ty === 'st' || it.ty === 'gs') {
          p = group.addProperty('ADBE Vector Graphic - Stroke');
          if (it.ty === 'st') setProp(p.property('ADBE Vector Stroke Color'), it.c, rgb, offset);
          setProp(p.property('ADBE Vector Stroke Opacity'), it.o, num, offset);
          setProp(p.property('ADBE Vector Stroke Width'), it.w, num, offset);
          try { p.property('ADBE Vector Stroke Line Cap').setValue(it.lc || 1); p.property('ADBE Vector Stroke Line Join').setValue(it.lj || 1); } catch (e5) {}
        }
      } catch (err) {}
    }
  }
  function textDoc(layer, d) {
    try {
      var prop = layer.property('ADBE Text Properties').property('ADBE Text Document');
      var doc = prop.value;
      var font = null;
      for (var f = 0; L.fonts && L.fonts.list && f < L.fonts.list.length; f++) if (L.fonts.list[f].fName === d.f) font = L.fonts.list[f];
      try { doc.font = font ? (String(font.fFamily).replace(/\s+/g, '') + '-' + String(font.fStyle).replace(/\s+/g, '')) : d.f; } catch (e6) {}
      doc.fontSize = d.s;
      doc.applyFill = true;
      doc.fillColor = [d.fc[0], d.fc[1], d.fc[2]];
      doc.tracking = d.tr || 0;
      try { doc.autoLeading = false; doc.leading = d.lh; } catch (e7) {}
      doc.justification = d.j === 1 ? ParagraphJustification.RIGHT_JUSTIFY : d.j === 2 ? ParagraphJustification.CENTER_JUSTIFY : d.j === 3 ? ParagraphJustification.FULL_JUSTIFY_LASTLINE_LEFT : ParagraphJustification.LEFT_JUSTIFY;
      prop.setValue(doc);
    } catch (err) {}
  }
  function build(id, layers, w, h, name) {
    if (made[id]) return made[id];
    var comp = app.project.items.addComp(name || id, Math.max(4, Math.round(w)), Math.max(4, Math.round(h)), 1, duration, fr);
    comp.parentFolder = folder;
    made[id] = comp;
    var byInd = {};
    var list = [];
    for (var n = layers.length - 1; n >= 0; n--) {
      var Ld = layers[n];
      var layer = null;
      var offset = Ld.st || 0;
      try {
        if (Ld.ty === 4) {
          layer = comp.layers.addShape();
          addItems(layer.property('ADBE Root Vectors Group'), Ld.shapes || [], offset);
        } else if (Ld.ty === 5) {
          var d = Ld.t.d.k[0].s;
          var txt = String(d.t).replace(/\r/g, '\r');
          layer = d.sz ? comp.layers.addBoxText([d.sz[0], d.sz[1]], txt) : comp.layers.addText(txt);
          textDoc(layer, d);
        } else if (Ld.ty === 1) {
          layer = comp.layers.addSolid(hexColor(Ld.sc), Ld.nm || 'Solid', Math.max(1, Math.round(Ld.sw)), Math.max(1, Math.round(Ld.sh)), 1);
        } else if (Ld.ty === 3) {
          layer = comp.layers.addNull();
        } else if (Ld.ty === 2) {
          var asset = assets[Ld.refId];
          if (asset) {
            if (!footage[asset.id]) {
              var file = new File(scriptFolder.fsName + '/images/' + asset.p);
              if (file.exists) { footage[asset.id] = app.project.importFile(new ImportOptions(file)); footage[asset.id].parentFolder = folder; }
            }
            if (footage[asset.id]) layer = comp.layers.add(footage[asset.id]);
            else layer = comp.layers.addSolid([0.8, 0.8, 0.8], (Ld.nm || 'Image') + ' (missing picture)', Math.max(1, Math.round(asset.w)), Math.max(1, Math.round(asset.h)), 1);
          }
        } else if (Ld.ty === 0) {
          var pre = assets[Ld.refId];
          if (pre) layer = comp.layers.add(build(pre.id, pre.layers || [], Ld.w || w, Ld.h || h, pre.nm || Ld.nm));
        }
      } catch (err) { layer = null; }
      if (!layer) continue;
      try { layer.name = Ld.nm || layer.name; } catch (e8) {}
      try { layer.startTime = offset / fr; } catch (e9) {}
      try { if (Ld.ip !== undefined) layer.inPoint = Ld.ip / fr; if (Ld.op !== undefined) layer.outPoint = Math.min(duration, Ld.op / fr); } catch (e10) {}
      transform(layer, Ld.ks, offset);
      try { if (Ld.hd) layer.enabled = false; } catch (e11) {}
      try { if (Ld.bm) layer.blendingMode = [BlendingMode.NORMAL, BlendingMode.MULTIPLY, BlendingMode.SCREEN, BlendingMode.OVERLAY, BlendingMode.DARKEN, BlendingMode.LIGHTEN, BlendingMode.COLOR_DODGE, BlendingMode.COLOR_BURN, BlendingMode.HARD_LIGHT, BlendingMode.SOFT_LIGHT, BlendingMode.DIFFERENCE, BlendingMode.EXCLUSION, BlendingMode.HUE, BlendingMode.SATURATION, BlendingMode.COLOR, BlendingMode.LUMINOSITY][Ld.bm]; } catch (e12) {}
      var ef = Ld.ef || [];
      for (var x = 0; x < ef.length; x++) {
        try {
          var values = {};
          for (var y = 0; y < ef[x].ef.length; y++) values[ef[x].ef[y].nm] = ef[x].ef[y].v.k;
          if (ef[x].ty === 25) {
            var ds = layer.property('ADBE Effect Parade').addProperty('ADBE Drop Shadow');
            ds.property(1).setValue(values['Shadow Color']);
            ds.property(2).setValue(values['Opacity']);
            ds.property(3).setValue(values['Direction']);
            ds.property(4).setValue(values['Distance']);
            ds.property(5).setValue(values['Softness']);
          } else if (ef[x].ty === 29) {
            var gb = layer.property('ADBE Effect Parade').addProperty('ADBE Gaussian Blur 2');
            gb.property(1).setValue(values['Blurriness']);
          }
        } catch (e13) {}
      }
      if (Ld.ind !== undefined) byInd[Ld.ind] = layer;
      list.push({ data: Ld, layer: layer });
    }
    for (var m = 0; m < list.length; m++) {
      var e = list[m];
      try { if (e.data.parent !== undefined && byInd[e.data.parent]) e.layer.parent = byInd[e.data.parent]; } catch (e14) {}
    }
    // Mattes: a layer with "tt" is clipped by the layer listed just before it ("td").
    for (var z = 0; z < layers.length; z++) {
      var target = layers[z];
      if (!target.tt || z === 0) continue;
      var t1 = byInd[target.ind], m1 = byInd[layers[z - 1].ind];
      if (!t1 || !m1) continue;
      var kind = target.tt === 1 ? TrackMatteType.ALPHA : target.tt === 2 ? TrackMatteType.ALPHA_INVERTED : target.tt === 3 ? TrackMatteType.LUMA : TrackMatteType.LUMA_INVERTED;
      try { if (t1.setTrackMatte) t1.setTrackMatte(m1, kind); else t1.trackMatteType = kind; } catch (e15) { try { t1.trackMatteType = kind; } catch (e16) {} }
    }
    return comp;
  }
  return build('main', L.layers || [], L.w, L.h, L.nm || 'Evora');
}
`;

/** The script for a Lottie animation; embedded pictures become files for an `images` folder. */
export function writeAeScript(lottie: Json, name: string): AeScriptExport {
  const copy = JSON.parse(JSON.stringify(lottie)) as Json;
  const images: AeScriptExport['images'] = [];
  for (const asset of Array.isArray(copy.assets) ? (copy.assets as Json[]) : []) {
    if (typeof asset.p !== 'string' || !asset.p.startsWith('data:')) continue;
    const decoded = decodeDataUrl(asset.p);
    if (!decoded) continue;
    const extension = decoded.mimeType === 'image/jpeg' ? 'jpg' : decoded.mimeType === 'image/svg+xml' ? 'svg' : decoded.mimeType.replace('image/', '') || 'png';
    const file = `${String(asset.id).replace(/[^\w-]+/g, '_')}.${extension}`;
    images.push({ name: file, bytes: decoded.bytes });
    asset.p = file;
    asset.u = 'images/';
    asset.e = 0;
  }
  const title = name.replace(/[\r\n"\\]/g, ' ');
  const script = `// ${title} — made by Evora for Adobe After Effects.
// Run it in After Effects with File > Scripts > Run Script File… It makes a folder in the Project panel
// with a composition for the animation (and one for each precomp), and opens it.
${images.length > 0 ? '// Keep the "images" folder next to this script: the pictures are imported from it.\n' : ''}(function () {
  if (typeof app === 'undefined' || !app.project) { alert('Open this script in Adobe After Effects (File > Scripts > Run Script File…).'); return; }
  var LOTTIE = ${JSON.stringify(copy)};
${BUILDER}
  app.beginUndoGroup('Evora: ${title.replace(/'/g, ' ')}');
  try {
    var folder = app.project.items.addFolder('Evora — ${title.replace(/'/g, ' ')}');
    var scriptFolder = (new File($.fileName)).parent;
    var comp = evoraBuild(LOTTIE, folder, scriptFolder);
    comp.openInViewer();
  } catch (error) {
    alert('Evora could not finish building the composition: ' + error.toString());
  }
  app.endUndoGroup();
})();
`;
  return { script, images };
}
