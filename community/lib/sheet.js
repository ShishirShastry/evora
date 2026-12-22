import { box, col, ell, rect, row, text } from './kit.js';

/** Pages of a kit: a titled panel round a component, and boards for colours and type. */
export const section = (title, note, o, ...kids) => { const { ink = '#111318', muted = '#5d6470', bg = '#ffffff', ...rest } = o; return col(title, { p: 48, gap: 32, r: 28, bg, ...rest }, col('Heading', { w: 'fill', gap: 6 }, text(title, [30, 700, 38, -0.7], ink), text(note, [16, 400, 25], muted, { w: 'fill' })), kids); };
export const colours = (names, mode, { ink, muted, bg, line }) => col(`Colours / ${mode}`, { mode, bg, p: 40, gap: 28, r: 28 }, text(mode, [22, 700, 28, -0.4], ink),
  ...Array.from({ length: Math.ceil(names.length / 4) }, (_, r) => row(`Row ${r + 1}`, { gap: 20 }, names.slice(r * 4, r * 4 + 4).map((n) => col(n, { w: 128, gap: 10 }, rect('Swatch', { w: 128, h: 80, r: 14, bg: `$${n}`, stroke: line }), text(n, [13, 500, 18], ink))))));
export const typeBoard = (styles, ink, muted, w) => styles.map(([name, sample]) => row(name, { w, gap: 32, align: 'center' }, text(name, [13, 500, 18], muted, { w: 150 }), text(sample, `@${name}`, ink, { w: 'fill' })));
export const steps = (list, bg, ink) => row('Steps', { gap: 24, align: 'end' }, list.map(([name, v]) => col(name, { gap: 8, align: 'center' }, rect('Size', { w: v, h: v, bg, r: 4 }), text(String(v), [13, 500, 18], ink))));
export const radii = (list, bg, ink) => row('Corners', { gap: 24 }, list.map(([name, v]) => col(name, { gap: 8, align: 'center' }, rect('Corner', { w: 72, h: 72, bg, r: `$${name}` }), text(String(v), [13, 500, 18], ink))));
