// Colour palette: shades of a colour, or colours that go with it, worked out
// in OKLCH, where equal steps look equal. Swatches or colour styles from them.

evora.showUI({ width: 340, height: 344, title: 'Colour palette' });

const fromHex = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const toHex = (rgb) => '#' + rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gamma = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

function toOklch(hex) {
  const [r, g, b] = fromHex(hex).map(linear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: Math.hypot(a, bb), h: Math.atan2(bb, a) };
}

function toRgb({ l, c, h }) {
  const [a, b] = [c * Math.cos(h), c * Math.sin(h)];
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S, -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S, -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S].map(gamma);
}

/** The colour as a hex code, with less chroma where a screen cannot show it. */
function shown(colour) {
  let c = colour.c;
  for (let i = 0; i < 40; i++) {
    const rgb = toRgb({ ...colour, c });
    if (rgb.every((v) => v >= -0.001 && v <= 1.001)) return toHex(rgb);
    c *= 0.94;
  }
  return toHex(toRgb({ ...colour, c: 0 }));
}

const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const LIGHTNESS = [0.975, 0.945, 0.89, 0.815, 0.72, 0.64, 0.56, 0.48, 0.405, 0.335, 0.255];
const HARMONIES = { complementary: [0, 180], analogous: [-60, -30, 0, 30, 60], triadic: [0, 120, 240], split: [0, 150, 210], square: [0, 90, 180, 270] };

/** The colours of a palette, each with a name. The colour it was made from is one of them, unchanged. */
function palette(hex, kind) {
  const base = toOklch(hex);
  if (kind !== 'shades') return (HARMONIES[kind] ?? [0]).map((turn, i) => ({ name: String(i + 1), hex: turn === 0 ? hex : shown({ ...base, h: base.h + (turn * Math.PI) / 180 }) }));
  let own = 0;
  LIGHTNESS.forEach((l, i) => {
    if (Math.abs(l - base.l) < Math.abs(LIGHTNESS[own] - base.l)) own = i;
  });
  return STEPS.map((step, i) => {
    if (i === own) return { name: String(step), hex };
    // The steps either side run from the colour's own lightness to the two ends of the scale.
    const l = i < own ? base.l + ((LIGHTNESS[i] - LIGHTNESS[own]) * (LIGHTNESS[0] - base.l)) / (LIGHTNESS[0] - LIGHTNESS[own]) : base.l + ((LIGHTNESS[i] - LIGHTNESS[own]) * (LIGHTNESS[10] - base.l)) / (LIGHTNESS[10] - LIGHTNESS[own]);
    const pale = Math.min(1, (1 - l) / 0.3) * Math.min(1, l / 0.4);
    return { name: String(step), hex: shown({ l, c: base.c * pale, h: base.h }) };
  });
}

const solid = (hex) => {
  const [r, g, b] = fromHex(hex);
  return { type: 'SOLID', color: { r, g, b }, opacity: 1, visible: true };
};

async function swatches(name, colours) {
  await evora.batch(async () => {
    const board = await evora.createFrame({ name, fills: [solid('#ffffff')], cornerRadius: 16, layoutMode: 'VERTICAL', itemSpacing: 16, paddingLeft: 24, paddingRight: 24, paddingTop: 24, paddingBottom: 24, layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG' });
    await evora.createText({ parentId: board.id, name: 'Title', characters: name, fontSize: 20, fontWeight: 600, fills: [solid('#18181c')] });
    const row = await evora.createFrame({ parentId: board.id, name: 'Swatches', fills: [], layoutMode: 'HORIZONTAL', itemSpacing: 8, layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG' });
    for (const colour of colours) {
      const cell = await evora.createFrame({ parentId: row.id, name: colour.name, fills: [], layoutMode: 'VERTICAL', itemSpacing: 4, layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG' });
      await evora.createRectangle({ parentId: cell.id, name: colour.hex, width: 72, height: 72, cornerRadius: 10, fills: [solid(colour.hex)] });
      await evora.createText({ parentId: cell.id, characters: colour.name, fontSize: 12, fontWeight: 600, fills: [solid('#18181c')] });
      await evora.createText({ parentId: cell.id, characters: colour.hex.toUpperCase(), fontSize: 11, fills: [solid('#66666f')] });
    }
  });
  evora.notify(`Added ${colours.length} swatches.`);
}

async function styles(name, colours) {
  await evora.batch(async () => {
    for (const colour of colours) await evora.createStyle({ type: 'PAINT', name: `${name}/${colour.name}`, paints: [solid(colour.hex)] });
  });
  evora.notify(`Added ${colours.length} colour styles.`);
}

evora.on('message', async (message) => {
  if (!/^#[0-9a-f]{6}$/i.test(message.hex ?? '')) return;
  const colours = palette(message.hex.toLowerCase(), message.kind);
  const name = (message.name || '').trim() || 'Palette';
  if (message.type === 'preview') evora.ui.postMessage({ type: 'palette', colours });
  if (message.type === 'swatches') await swatches(name, colours);
  if (message.type === 'styles') await styles(name, colours);
});
