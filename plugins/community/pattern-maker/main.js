// Pattern maker: a repeating pattern as one vector over a background, drawn
// as SVG (which the window shows as its preview) and put on the canvas as
// layers.

evora.showUI({ width: 340, height: 440, title: 'Pattern maker' });

const n = (value) => Math.round(value * 100) / 100;
const circle = (x, y, r) => `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(r * 2)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-r * 2)} 0Z`;

/** Every place of a grid of cells that covers the box, with a cell to spare on each side. */
function* cells(width, height, step, rowStep = step) {
  for (let row = -1; row * rowStep <= height + rowStep; row++) for (let column = -1; column * step <= width + step; column++) yield { x: column * step, y: row * rowStep, row, column };
}

/** The path of a pattern, and whether it is drawn as lines. `step` is how far apart it repeats, `weight` how thick it is. */
const PATTERNS = {
  dots: ({ width, height, step, weight }) => ({ path: [...cells(width, height, step)].map(({ x, y, row }) => circle(x + (row % 2 ? step / 2 : 0), y + step / 2, Math.min(step / 2, weight))).join('') }),
  grid: ({ width, height, step }) => {
    const lines = [];
    for (let x = step / 2; x < width; x += step) lines.push(`M${n(x)} 0V${height}`);
    for (let y = step / 2; y < height; y += step) lines.push(`M0 ${n(y)}H${width}`);
    return { path: lines.join(''), lines: true };
  },
  stripes: ({ width, height, step }) => {
    const lines = [];
    for (let x = -height - step; x < width + step; x += step * Math.SQRT2) lines.push(`M${n(x)} ${height + step}L${n(x + height + step * 2)} ${-step}`);
    return { path: lines.join(''), lines: true };
  },
  chequers: ({ width, height, step }) => ({ path: [...cells(width, height, step)].filter(({ row, column }) => (row + column) % 2 === 0).map(({ x, y }) => `M${n(x)} ${n(y)}h${step}v${step}h${-step}Z`).join('') }),
  zigzag: ({ width, height, step }) => {
    const lines = [];
    for (let y = 0; y <= height + step; y += step) {
      let path = `M${-step} ${n(y)}`;
      for (let x = -step, up = true; x <= width + step; x += step / 2, up = !up) path += `l${step / 2} ${up ? -step / 2 : step / 2}`;
      lines.push(path);
    }
    return { path: lines.join(''), lines: true };
  },
  waves: ({ width, height, step }) => {
    const lines = [];
    for (let y = 0; y <= height + step; y += step) {
      let path = `M${-step} ${n(y)}`;
      for (let x = -step; x <= width + step; x += step) path += `q${step / 4} ${-step / 2} ${step / 2} 0t${step / 2} 0`;
      lines.push(path);
    }
    return { path: lines.join(''), lines: true };
  },
  crosses: ({ width, height, step }) => ({
    path: [...cells(width, height, step)].map(({ x, y, row }) => ({ x: x + (row % 2 ? step / 2 : 0), y: y + step / 2 })).map(({ x, y }) => `M${n(x - step / 6)} ${n(y)}h${n(step / 3)}M${n(x)} ${n(y - step / 6)}v${n(step / 3)}`).join(''),
    lines: true,
  }),
  triangles: ({ width, height, step }) => {
    const tall = n(step * 0.866);
    return { path: [...cells(width, height, step, tall)].map(({ x, y, row }) => `M${n(x + (row % 2 ? step / 2 : 0))} ${n(y + tall)}h${step}l${-step / 2} ${-tall}Z`).join('') };
  },
};

const COLOUR = /^#[0-9a-f]{6}$/i;

function patternSvg({ kind, width, height, step, weight, colour, background }) {
  const make = PATTERNS[kind] ?? PATTERNS.dots;
  const { path, lines } = make({ width, height, step, weight });
  const back = background ? `<rect id="Background" width="${width}" height="${height}" fill="${background}"/>` : '';
  const ink = lines ? `fill="none" stroke="${colour}" stroke-width="${weight}" stroke-linecap="square"` : `fill="${colour}"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${back}<path id="Pattern" d="${path}" ${ink}/></svg>`;
}

function read(message) {
  const size = (value, low, high, fallback) => Math.min(high, Math.max(low, Number(value) || fallback));
  return { kind: message.kind, step: size(message.step, 8, 200, 24), weight: size(message.weight, 1, 40, 2), colour: COLOUR.test(message.colour) ? message.colour : '#000000', background: COLOUR.test(message.background ?? '') ? message.background : null };
}

/** The size of the selected layer, or 400 × 300. Very large ones are held to 4000 px a side. */
async function target() {
  const [layer] = await evora.getSelection();
  return layer ? { layer, width: Math.min(4000, Math.max(8, Math.round(layer.width))), height: Math.min(4000, Math.max(8, Math.round(layer.height))) } : { layer: null, width: 400, height: 300 };
}

async function sendSize() {
  const { layer, width, height } = await target();
  evora.ui.postMessage({ type: 'size', width, height, name: layer ? layer.name : null });
}

evora.on('selectionchange', sendSize);
evora.on('message', async (message) => {
  const settings = read(message);
  if (message.type === 'preview') evora.ui.postMessage({ type: 'preview', svg: patternSvg({ ...settings, width: 316, height: 178 }) });
  if (message.type !== 'add') return;
  const { layer, width, height } = await target();
  // Thousands of shapes in one vector would make the file slow: such a pattern is refused.
  if ((width * height) / settings.step ** 2 > 20000) {
    evora.notify('That is too many shapes for this size. Choose a larger spacing.', { error: true });
    return;
  }
  const made = await evora.createNodeFromSvg(patternSvg({ ...settings, width, height }), { name: `Pattern, ${settings.kind}`, ...(layer ? { parentId: layer.parentId, x: layer.x + layer.width + 24, y: layer.y } : { x: 0, y: 0 }) });
  await evora.setSelection([made.id]);
  evora.notify('Added the pattern.');
});
await sendSize();
