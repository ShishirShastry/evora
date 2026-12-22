// Contrast checker: measures each text against what is behind it (WCAG 2.2)
// and can move a colour that fails just far enough to pass.

evora.showUI({ width: 340, height: 420, title: 'Contrast checker' });

const settings = { scope: 'page', level: 'AA', canvas: '#ffffff' };

const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = (c) => 0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b);
const over = (top, alpha, under) => ({ r: top.r * alpha + under.r * (1 - alpha), g: top.g * alpha + under.g * (1 - alpha), b: top.b * alpha + under.b * (1 - alpha) });
const fromHex = (hex) => ({ r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255 });
const toHex = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');

function ratio(a, b) {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The ratio a text has to reach: less for large text (24 px, or 18.66 px in bold). */
function needed(text, level) {
  const large = text.fontSize >= 24 || (text.fontSize >= 18.66 && text.fontWeight >= 700);
  return level === 'AAA' ? (large ? 4.5 : 7) : large ? 3 : 4.5;
}

/** Lays a layer's fills over a colour. Null when one of them is not a plain colour. */
function paint(fills, opacity, under) {
  let colour = under;
  for (const fill of fills) {
    if (fill.visible === false) continue;
    if (fill.type !== 'SOLID') return null;
    colour = over(fill.color, (fill.opacity ?? 1) * opacity, colour);
  }
  return colour;
}

const shows = (layer) => layer.visible && layer.opacity > 0 && layer.fills.some((fill) => fill.visible !== false);

/** What is painted behind a text, from the bottom up: the layers around it, and those beside them that lie under its middle. */
function behind(text, layers) {
  const found = [];
  let child = text;
  let x = text.x + text.width / 2;
  let y = text.y + text.height / 2;
  for (;;) {
    const parent = layers.get(child.parentId);
    const siblings = parent ? parent.children : layers.top;
    const under = siblings.slice(0, siblings.indexOf(child.id)).map((id) => layers.get(id)).filter(Boolean);
    for (const layer of under.reverse()) {
      if (layer.type !== 'TEXT' && layer.type !== 'LINE' && shows(layer) && x >= layer.x && x <= layer.x + layer.width && y >= layer.y && y <= layer.y + layer.height) found.push(layer);
    }
    if (!parent) return found.reverse();
    if (shows(parent)) found.push(parent);
    x += parent.x;
    y += parent.y;
    child = parent;
  }
}

/** Whether a layer and everything around it is shown. */
function visible(layer, layers) {
  for (let at = layer; at; at = layers.get(at.parentId)) if (!at.visible) return false;
  return true;
}

async function texts() {
  const page = await evora.getCurrentPage();
  const layers = new Map((await evora.findAll({})).map((layer) => [layer.id, layer]));
  layers.top = page.children;
  let chosen = [...layers.values()].filter((layer) => layer.type === 'TEXT');
  if (settings.scope === 'selection') {
    const selected = new Set((await evora.getSelection()).map((layer) => layer.id));
    chosen = chosen.filter((layer) => {
      for (let at = layer; at; at = layers.get(at.parentId)) if (selected.has(at.id)) return true;
      return false;
    });
  }
  return { layers, chosen: chosen.filter((text) => text.characters.trim() && visible(text, layers)) };
}

function measure(text, layers) {
  let background = fromHex(settings.canvas);
  for (const layer of behind(text, layers)) {
    const next = paint(layer.fills, layer.opacity, background);
    if (!next) return null;
    background = next;
  }
  const colour = paint(text.fills, text.opacity, background);
  if (!colour || !shows(text)) return null;
  return { colour, background, ratio: ratio(colour, background) };
}

/** The nearest colour to this one, towards black or white, that reaches the ratio. */
function passing(colour, background, target) {
  let best = null;
  for (const end of [{ r: 0, g: 0, b: 0 }, { r: 1, g: 1, b: 1 }]) {
    for (let step = 1; step <= 100; step++) {
      if (best && step >= best.step) break;
      // Rounded to what a colour code can say, so that the fixed colour still passes when it is copied.
      const tried = fromHex(toHex(over(end, step / 100, colour)));
      if (ratio(tried, background) >= target) best = { step, colour: tried };
    }
  }
  return best ? best.colour : null;
}

async function check() {
  const { layers, chosen } = await texts();
  const items = [];
  let unmeasured = 0;
  for (const text of chosen) {
    const result = measure(text, layers);
    if (!result) {
      unmeasured++;
      continue;
    }
    const target = needed(text, settings.level);
    items.push({ id: text.id, text: text.characters.trim().slice(0, 60), ratio: Math.floor(result.ratio * 100) / 100, target, passes: result.ratio >= target, colour: toHex(result.colour), background: toHex(result.background) });
  }
  items.sort((a, b) => a.passes - b.passes || a.ratio - b.ratio);
  evora.ui.postMessage({ type: 'results', items: items.slice(0, 300), total: items.length, failing: items.filter((item) => !item.passes).length, unmeasured });
}

async function fix(ids) {
  const { layers } = await texts();
  let fixed = 0;
  await evora.batch(async () => {
    for (const id of ids) {
      const text = layers.get(id);
      const result = text && measure(text, layers);
      if (!result || result.ratio >= needed(text, settings.level)) continue;
      const colour = passing(result.colour, result.background, needed(text, settings.level));
      if (!colour) continue;
      await evora.setProperties(id, { fills: [{ type: 'SOLID', color: colour, opacity: 1, visible: true }], opacity: 1 });
      fixed++;
    }
  });
  evora.notify(fixed ? `Changed the colour of ${fixed} text${fixed === 1 ? '' : 's'}.` : 'No colour near enough passes.', { error: !fixed });
}

// The file changes many times while something is dragged: check once it rests.
let waiting = null;
const later = () => {
  clearTimeout(waiting);
  waiting = setTimeout(check, 200);
};
evora.on('documentchange', later);
evora.on('currentpagechange', later);
evora.on('selectionchange', () => settings.scope === 'selection' && later());
evora.on('message', async (message) => {
  if (message.type === 'settings') {
    settings.scope = message.scope;
    settings.level = message.level;
    settings.canvas = message.canvas;
    await check();
  }
  if (message.type === 'show') await evora.setSelection([message.id]);
  if (message.type === 'fix') await fix(message.ids);
});
await check();
