// Chart maker: columns, lines and donuts as ordinary layers. The first row
// may name the series; each other row is a label and its numbers.

evora.showUI({ width: 340, height: 440, title: 'Chart maker' });

const THEMES = {
  light: { surface: '#ffffff', text: '#191919', dim: '#666666', line: '#e4e4e8', series: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2'] },
  dark: { surface: '#191919', text: '#efefef', dim: '#9c9c9c', line: '#343438', series: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef'] },
};
const MAX_SERIES = 7;

/** A number as people write it: "1,200", "$45", "12.5%". NaN when it is none. */
const number = (text) => (/\d/.test(text) && /^[-+]?[^\w\s.-]?\s*[\d.,]+\s*[^\w\s]?$/.test(text.trim()) ? Number(text.replace(/[^\d.-]/g, '')) : NaN);

/** Reads what was typed or pasted: cells split by tabs, semicolons, or commas. */
function parse(source) {
  const lines = source.split(/\r?\n/).filter((line) => line.trim());
  const mark = lines.some((line) => line.includes('\t')) ? /\t/ : lines.some((line) => line.includes(';')) ? /;/ : /,(?!\d{3}(?:\D|$))|,\s+/;
  const cells = lines.map((line) => line.split(mark).map((cell) => cell.trim()));
  // The first line names the series when it has no numbers, or only years (above numbers that are not all years too).
  const years = (row) => row.slice(1).every((cell) => /^(19|20)\d\d$/.test(cell));
  const names = (row) => row.length > 1 && (row.slice(1).every((cell) => Number.isNaN(number(cell))) || (cells.length > 1 && years(row) && !cells.slice(1).every(years)));
  const head = cells[0] && names(cells[0]) ? cells.shift() : null;
  const rows = cells.filter((row) => row.length > 1 && !Number.isNaN(number(row[1]))).slice(0, 40);
  const count = Math.min(MAX_SERIES, Math.max(0, ...rows.map((row) => row.length - 1)));
  const series = Array.from({ length: count }, (_, s) => ({ name: (head && head[s + 1]) || `Series ${s + 1}`, values: rows.map((row) => number(row[s + 1] ?? '') || 0) }));
  return { labels: rows.map((row) => row[0]), series };
}

/** Round steps for an axis that holds these numbers and zero. */
function axis(values) {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const rough = (high - low || 1) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= rough * 0.999);
  const ticks = [];
  for (let i = Math.floor(low / step + 1e-9); i <= Math.ceil(high / step - 1e-9); i++) ticks.push(Number((i * step).toPrecision(12)));
  return ticks;
}

const print = (n) => (Math.abs(n) >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1e4 ? `${+(n / 1e3).toFixed(1)}K` : n.toLocaleString('en-US', { maximumFractionDigits: 2 }));
const solid = (hex) => ({ type: 'SOLID', color: { r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255 }, opacity: 1, visible: true });

const WIDTH = 560;
const HEIGHT = 360;
const PAD = 24;

async function draw(message) {
  const theme = THEMES[message.theme] ?? THEMES.light;
  const data = parse(message.data);
  if (data.series.length === 0) {
    evora.notify('Write a label and a number on each line, like “January, 42”.', { error: true });
    return;
  }
  const donut = message.kind === 'donut';
  if (donut && !data.series[0].values.some((value) => value > 0)) {
    evora.notify('A donut needs numbers above zero.', { error: true });
    return;
  }
  await evora.batch(async () => {
    const title = message.title.trim();
    const frame = await evora.createFrame({ name: title || 'Chart', width: WIDTH, height: HEIGHT, cornerRadius: 16, fills: [solid(theme.surface)], clipsContent: true });
    const text = (parentId, characters, x, y, width, props) => evora.createText({ parentId, characters, x, y, width, height: 16, textAutoResize: 'HEIGHT', fontSize: 12, fills: [solid(theme.dim)], ...props });
    let top = PAD;
    if (title) {
      await text(frame.id, title, PAD, top, WIDTH - PAD * 2, { name: 'Title', fontSize: 16, fontWeight: 600, fills: [solid(theme.text)] });
      top += 32;
    }
    if (donut) await drawDonut(frame, data, theme, text, top);
    else await drawAxes(frame, data, theme, text, top, message.kind);
  });
  evora.notify('Added the chart.');
}

async function legend(frame, names, theme, text, top) {
  const row = await evora.createFrame({ parentId: frame.id, name: 'Legend', x: PAD, y: top, height: 16, fills: [], layoutMode: 'HORIZONTAL', itemSpacing: 16, layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG' });
  for (const [i, name] of names.entries()) {
    const entry = await evora.createFrame({ parentId: row.id, name, fills: [], layoutMode: 'HORIZONTAL', itemSpacing: 6, counterAxisAlignItems: 'CENTER', layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG' });
    await evora.createRectangle({ parentId: entry.id, name: 'Key', width: 10, height: 10, cornerRadius: 3, fills: [solid(theme.series[i])] });
    await evora.createText({ parentId: entry.id, characters: name, fontSize: 12, fills: [solid(theme.dim)] });
  }
}

async function drawAxes(frame, data, theme, text, start, kind) {
  let top = start;
  if (data.series.length > 1) {
    await legend(frame, data.series.map((series) => series.name), theme, text, top);
    top += 28;
  }
  const ticks = axis(data.series.flatMap((series) => series.values));
  const left = PAD + Math.max(...ticks.map((tick) => print(tick).length)) * 8 + 14;
  const box = { x: left, y: top + 8, width: WIDTH - PAD - left, height: HEIGHT - PAD - 24 - top - 8 };
  const [low, high] = [ticks[0], ticks[ticks.length - 1]];
  const y = (value) => box.height * (1 - (value - low) / (high - low));
  const grid = [];
  for (const tick of ticks) {
    const line = await evora.createRectangle({ parentId: frame.id, name: `Line at ${print(tick)}`, x: box.x, y: box.y + Math.round(y(tick)), width: box.width, height: 1, fills: [solid(theme.line)] });
    const label = await text(frame.id, print(tick), PAD, box.y + Math.round(y(tick)) - 7, left - PAD - 10, { textAlign: 'RIGHT' });
    grid.push(line.id, label.id);
  }
  await evora.group(grid, { name: 'Axis' });

  const band = box.width / data.labels.length;
  // With many labels, only as many as fit are written.
  const every = Math.ceil(data.labels.length / Math.max(1, Math.floor(box.width / Math.max(44, Math.max(...data.labels.map((label) => label.length)) * 7 + 8))));
  const names = [];
  const room = band * every;
  for (const [i, label] of data.labels.entries()) if (i % every === 0) names.push((await text(frame.id, label, box.x + band * (i + 0.5) - room / 2, box.y + box.height + 8, room, { textAlign: 'CENTER' })).id);
  await evora.group(names, { name: 'Labels' });

  if (kind === 'line') {
    for (const [s, series] of data.series.entries()) {
      const points = series.values.map((value, i) => [band * (i + 0.5), y(value)].map((n) => Math.round(n * 100) / 100));
      const path = points.map(([px, py], i) => `${i ? 'L' : 'M'}${px} ${py}`).join('');
      // Dots only where there is room for them; the last point always has one.
      const dots = points.filter((_, i) => points.length <= 12 || i === points.length - 1).map(([px, py]) => `<circle cx="${px}" cy="${py}" r="5" fill="${theme.series[s]}" stroke="${theme.surface}" stroke-width="2"/>`);
      const line = points.length > 1 ? `<path d="${path}" fill="none" stroke="${theme.series[s]}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>` : '';
      const drawn = await evora.createNodeFromSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${box.width}" height="${box.height}" viewBox="0 0 ${box.width} ${box.height}">${line}${dots.join('')}</svg>`, { parentId: frame.id, name: series.name, x: box.x, y: box.y });
      await evora.setProperties(drawn.id, { clipsContent: false });
    }
    return;
  }
  const gap = 2;
  const bar = Math.max(2, Math.min(24, (band * 0.7 - gap * (data.series.length - 1)) / data.series.length));
  const group = bar * data.series.length + gap * (data.series.length - 1);
  const zero = Math.round(y(0));
  // Two clipping boxes that meet at zero: a column's far corners are round, and those at the baseline are cut square.
  const halves = [[0, zero, 1], [zero, box.height - zero, -1]];
  for (const [offset, height, sign] of halves) {
    const bars = data.series.flatMap((series, s) => series.values.map((value, i) => ({ value, s, i, name: `${data.labels[i]}: ${print(value)}` }))).filter((item) => item.value * sign > 0);
    if (height <= 0 || bars.length === 0) continue;
    const plot = await evora.createFrame({ parentId: frame.id, name: sign > 0 ? 'Columns' : 'Columns below zero', x: box.x, y: box.y + offset, width: box.width, height, fills: [], clipsContent: true });
    for (const item of bars) {
      const length = Math.max(1, Math.abs(y(item.value) - y(0)));
      const radius = Math.min(4, bar / 2);
      await evora.createRectangle({ parentId: plot.id, name: item.name, x: band * (item.i + 0.5) - group / 2 + item.s * (bar + gap), y: sign > 0 ? height - length : -radius, width: bar, height: length + radius, cornerRadius: radius, fills: [solid(theme.series[item.s])] });
    }
  }
}

async function drawDonut(frame, data, theme, text, top) {
  let parts = data.labels.map((label, i) => ({ label, value: Math.max(0, data.series[0].values[i]) })).filter((part) => part.value > 0);
  // More parts than colours: the smallest become one, in place of an eighth colour.
  if (parts.length > MAX_SERIES) {
    const sorted = [...parts].sort((a, b) => b.value - a.value);
    parts = [...sorted.slice(0, MAX_SERIES - 1), { label: 'Other', value: sorted.slice(MAX_SERIES - 1).reduce((sum, part) => sum + part.value, 0) }];
  }
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  const size = HEIGHT - PAD - top;
  const [centre, outer, inner] = [size / 2, size / 2, size * 0.31];
  let from = 0;
  const point = (r, turn) => `${(centre + r * Math.sin(turn * 2 * Math.PI)).toFixed(3)} ${(centre - r * Math.cos(turn * 2 * Math.PI)).toFixed(3)}`;
  const slices = parts.map((part, i) => {
    const share = part.value / total;
    const to = from + share;
    const large = share > 0.5 ? 1 : 0;
    const path =
      parts.length === 1
        ? `M${point(outer, 0)}A${outer} ${outer} 0 1 1 ${point(outer, 0.5)}A${outer} ${outer} 0 1 1 ${point(outer, 0)}ZM${point(inner, 0)}A${inner} ${inner} 0 1 0 ${point(inner, 0.5)}A${inner} ${inner} 0 1 0 ${point(inner, 0)}Z`
        : `M${point(outer, from)}A${outer} ${outer} 0 ${large} 1 ${point(outer, to)}L${point(inner, to)}A${inner} ${inner} 0 ${large} 0 ${point(inner, from)}Z`;
    from = to;
    return `<path id="${part.label.replace(/[&<>"]/g, ' ')}" d="${path}" fill="${theme.series[i]}" stroke="${theme.surface}" stroke-width="2"/>`;
  });
  await evora.createNodeFromSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${slices.join('')}</svg>`, { parentId: frame.id, name: 'Donut', x: PAD, y: top });
  await text(frame.id, print(total), PAD, top + centre - 23, size, { name: 'Total', fontSize: 28, fontWeight: 600, textAlign: 'CENTER', fills: [solid(theme.text)] });
  await text(frame.id, 'Total', PAD, top + centre + 11, size, { textAlign: 'CENTER' });
  const left = PAD + size + 40;
  const row = 28;
  const first = top + (size - parts.length * row) / 2;
  for (const [i, part] of parts.entries()) {
    const at = first + i * row;
    await evora.createRectangle({ parentId: frame.id, name: 'Key', x: left, y: at + 8, width: 10, height: 10, cornerRadius: 3, fills: [solid(theme.series[i])] });
    await text(frame.id, part.label, left + 20, at + 5, WIDTH - PAD - left - 80, { fontSize: 13, fills: [solid(theme.text)] });
    await text(frame.id, `${Math.round((part.value / total) * 100)}%`, WIDTH - PAD - 56, at + 5, 56, { fontSize: 13, fontWeight: 600, textAlign: 'RIGHT', fills: [solid(theme.text)] });
  }
}

evora.on('message', async (message) => {
  if (message.type === 'draw') await draw(message);
});
