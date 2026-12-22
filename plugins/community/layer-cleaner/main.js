// Layer cleaner: finds what is left lying about in a file and tidies what the
// person ticks, as one undo step.

evora.showUI({ width: 320, height: 344, title: 'Layer cleaner' });

let scope = 'page';

const GENERIC = /^(Frame|Group|Rectangle|Ellipse|Line|Arrow|Polygon|Star|Vector|Text|Image)( \d+)?$/;

/** The layers to look at: those of the page or the selection, without what is inside instances, components' copies and widgets. */
async function layersToClean() {
  const all = await evora.findAll({});
  const layers = new Map(all.map((layer) => [layer.id, layer]));
  const selected = scope === 'selection' ? new Set((await evora.getSelection()).map((layer) => layer.id)) : null;
  const list = all.filter((layer) => {
    let chosen = !selected || selected.has(layer.id);
    for (let at = layers.get(layer.parentId); at; at = layers.get(at.parentId)) {
      if (at.widget || (at.component && at.component.kind === 'INSTANCE')) return false;
      if (selected && selected.has(at.id)) chosen = true;
    }
    return chosen;
  });
  return { layers, list };
}

/** A better name for a layer: what a text says, "Image" for a picture, the first text inside a frame. Null when there is none. */
function betterName(layer, layers) {
  if (!GENERIC.test(layer.name) || layer.widget) return null;
  let name = null;
  if (layer.type === 'TEXT') name = layer.characters;
  else if (layer.fills.some((fill) => fill.type === 'IMAGE' && fill.visible !== false)) name = 'Image';
  else if (layer.children.length > 0) {
    const queue = [...layer.children];
    while (queue.length && !name) {
      const child = layers.get(queue.shift());
      if (!child) continue;
      if (child.type === 'TEXT' && child.characters.trim()) name = child.characters;
      else if (!GENERIC.test(child.name) && child.type !== 'TEXT') name = child.name;
      else queue.push(...child.children);
    }
  }
  const tidy = (name || '').trim().replace(/\s+/g, ' ').slice(0, 40).trim();
  return tidy && tidy !== layer.name ? tidy : null;
}

const paints = (layer) => [...layer.fills, ...layer.strokes].some((paint) => paint.visible !== false);
const empty = (layer) => (layer.type === 'FRAME' || layer.type === 'GROUP') && layer.children.length === 0 && !layer.component && !layer.widget && !layer.section && !paints(layer);
const between = (n) => Math.abs(n - Math.round(n)) > 0.001;

/** What there is to clean, by kind. */
function find({ layers, list }) {
  return {
    names: list.map((layer) => ({ id: layer.id, name: betterName(layer, layers) })).filter((item) => item.name),
    empty: list.filter((layer) => empty(layer) || (layer.type === 'TEXT' && layer.characters === '')).map((layer) => layer.id),
    hidden: list.filter((layer) => !layer.visible).map((layer) => layer.id),
    pixels: list.filter((layer) => layer.rotation === 0 && layer.type !== 'GROUP' && layer.type !== 'VECTOR' && (between(layer.x) || between(layer.y))).map((layer) => ({ id: layer.id, x: Math.round(layer.x), y: Math.round(layer.y) })),
  };
}

async function look() {
  const found = find(await layersToClean());
  evora.ui.postMessage({ type: 'found', counts: Object.fromEntries(Object.entries(found).map(([kind, items]) => [kind, items.length])) });
}

async function clean(kinds) {
  const found = find(await layersToClean());
  let changed = 0;
  await evora.batch(async () => {
    if (kinds.includes('names')) for (const { id, name } of found.names) await evora.setProperties(id, { name });
    if (kinds.includes('pixels')) for (const { id, x, y } of found.pixels) await evora.setProperties(id, { x, y });
    const gone = [...new Set([...(kinds.includes('empty') ? found.empty : []), ...(kinds.includes('hidden') ? found.hidden : [])])];
    if (gone.length) await evora.remove(gone);
  });
  for (const kind of kinds) changed += found[kind].length;
  evora.notify(changed === 0 ? 'Nothing to clean up.' : `Cleaned up ${changed} thing${changed === 1 ? '' : 's'}.`);
}

let waiting = null;
const later = () => {
  clearTimeout(waiting);
  waiting = setTimeout(look, 200);
};
evora.on('documentchange', later);
evora.on('currentpagechange', later);
evora.on('selectionchange', () => scope === 'selection' && later());
evora.on('message', async (message) => {
  if (message.type === 'scope') {
    scope = message.scope;
    await look();
  }
  if (message.type === 'clean') await clean(message.kinds);
});
await look();
