import { box, ell, lin, path, rect } from '../lib/kit.js';

/** House plants in pots, each drawn in a box of 200 x 240. */
const leaves = {
  tongue: (c, d) => [[-34, 0.86, -14], [30, 0.92, 12], [-16, 1, -5], [14, 1.08, 4], [0, 0.72, 0]].map(([x, k, r], i) => path(`Leaf ${i + 1}`, 'M12 0C24 30 26 90 18 140H6C-2 90 0 30 12 0Z', { x: 88 + x, y: 150 - 140 * k, scale: k, rot: r, bg: lin([i % 2 ? d : c, i % 2 ? c : d]) })),
  round: (c, d) => [[-52, 62, 56], [44, 54, 62], [-20, 18, 66], [12, 74, 50], [-34, 100, 40], [40, 100, 38]].flatMap(([x, y, s], i) => [path(`Stem ${i + 1}`, `M${100 + x * 0.9} ${y + s / 2}Q100 ${y + 60} 100 160`, { stroke: d, sw: 4, cap: 'ROUND' }), ell(`Leaf ${i + 1}`, { x: 100 + x - s / 2, y, w: s, h: s, bg: i % 2 ? d : c })]),
  cactus: (c, d) => [rect('Arm left', { x: 50, y: 74, w: 24, h: 50, r: 12, bg: d }), rect('Elbow left', { x: 50, y: 104, w: 46, h: 22, r: 11, bg: d }), rect('Arm right', { x: 128, y: 46, w: 24, h: 56, r: 12, bg: d }), rect('Elbow right', { x: 104, y: 82, w: 48, h: 22, r: 11, bg: d }), rect('Body', { x: 76, y: 16, w: 50, h: 146, r: 25, bg: c }), ...[88, 101, 114].map((x, i) => rect(`Rib ${i + 1}`, { x: x - 1.5, y: 34, w: 3, h: 112, r: 2, bg: d })), ell('Flower', { x: 88, y: 4, w: 26, h: 22, bg: '#ff8fa8' })],
  fern: (c, d) => [-78, 78, -52, 52, -24, 24, 2].map((a, i) => path(`Frond ${i + 1}`, `M-5 0C${a * 0.3 - 8} ${-100 + Math.abs(a) * 0.5} ${a * 0.8} ${-150 + Math.abs(a) * 0.9} ${a * 1.2} ${-142 + Math.abs(a) * 1.15}C${a * 1.02 + 6} ${-104 + Math.abs(a) * 0.7} ${a * 0.55 + 12} -54 7 0Z`, { x: 100, y: 156, bg: i % 2 ? d : c })),
};
export function plant(kind, k = 1, o = {}, look = {}) {
  const { leaf = '#49b277', dark = '#2f8f5d', pot = '#f0836c', rim = '#d96a55' } = look;
  const scaleAll = (spec) => { const s = spec.o; for (const key of ['x', 'y', 'w', 'h', 'r', 'sw']) if (typeof s[key] === 'number') s[key] *= k; if (spec.t === 'VECTOR') s.scale = (s.scale ?? 1) * k; return spec; };
  return box(o.name ?? 'Plant', { w: 200 * k, h: 240 * k, clip: false, ...o }, ...leaves[kind](leaf, dark).map(scaleAll),
    path('Pot', 'M0 0H104L92 76C91 82 87 86 81 86H23C17 86 13 82 12 76Z', { x: 48 * k, y: 154 * k, scale: k, bg: pot }), rect('Rim', { x: 42 * k, y: 146 * k, w: 116 * k, h: 22 * k, r: 7 * k, bg: rim }));
}
