import { arcCurves, parsePathData, type Subpath } from '../../import/pathData';
import { elements, localName, type XmlElement } from '../../import/xml';

/**
 * The outlines of PowerPoint's shapes: its named ones, made here from what
 * they look like and the adjustments a file gives them, and the drawn ones
 * (`a:custGeom`), whose points are worked out from the file's own formulas.
 */

/** How much of a shape's outline is read: a drawn shape in a hostile file can have as many points as it likes. */
export const MAX_SHAPE_POINTS = 20_000;
const MAX_GUIDES = 5_000;

const n = (value: number): string => String(Math.round(value * 1000) / 1000);
const points = (list: readonly (readonly [number, number])[], closed = true): string => list.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${n(x)} ${n(y)}`).join('') + (closed ? 'Z' : '');
const ellipse = (x: number, y: number, rx: number, ry: number): string => `M${n(x + rx)} ${n(y)}A${n(rx)} ${n(ry)} 0 0 1 ${n(x - rx)} ${n(y)}A${n(rx)} ${n(ry)} 0 0 1 ${n(x + rx)} ${n(y)}Z`;

/** A polygon with its corners on the ellipse of the box, the first at the top. */
function regular(w: number, h: number, count: number, inner?: number): string {
  const total = inner === undefined ? count : count * 2;
  return points(
    Array.from({ length: total }, (_, i) => {
      const angle = -Math.PI / 2 + (i * 2 * Math.PI) / total;
      const far = inner !== undefined && i % 2 === 1 ? inner : 1;
      return [w / 2 + (w / 2) * far * Math.cos(angle), h / 2 + (h / 2) * far * Math.sin(angle)] as const;
    }),
  );
}

/** A point of the ellipse of the box, at an angle in degrees, clockwise from the right. */
const onEllipse = (w: number, h: number, degrees: number, far = 1): [number, number] => {
  // As PowerPoint measures: the angle is that of the line from the middle, not the ellipse's own.
  const a = (degrees * Math.PI) / 180;
  const t = Math.atan2(w * Math.sin(a), h * Math.cos(a));
  return [w / 2 + (w / 2) * far * Math.cos(t), h / 2 + (h / 2) * far * Math.sin(t)];
};

/** A corner of a box: rounded, or cut off, by `r`. */
function corners(w: number, h: number, radii: readonly [number, number, number, number], cut: boolean): string {
  const [a, b, c, d] = radii;
  const turn = (r: number, x: number, y: number): string => (r <= 0 ? '' : cut ? `L${n(x)} ${n(y)}` : `A${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(y)}`);
  return `M${n(a)} 0L${n(w - b)} 0${turn(b, w, b)}L${n(w)} ${n(h - c)}${turn(c, w - c, h)}L${n(d)} ${n(h)}${turn(d, 0, h - d)}L0 ${n(a)}${turn(a, a, 0)}Z`;
}

type Adjust = (name: string, otherwise: number) => number;
type Preset = (w: number, h: number, adjust: Adjust) => string;

const cap = (value: number, most: number): number => Math.min(most, Math.max(0, value));

/** An arrow to the right in a box; the other three are turned from it. */
function arrow(w: number, h: number, adjust: Adjust): [number, number][] {
  const thick = (h * cap(adjust('adj1', 0.5), 1)) / 2;
  const head = Math.min(w, Math.min(w, h) * Math.max(0, adjust('adj2', 0.5)));
  return [[0, h / 2 - thick], [w - head, h / 2 - thick], [w - head, 0], [w, h / 2], [w - head, h], [w - head, h / 2 + thick], [0, h / 2 + thick]];
}

function doubleArrow(w: number, h: number, adjust: Adjust): [number, number][] {
  const thick = (h * cap(adjust('adj1', 0.5), 1)) / 2;
  const head = Math.min(w / 2, Math.min(w, h) * Math.max(0, adjust('adj2', 0.5)));
  return [[0, h / 2], [head, 0], [head, h / 2 - thick], [w - head, h / 2 - thick], [w - head, 0], [w, h / 2], [w - head, h], [w - head, h / 2 + thick], [head, h / 2 + thick], [head, h]];
}

const star = (count: number, inner: number): Preset => (w, h, adjust) => regular(w, h, count, cap(adjust('adj', inner), 0.5) * 2);

/** A speech bubble: a box with a point that leaves it on the side the tail is. */
function callout(w: number, h: number, adjust: Adjust, r: number): string {
  const tail: [number, number] = [w / 2 + w * adjust('adj1', -0.20833), h / 2 + h * adjust('adj2', 0.625)];
  const dx = (tail[0] - w / 2) / w;
  const dy = (tail[1] - h / 2) / h;
  const at = (side: 0 | 1 | 2 | 3): boolean => (Math.abs(dy) >= Math.abs(dx) ? (dy < 0 ? side === 0 : side === 2) : dx > 0 ? side === 1 : side === 3);
  const tailText = `L${n(tail[0])} ${n(tail[1])}`;
  const left = dx < 0 ? w * 0.16667 : w * 0.58333;
  const top = dy < 0 ? h * 0.16667 : h * 0.58333;
  const turn = (x: number, y: number): string => (r > 0 ? `A${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(y)}` : '');
  return (
    `M${n(r)} 0${at(0) ? `L${n(left)} 0${tailText}L${n(left + w / 4)} 0` : ''}L${n(w - r)} 0${turn(w, r)}` +
    `${at(1) ? `L${n(w)} ${n(top)}${tailText}L${n(w)} ${n(top + h / 4)}` : ''}L${n(w)} ${n(h - r)}${turn(w - r, h)}` +
    `${at(2) ? `L${n(left + w / 4)} ${n(h)}${tailText}L${n(left)} ${n(h)}` : ''}L${n(r)} ${n(h)}${turn(0, h - r)}` +
    `${at(3) ? `L0 ${n(top + h / 4)}${tailText}L0 ${n(top)}` : ''}L0 ${n(r)}${turn(r, 0)}Z`
  );
}

/** Angles come in sixty-thousandths of a degree, which `adjust` has divided by 100 000. */
const degrees = (value: number): number => (value * 100_000) / 60_000;

function pie(w: number, h: number, from: number, to: number): string {
  const sweep = (((to - from) % 360) + 360) % 360 || 360;
  if (sweep >= 359.99) return ellipse(w / 2, h / 2, w / 2, h / 2);
  const [x, y] = onEllipse(w, h, to);
  return `${points([[w / 2, h / 2], onEllipse(w, h, from)], false)}A${n(w / 2)} ${n(h / 2)} 0 ${sweep > 180 ? 1 : 0} 1 ${n(x)} ${n(y)}Z`;
}

function arc(w: number, h: number, from: number, to: number, close: boolean): string {
  const sweep = (((to - from) % 360) + 360) % 360 || 360;
  if (sweep >= 359.99) return ellipse(w / 2, h / 2, w / 2, h / 2);
  const [x, y] = onEllipse(w, h, to);
  return `${points([onEllipse(w, h, from)], false)}A${n(w / 2)} ${n(h / 2)} 0 ${sweep > 180 ? 1 : 0} 1 ${n(x)} ${n(y)}${close ? 'Z' : ''}`;
}

const cross: Preset = (w, h, adjust) => {
  const a = Math.min(w, h) * cap(adjust('adj', 0.25), 0.5);
  return points([[a, 0], [w - a, 0], [w - a, a], [w, a], [w, h - a], [w - a, h - a], [w - a, h], [a, h], [a, h - a], [0, h - a], [0, a], [a, a]]);
};
const parallelogram: Preset = (w, h, adjust) => {
  const a = Math.min(w, Math.min(w, h) * adjust('adj', 0.25));
  return points([[a, 0], [w, 0], [w - a, h], [0, h]]);
};
const rect: Preset = (w, h) => points([[0, 0], [w, 0], [w, h], [0, h]]);
const oval: Preset = (w, h) => ellipse(w / 2, h / 2, w / 2, h / 2);
const diamond: Preset = (w, h) => points([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]);
const rounded = (names: readonly [string, number][], place: readonly [number, number, number, number], cut: boolean): Preset => (w, h, adjust) => {
  const sizes = names.map(([name, otherwise]) => Math.min(w, h) * cap(adjust(name, otherwise), 0.5));
  return corners(w, h, place.map((i) => (i < 0 ? 0 : (sizes[i] as number))) as [number, number, number, number], cut);
};
const ONE: [string, number][] = [['adj', 0.16667]];
const TWO: [string, number][] = [['adj1', 0.16667], ['adj2', 0]];
const turned = (list: readonly (readonly [number, number])[], how: (point: readonly [number, number]) => [number, number]): string => points(list.map(how));

const PRESETS = new Map<string, Preset>(
  Object.entries<Preset>({
    rect,
    flowChartProcess: rect,
    flowChartPredefinedProcess: (w, h) => rect(w, h, () => 0) + points([[w / 8, 0], [w / 8, h]], false) + points([[(w * 7) / 8, 0], [(w * 7) / 8, h]], false),
    flowChartInternalStorage: (w, h) => rect(w, h, () => 0) + points([[w / 8, 0], [w / 8, h]], false) + points([[0, h / 8], [w, h / 8]], false),
    roundRect: rounded(ONE, [0, 0, 0, 0], false),
    flowChartAlternateProcess: rounded(ONE, [0, 0, 0, 0], false),
    round1Rect: rounded(ONE, [-1, 0, -1, -1], false),
    round2SameRect: rounded(TWO, [0, 0, 1, 1], false),
    round2DiagRect: rounded(TWO, [0, 1, 0, 1], false),
    snip1Rect: rounded(ONE, [-1, 0, -1, -1], true),
    snip2SameRect: rounded(TWO, [0, 0, 1, 1], true),
    snip2DiagRect: rounded([['adj1', 0], ['adj2', 0.16667]], [0, 1, 0, 1], true),
    plaque: (w, h, adjust) => {
      const r = Math.min(w, h) * cap(adjust('adj', 0.16667), 0.5);
      const turn = (x: number, y: number): string => `A${n(r)} ${n(r)} 0 0 0 ${n(x)} ${n(y)}`;
      return `M0 ${n(r)}${turn(r, 0)}L${n(w - r)} 0${turn(w, r)}L${n(w)} ${n(h - r)}${turn(w - r, h)}L${n(r)} ${n(h)}${turn(0, h - r)}Z`;
    },
    flowChartTerminator: (w, h) => corners(w, h, Array(4).fill(Math.min(w, h) / 2) as [number, number, number, number], false),
    ellipse: oval,
    flowChartConnector: oval,
    triangle: (w, h, adjust) => points([[w * cap(adjust('adj', 0.5), 1), 0], [w, h], [0, h]]),
    flowChartExtract: (w, h) => points([[w / 2, 0], [w, h], [0, h]]),
    flowChartMerge: (w, h) => points([[0, 0], [w, 0], [w / 2, h]]),
    rtTriangle: (w, h) => points([[0, 0], [w, h], [0, h]]),
    diamond,
    flowChartDecision: diamond,
    parallelogram,
    flowChartInputOutput: (w, h) => points([[w / 5, 0], [w, 0], [(w * 4) / 5, h], [0, h]]),
    trapezoid: (w, h, adjust) => {
      const a = Math.min(w / 2, Math.min(w, h) * adjust('adj', 0.25));
      return points([[a, 0], [w - a, 0], [w, h], [0, h]]);
    },
    flowChartManualOperation: (w, h) => points([[0, 0], [w, 0], [(w * 4) / 5, h], [w / 5, h]]),
    flowChartManualInput: (w, h) => points([[0, h / 5], [w, 0], [w, h], [0, h]]),
    flowChartOffpageConnector: (w, h) => points([[0, 0], [w, 0], [w, h * 0.8], [w / 2, h], [0, h * 0.8]]),
    flowChartPreparation: (w, h) => points([[w / 5, 0], [(w * 4) / 5, 0], [w, h / 2], [(w * 4) / 5, h], [w / 5, h], [0, h / 2]]),
    flowChartPunchedCard: (w, h) => points([[w / 5, 0], [w, 0], [w, h], [0, h], [0, h / 5]]),
    flowChartCollate: (w, h) => points([[0, 0], [w, 0], [0, h], [w, h]]),
    flowChartDelay: (w, h) => `M0 0L${n(w / 2)} 0A${n(w / 2)} ${n(h / 2)} 0 0 1 ${n(w / 2)} ${n(h)}L0 ${n(h)}Z`,
    flowChartDocument: (w, h) => `M0 0L${n(w)} 0L${n(w)} ${n(h * 0.8)}C${n(w / 2)} ${n(h * 0.8)} ${n(w / 2)} ${n(h * 1.1)} 0 ${n(h * 0.93)}Z`,
    hexagon: (w, h, adjust) => {
      const a = Math.min(w / 2, Math.min(w, h) * adjust('adj', 0.25));
      return points([[a, 0], [w - a, 0], [w, h / 2], [w - a, h], [a, h], [0, h / 2]]);
    },
    octagon: (w, h, adjust) => corners(w, h, Array(4).fill(Math.min(w, h) * cap(adjust('adj', 0.29289), 0.5)) as [number, number, number, number], true),
    pentagon: (w, h) => points([[w / 2, 0], [w, h * 0.382], [w * 0.809, h], [w * 0.191, h], [0, h * 0.382]]),
    heptagon: (w, h) => regular(w, h, 7),
    decagon: (w, h) => regular(w, h, 10),
    dodecagon: (w, h) => regular(w, h, 12),
    star4: star(4, 0.125),
    star5: (w, h, adjust) => {
      // Stretched to touch the box, as PowerPoint draws it.
      const inner = cap(adjust('adj', 0.19098), 0.5) * 2;
      return points(
        Array.from({ length: 10 }, (_, i) => {
          const a = -Math.PI / 2 + (i * Math.PI) / 5;
          const far = i % 2 ? inner : 1;
          return [w / 2 + (w / 2) * 1.05146 * far * Math.cos(a), (h / 2) * 1.10557 * (1 + far * Math.sin(a))] as const;
        }),
      );
    },
    star6: star(6, 0.28868),
    star7: star(7, 0.34601),
    star8: star(8, 0.375),
    star10: star(10, 0.42533),
    star12: star(12, 0.375),
    star16: star(16, 0.375),
    star24: star(24, 0.375),
    star32: star(32, 0.375),
    irregularSeal1: star(12, 0.33),
    irregularSeal2: star(14, 0.33),
    plus: cross,
    mathPlus: (w, h, adjust) => {
      const t = (Math.min(w, h) * cap(adjust('adj1', 0.2352), 0.73)) / 2;
      const x = w * 0.13255;
      const y = h * 0.13255;
      return points([[x, h / 2 - t], [w / 2 - t, h / 2 - t], [w / 2 - t, y], [w / 2 + t, y], [w / 2 + t, h / 2 - t], [w - x, h / 2 - t], [w - x, h / 2 + t], [w / 2 + t, h / 2 + t], [w / 2 + t, h - y], [w / 2 - t, h - y], [w / 2 - t, h / 2 + t], [x, h / 2 + t]]);
    },
    mathMinus: (w, h, adjust) => {
      const t = (h * cap(adjust('adj1', 0.2352), 1)) / 2;
      const x = w * 0.13255;
      return points([[x, h / 2 - t], [w - x, h / 2 - t], [w - x, h / 2 + t], [x, h / 2 + t]]);
    },
    mathEqual: (w, h) => points([[w * 0.13, h * 0.2], [w * 0.87, h * 0.2], [w * 0.87, h * 0.44], [w * 0.13, h * 0.44]]) + points([[w * 0.13, h * 0.56], [w * 0.87, h * 0.56], [w * 0.87, h * 0.8], [w * 0.13, h * 0.8]]),
    rightArrow: (w, h, adjust) => points(arrow(w, h, adjust)),
    leftArrow: (w, h, adjust) => turned(arrow(w, h, adjust), ([x, y]) => [w - x, y]),
    downArrow: (w, h, adjust) => turned(arrow(h, w, adjust), ([x, y]) => [y, x]),
    upArrow: (w, h, adjust) => turned(arrow(h, w, adjust), ([x, y]) => [y, h - x]),
    leftRightArrow: (w, h, adjust) => points(doubleArrow(w, h, adjust)),
    upDownArrow: (w, h, adjust) => turned(doubleArrow(h, w, adjust), ([x, y]) => [y, x]),
    notchedRightArrow: (w, h, adjust) => {
      const list = arrow(w, h, adjust);
      const head = w - (list[1] as [number, number])[0];
      const notch = h > 0 ? (cap(adjust('adj1', 0.5), 1) * head) : 0;
      return points([...list, [Math.min(notch, w - head), h / 2]]);
    },
    homePlate: (w, h, adjust) => {
      const a = Math.min(w, Math.min(w, h) * adjust('adj', 0.5));
      return points([[0, 0], [w - a, 0], [w, h / 2], [w - a, h], [0, h]]);
    },
    chevron: (w, h, adjust) => {
      const a = Math.min(w, Math.min(w, h) * adjust('adj', 0.5));
      return points([[0, 0], [w - a, 0], [w, h / 2], [w - a, h], [0, h], [a, h / 2]]);
    },
    donut: (w, h, adjust) => {
      const a = Math.min(w, h) * cap(adjust('adj', 0.25), 0.5);
      return ellipse(w / 2, h / 2, w / 2, h / 2) + `M${n(a)} ${n(h / 2)}A${n(w / 2 - a)} ${n(h / 2 - a)} 0 0 0 ${n(w - a)} ${n(h / 2)}A${n(w / 2 - a)} ${n(h / 2 - a)} 0 0 0 ${n(a)} ${n(h / 2)}Z`;
    },
    frame: (w, h, adjust) => {
      const a = Math.min(w, h) * cap(adjust('adj1', 0.125), 0.5);
      return rect(w, h, adjust) + points([[a, a], [a, h - a], [w - a, h - a], [w - a, a]]);
    },
    halfFrame: (w, h, adjust) => {
      const x = Math.min(w, h) * cap(adjust('adj1', 0.33333), 1);
      const y = Math.min(w, h) * cap(adjust('adj2', 0.33333), 1);
      return points([[0, 0], [w, 0], [w - (x * w) / h, x], [y, x], [y, h - (y * h) / w], [0, h]]);
    },
    corner: (w, h, adjust) => {
      const y = Math.min(w, h) * cap(adjust('adj1', 0.5), 1);
      const x = Math.min(w, h) * cap(adjust('adj2', 0.5), 1);
      return points([[0, 0], [x, 0], [x, h - y], [w, h - y], [w, h], [0, h]]);
    },
    diagStripe: (w, h, adjust) => {
      const a = cap(adjust('adj', 0.5), 1);
      return points([[0, h * a], [w * a, 0], [w, 0], [0, h]]);
    },
    pie: (w, h, adjust) => pie(w, h, degrees(adjust('adj1', 0)), degrees(adjust('adj2', 162))),
    chord: (w, h, adjust) => arc(w, h, degrees(adjust('adj1', 27)), degrees(adjust('adj2', 162)), true),
    arc: (w, h, adjust) => arc(w, h, degrees(adjust('adj1', 162)), degrees(adjust('adj2', 0)), false),
    blockArc: (w, h, adjust) => {
      const from = degrees(adjust('adj1', 108));
      const to = degrees(adjust('adj2', 0));
      const a = Math.min(w, h) * cap(adjust('adj3', 0.25), 0.5);
      const sweep = (((to - from) % 360) + 360) % 360 || 360;
      const large = sweep > 180 ? 1 : 0;
      const inner = (angle: number): [number, number] => {
        const [x, y] = onEllipse(w - 2 * a, h - 2 * a, angle);
        return [x + a, y + a];
      };
      const [x, y] = onEllipse(w, h, to);
      const back = inner(from);
      const near = inner(to);
      return `${points([onEllipse(w, h, from)], false)}A${n(w / 2)} ${n(h / 2)} 0 ${large} 1 ${n(x)} ${n(y)}L${n(near[0])} ${n(near[1])}A${n(w / 2 - a)} ${n(h / 2 - a)} 0 ${large} 0 ${n(back[0])} ${n(back[1])}Z`;
    },
    teardrop: (w, h, adjust) => {
      const far = cap(adjust('adj', 1), 2);
      const tip: [number, number] = [w / 2 + (w / 2) * far, h / 2 - (h / 2) * far];
      return `M0 ${n(h / 2)}A${n(w / 2)} ${n(h / 2)} 0 0 1 ${n(w / 2)} 0Q${n((w / 2 + tip[0]) / 2)} 0 ${n(tip[0])} ${n(tip[1])}Q${n(w)} ${n((h / 2 + tip[1]) / 2)} ${n(w)} ${n(h / 2)}A${n(w / 2)} ${n(h / 2)} 0 0 1 ${n(w / 2)} ${n(h)}A${n(w / 2)} ${n(h / 2)} 0 0 1 0 ${n(h / 2)}Z`;
    },
    heart: (w, h) => `M${n(w / 2)} ${n(h / 4)}C${n(w * 0.7083)} ${n(-h / 3)} ${n(w * 1.5208)} ${n(h / 4)} ${n(w / 2)} ${n(h)}C${n(-w * 0.5208)} ${n(h / 4)} ${n(w * 0.2917)} ${n(-h / 3)} ${n(w / 2)} ${n(h / 4)}Z`,
    lightningBolt: (w, h) => points(([[8472, 0], [12860, 6080], [11050, 6797], [16577, 12007], [14767, 12877], [21600, 21600], [10012, 14915], [12222, 13987], [5022, 9705], [7602, 8382], [0, 3890]] as const).map(([x, y]) => [(x / 21600) * w, (y / 21600) * h] as const)),
    moon: (w, h, adjust) => {
      const a = w * cap(adjust('adj', 0.5), 0.875);
      return `M${n(w)} 0A${n(w)} ${n(h / 2)} 0 0 0 ${n(w)} ${n(h)}Q${n(2 * a - w)} ${n(h / 2)} ${n(w)} 0Z`;
    },
    can: (w, h, adjust) => {
      const y = Math.min(h / 2, (Math.min(w, h) * adjust('adj', 0.25)) / 2);
      return `M0 ${n(y)}A${n(w / 2)} ${n(y)} 0 0 1 ${n(w)} ${n(y)}L${n(w)} ${n(h - y)}A${n(w / 2)} ${n(y)} 0 0 1 0 ${n(h - y)}ZM0 ${n(y)}A${n(w / 2)} ${n(y)} 0 0 0 ${n(w)} ${n(y)}`;
    },
    flowChartMagneticDisk: (w, h) => `M0 ${n(h / 6)}A${n(w / 2)} ${n(h / 6)} 0 0 1 ${n(w)} ${n(h / 6)}L${n(w)} ${n((h * 5) / 6)}A${n(w / 2)} ${n(h / 6)} 0 0 1 0 ${n((h * 5) / 6)}ZM0 ${n(h / 6)}A${n(w / 2)} ${n(h / 6)} 0 0 0 ${n(w)} ${n(h / 6)}`,
    cloud: (w, h) => {
      const c = (rx: number, ry: number, tx: number, ty: number): string => `A${n(rx * w)} ${n(ry * h)} 0 0 1 ${n(tx * w)} ${n(ty * h)}`;
      return `M${n(0.09 * w)} ${n(0.35 * h)}${c(0.16, 0.2, 0.32, 0.11)}${c(0.13, 0.17, 0.52, 0.07)}${c(0.12, 0.14, 0.7, 0.06)}${c(0.14, 0.18, 0.885, 0.21)}${c(0.13, 0.18, 0.96, 0.46)}${c(0.15, 0.2, 0.84, 0.76)}${c(0.13, 0.17, 0.64, 0.87)}${c(0.16, 0.2, 0.39, 0.92)}${c(0.17, 0.2, 0.135, 0.81)}${c(0.1, 0.13, 0.05, 0.6)}${c(0.1, 0.14, 0.09, 0.35)}Z`;
    },
    wedgeRectCallout: (w, h, adjust) => callout(w, h, adjust, 0),
    wedgeRoundRectCallout: (w, h, adjust) => callout(w, h, adjust, Math.min(w, h) * cap(adjust('adj3', 0.16667), 0.5)),
    wedgeEllipseCallout: (w, h, adjust) => {
      const x = w * adjust('adj1', -0.20833);
      const y = h * adjust('adj2', 0.625);
      const angle = (Math.atan2(y * w, x * h) * 180) / Math.PI;
      const from = onEllipse(w, h, (Math.atan2(h * Math.sin(((angle + 11) * Math.PI) / 180), w * Math.cos(((angle + 11) * Math.PI) / 180)) * 180) / Math.PI);
      const to = onEllipse(w, h, (Math.atan2(h * Math.sin(((angle - 11) * Math.PI) / 180), w * Math.cos(((angle - 11) * Math.PI) / 180)) * 180) / Math.PI);
      return `M${n(w / 2 + x)} ${n(h / 2 + y)}L${n(from[0])} ${n(from[1])}A${n(w / 2)} ${n(h / 2)} 0 1 1 ${n(to[0])} ${n(to[1])}Z`;
    },
    leftBracket: (w, h, adjust) => {
      const y = Math.min(h / 2, Math.min(w, h) * adjust('adj', 0.08333));
      return `M${n(w)} ${n(h)}A${n(w)} ${n(y)} 0 0 1 0 ${n(h - y)}L0 ${n(y)}A${n(w)} ${n(y)} 0 0 1 ${n(w)} 0`;
    },
    rightBracket: (w, h, adjust) => {
      const y = Math.min(h / 2, Math.min(w, h) * adjust('adj', 0.08333));
      return `M0 0A${n(w)} ${n(y)} 0 0 1 ${n(w)} ${n(y)}L${n(w)} ${n(h - y)}A${n(w)} ${n(y)} 0 0 1 0 ${n(h)}`;
    },
    leftBrace: (w, h, adjust) => brace(w, h, adjust, true),
    rightBrace: (w, h, adjust) => brace(w, h, adjust, false),
    line: (w, h) => points([[0, 0], [w, h]], false),
    straightConnector1: (w, h) => points([[0, 0], [w, h]], false),
    bentConnector2: (w, h) => points([[0, 0], [w, 0], [w, h]], false),
    bentConnector3: (w, h, adjust) => points([[0, 0], [w * adjust('adj1', 0.5), 0], [w * adjust('adj1', 0.5), h], [w, h]], false),
    bentConnector4: (w, h, adjust) => points([[0, 0], [w * adjust('adj1', 0.5), 0], [w * adjust('adj1', 0.5), h * adjust('adj2', 0.5)], [w, h * adjust('adj2', 0.5)], [w, h]], false),
    bentConnector5: (w, h, adjust) => points([[0, 0], [w * adjust('adj1', 0.5), 0], [w * adjust('adj1', 0.5), h * adjust('adj2', 0.5)], [w * adjust('adj3', 0.5), h * adjust('adj2', 0.5)], [w * adjust('adj3', 0.5), h], [w, h]], false),
    curvedConnector2: (w, h) => `M0 0C${n(w / 2)} 0 ${n(w)} ${n(h / 2)} ${n(w)} ${n(h)}`,
    curvedConnector3: (w, h, adjust) => {
      const x = w * adjust('adj1', 0.5);
      return `M0 0C${n(x / 2)} 0 ${n(x)} ${n(h / 4)} ${n(x)} ${n(h / 2)}C${n(x)} ${n(h * 0.75)} ${n((x + w) / 2)} ${n(h)} ${n(w)} ${n(h)}`;
    },
  }),
);

function brace(w: number, h: number, adjust: Adjust, left: boolean): string {
  const y = Math.min(h / 4, Math.min(w, h) * adjust('adj1', 0.08333));
  const middle = h * cap(adjust('adj2', 0.5), 1);
  const x = (value: number): string => n(left ? w - value : value);
  const sweep = left ? 0 : 1;
  const other = left ? 1 : 0;
  const r = `${n(w / 2)} ${n(y)} 0 0`;
  return `M${x(0)} 0A${r} ${sweep} ${x(w / 2)} ${n(y)}L${x(w / 2)} ${n(middle - y)}A${r} ${other} ${x(w)} ${n(middle)}A${r} ${other} ${x(w / 2)} ${n(middle + y)}L${x(w / 2)} ${n(h - y)}A${r} ${sweep} ${x(0)} ${n(h)}`;
}

export const isKnownPreset = (name: string): boolean => PRESETS.has(name);

/** The adjustments a file gives a named shape, as fractions (PowerPoint counts in hundred-thousandths). */
export function adjustments(geometry: XmlElement | undefined): Adjust {
  const values = new Map<string, number>();
  const list = geometry && elements(geometry).find((child) => localName(child.name) === 'avLst');
  for (const guide of list ? elements(list).slice(0, 20) : []) {
    const match = /^val\s+(-?\d+(?:\.\d+)?)$/.exec((guide.attributes.fmla ?? '').trim());
    if (match) values.set(guide.attributes.name ?? '', Math.min(1000, Math.max(-1000, Number(match[1]) / 100_000)));
  }
  // A shape with one adjustment calls it "adj"; some writers "adj1".
  return (name, otherwise) => values.get(name) ?? (name === 'adj' ? values.get('adj1') : name === 'adj1' ? values.get('adj') : undefined) ?? otherwise;
}

/** The outline of a named shape in a box; null for one Evora has no outline for. */
export function presetPaths(name: string, width: number, height: number, adjust: Adjust): Subpath[] | null {
  const preset = PRESETS.get(name);
  return preset ? parsePathData(preset(width, height, adjust)) : null;
}

// --------------------------------------------------------------- drawn shapes

const DEGREE = 60_000;

/** The file's formulas: each a name for a value worked out from the ones before it. */
function guides(geometry: XmlElement, w: number, h: number): (word: string | undefined) => number {
  const short = Math.min(w, h);
  const values = new Map<string, number>(
    Object.entries({ l: 0, t: 0, r: w, b: h, w, h, hc: w / 2, vc: h / 2, ss: short, ls: Math.max(w, h), cd2: 180 * DEGREE, cd4: 90 * DEGREE, cd8: 45 * DEGREE, '3cd4': 270 * DEGREE, '3cd8': 135 * DEGREE, '5cd8': 225 * DEGREE, '7cd8': 315 * DEGREE }),
  );
  for (const by of [2, 3, 4, 5, 6, 8, 10, 12, 16, 32]) {
    values.set(`wd${by}`, w / by);
    values.set(`hd${by}`, h / by);
    values.set(`ssd${by}`, short / by);
  }
  const at = (word: string | undefined): number => {
    if (word === undefined) return 0;
    const value = values.get(word) ?? Number(word);
    return Number.isFinite(value) ? Math.min(1e12, Math.max(-1e12, value)) : 0;
  };
  const rad = (angle: number): number => (angle / DEGREE / 180) * Math.PI;
  const formula = (text: string): number => {
    const [op, a, b, c] = text.trim().split(/\s+/);
    const [x, y, z] = [at(a), at(b), at(c)];
    switch (op) {
      case 'val': return x;
      case '*/': return z === 0 ? 0 : (x * y) / z;
      case '+-': return x + y - z;
      case '+/': return z === 0 ? 0 : (x + y) / z;
      case '?:': return x > 0 ? y : z;
      case 'abs': return Math.abs(x);
      case 'at2': return (Math.atan2(y, x) * 180 * DEGREE) / Math.PI;
      case 'cos': return x * Math.cos(rad(y));
      case 'sin': return x * Math.sin(rad(y));
      case 'tan': return x * Math.tan(rad(y));
      case 'cat2': return x * Math.cos(Math.atan2(z, y));
      case 'sat2': return x * Math.sin(Math.atan2(z, y));
      case 'max': return Math.max(x, y);
      case 'min': return Math.min(x, y);
      case 'mod': return Math.hypot(x, y, z);
      case 'pin': return y < x ? x : y > z ? z : y;
      case 'sqrt': return Math.sqrt(Math.max(0, x));
      default: return 0;
    }
  };
  let left = MAX_GUIDES;
  for (const tag of ['avLst', 'gdLst']) {
    const list = elements(geometry).find((child) => localName(child.name) === tag);
    for (const guide of list ? elements(list) : []) {
      if (left-- <= 0) break;
      values.set(guide.attributes.name ?? '', formula(guide.attributes.fmla ?? ''));
    }
  }
  return at;
}

/** The outline of a drawn shape, stretched to its box. Null when there is nothing in it, or too much. */
export function customPaths(geometry: XmlElement, width: number, height: number, emuWidth: number, emuHeight: number): Subpath[] | null {
  const list = elements(geometry).find((child) => localName(child.name) === 'pathLst');
  const all = list ? elements(list).filter((child) => localName(child.name) === 'path') : [];
  // One outline is often written twice, once to fill and once to stroke: the one with the stroke is it.
  const stroked = all.filter((path) => !['0', 'false'].includes(path.attributes.stroke ?? '1'));
  const out: Subpath[] = [];
  let left = MAX_SHAPE_POINTS;
  const value = guides(geometry, emuWidth, emuHeight);
  for (const path of stroked.length > 0 ? stroked : all) {
    const pw = Number(path.attributes.w) || emuWidth;
    const ph = Number(path.attributes.h) || emuHeight;
    const sx = pw > 0 ? width / pw : 0;
    const sy = ph > 0 ? height / ph : 0;
    let current: Subpath | null = null;
    let at = { x: 0, y: 0 };
    const start = (): Subpath => {
      if (!current) {
        current = { curves: [], closed: false, start: at };
        out.push(current);
      }
      return current;
    };
    for (const step of elements(path)) {
      if (left-- <= 0) return null;
      const pts = elements(step).slice(0, 3).map((point) => ({ x: value(point.attributes.x) * sx, y: value(point.attributes.y) * sy }));
      const [a, b, c] = pts;
      switch (localName(step.name)) {
        case 'moveTo':
          current = null;
          at = a ?? at;
          break;
        case 'lnTo':
          if (a) {
            start().curves.push({ p0: at, p1: at, p2: a, p3: a });
            at = a;
          }
          break;
        case 'cubicBezTo':
          if (a && b && c) {
            start().curves.push({ p0: at, p1: a, p2: b, p3: c });
            at = c;
          }
          break;
        case 'quadBezTo':
          if (a && b) {
            const third = (p: number, q: number): number => p + ((q - p) * 2) / 3;
            start().curves.push({ p0: at, p1: { x: third(at.x, a.x), y: third(at.y, a.y) }, p2: { x: third(b.x, a.x), y: third(b.y, a.y) }, p3: b });
            at = b;
          }
          break;
        case 'arcTo': {
          const rx = Math.abs(value(step.attributes.wR)) * sx;
          const ry = Math.abs(value(step.attributes.hR)) * sy;
          const from = value(step.attributes.stAng) / DEGREE;
          const sweep = Math.min(360, Math.max(-360, value(step.attributes.swAng) / DEGREE));
          if (rx <= 0 || ry <= 0 || sweep === 0) break;
          const own = (angle: number): number => {
            const r = (angle * Math.PI) / 180;
            return Math.atan2(rx * Math.sin(r), ry * Math.cos(r));
          };
          const t0 = own(from);
          const middle = { x: at.x - rx * Math.cos(t0), y: at.y - ry * Math.sin(t0) };
          // In pieces of at most a quarter turn, so that none is ambiguous.
          const pieces = Math.max(1, Math.ceil(Math.abs(sweep) / 90));
          for (let i = 1; i <= pieces; i++) {
            const t = own(from + (sweep * i) / pieces);
            const to = { x: middle.x + rx * Math.cos(t), y: middle.y + ry * Math.sin(t) };
            start().curves.push(...arcCurves(at, rx, ry, 0, false, sweep > 0, to));
            at = to;
          }
          break;
        }
        case 'close':
          if (current) {
            const done = current as Subpath;
            const first = done.curves[0]?.p0 ?? at;
            if (Math.hypot(first.x - at.x, first.y - at.y) > 0.01) done.curves.push({ p0: at, p1: at, p2: first, p3: first });
            done.closed = true;
            at = first;
            current = null;
          }
          break;
      }
    }
  }
  return out.some((path) => path.curves.length > 0) ? out : null;
}
