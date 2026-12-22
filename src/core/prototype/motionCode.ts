import type { Keyframe, Motion, MotionProperty, MotionTrack } from '../document/motionTypes';
import { isLayer, type Document, type LayerNode, type NodeId, type RGB } from '../document/schema';
import { getChildIds } from '../scene/tree';
import { EASING_CURVES, isSpring, springDuration, springOf } from './easing';
import { cssName, motionColor } from './motion';

/**
 * A frame's animation as code for the Motion library (motion.dev), in React
 * or plain JavaScript, and as JSON. Positions are written as offsets from
 * where the layer was designed, as in the CSS. Springs are exact: Motion
 * takes easing functions, so the code brings the one Evora uses.
 */

const round = (n: number, digits = 1000): number => {
  const value = Math.round(n * digits) / digits;
  return Object.is(value, -0) ? 0 : value;
};

/** What a property is called in Motion's code. */
function targetName(node: LayerNode, property: MotionProperty): string {
  if (property === 'rotation') return 'rotate';
  if (property === 'cornerRadius') return 'borderRadius';
  if (property === 'fill') return node.type === 'TEXT' ? 'color' : 'backgroundColor';
  return property;
}

function targetValue(node: LayerNode, property: MotionProperty, value: number | RGB): number | string {
  if (typeof value === 'object') return motionColor(value);
  if (property === 'x' || property === 'y') return round(value - node[property]);
  return round(value);
}

/** An easing as Motion takes it: a name, a cubic Bézier or a call of the `spring` function that comes with the code. */
function easeCode(frame: Pick<Keyframe, 'easing' | 'bezier' | 'spring'>): string {
  if (frame.easing === 'LINEAR') return '"linear"';
  if (isSpring(frame.easing)) {
    const { mass, stiffness, damping } = springOf({ easing: frame.easing, spring: frame.spring });
    return `spring(${round(mass)}, ${round(stiffness)}, ${round(damping)}, ${round(springDuration({ mass, stiffness, damping }) / 1000, 10000)})`;
  }
  const curve = (frame.easing === 'CUSTOM' ? frame.bezier : EASING_CURVES[frame.easing]) ?? [0.42, 0, 0.58, 1];
  return `[${curve.map((n) => round(n)).join(', ')}]`;
}

const SPRING_HELPER = `/** A damped spring from 0 to 1, over the time it takes to settle (seconds). */
const spring = (mass, stiffness, damping, settle) => (p) => {
  if (p <= 0 || p >= 1) return p <= 0 ? 0 : 1;
  const t = p * settle;
  const w0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    return 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
  }
  if (zeta === 1) return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  const root = Math.sqrt(zeta * zeta - 1);
  const r1 = -w0 * (zeta - root);
  const r2 = -w0 * (zeta + root);
  return 1 - (r2 * Math.exp(r1 * t) - r1 * Math.exp(r2 * t)) / (r2 - r1);
};`;

/** A track's keyframes from the timeline's start to its end: held before the first and after the last. */
function wholeTrack(track: MotionTrack, duration: number): Keyframe[] {
  const first = track.keyframes[0] as Keyframe;
  const last = track.keyframes[track.keyframes.length - 1] as Keyframe;
  return [
    ...(first.time > 0 ? [{ time: 0, value: first.value, easing: 'LINEAR' as const }] : []),
    ...track.keyframes,
    ...(last.time < duration || track.keyframes.length + (first.time > 0 ? 1 : 0) < 2 ? [{ time: Math.max(duration, last.time), value: last.value, easing: 'LINEAR' as const }] : []),
  ];
}

interface AnimatedLayer {
  node: LayerNode;
  className: string;
  tracks: MotionTrack[];
}

function animatedLayers(doc: Document, frameId: NodeId, motion: Motion): AnimatedLayer[] {
  const used = new Set<string>();
  const out: AnimatedLayer[] = [];
  for (const id of new Set(motion.tracks.map((track) => track.nodeId))) {
    const node = doc.nodes[id];
    // The frame's own place is not animated, as in a prototype.
    const tracks = motion.tracks.filter((track) => track.nodeId === id && track.keyframes.length > 0 && !(id === frameId && (track.property === 'x' || track.property === 'y')));
    if (isLayer(node) && tracks.length > 0) out.push({ node, className: uniqueName(cssName(node.name), used), tracks });
  }
  return out;
}

function uniqueName(base: string, used: Set<string>): string {
  let name = base;
  for (let n = 2; used.has(name); n++) name = `${base}-${n}`;
  used.add(name);
  return name;
}

const indent = (text: string, by: string): string => text.replace(/\n/g, `\n${by}`);

/** What Motion takes for a layer: its values before it starts, where they go, and how. */
function targetAndTransition({ node, tracks }: AnimatedLayer, motion: Motion): { start: string; target: string; transition: string } {
  const duration = Math.max(1, motion.duration);
  const starts: string[] = [];
  const values: string[] = [];
  const eases: string[] = [];
  for (const track of tracks) {
    const frames = wholeTrack(track, duration);
    const name = targetName(node, track.property);
    starts.push(`${name}: ${JSON.stringify(targetValue(node, track.property, (frames[0] as Keyframe).value))}`);
    values.push(`  ${name}: [${frames.map((frame) => JSON.stringify(targetValue(node, track.property, frame.value))).join(', ')}],`);
    eases.push(`  ${name}: { ...timing, times: [${frames.map((frame) => round(frame.time / duration, 100000)).join(', ')}], ease: [${frames.slice(0, -1).map(easeCode).join(', ')}] },`);
  }
  return { start: `{ ${starts.join(', ')} }`, target: `{\n${values.join('\n')}\n}`, transition: `{\n${eases.join('\n')}\n}` };
}

/** The import at the top of the code written, put together here so that it is not taken for one of this file's own. */
const importLine = (name: string, library: string): string => ['import {', name, '} from', `${JSON.stringify(library)};`].join(' ');

const timingCode = (motion: Motion): string =>
  `const timing = { duration: ${round(Math.max(1, motion.duration) / 1000, 10000)}${motion.trigger === 'AFTER_DELAY' && motion.delay > 0 ? `, delay: ${round(motion.delay / 1000, 10000)}` : ''}${motion.loop ? ', repeat: Infinity' : ''} };`;

const usesSpring = (layers: readonly AnimatedLayer[]): boolean => layers.some((layer) => layer.tracks.some((track) => track.keyframes.slice(0, -1).some((frame) => isSpring(frame.easing))));

const componentName = (name: string): string => {
  const words = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const joined = words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('');
  return /^[A-Z]/.test(joined) ? joined : `Frame${joined}`;
};

/** A React component with the frame's animated layers (and what they are in) as `motion` elements. Empty when nothing is animated. */
export function motionReact(doc: Document, frameId: NodeId, motion: Motion): string {
  const layers = animatedLayers(doc, frameId, motion);
  const frame = doc.nodes[frameId];
  if (layers.length === 0 || !isLayer(frame)) return '';
  const byId = new Map(layers.map((layer) => [layer.node.id, layer]));
  const used = new Set(layers.map((layer) => layer.className));

  const write = (id: NodeId, by: string): string => {
    const node = doc.nodes[id];
    if (!isLayer(node)) return '';
    const inner = getChildIds(doc, id)
      .map((child) => write(child, `${by}  `))
      .filter((text) => text !== '')
      .join('\n');
    const layer = byId.get(id);
    if (!layer && inner === '') return '';
    const tag = layer ? 'motion.div' : 'div';
    const className = layer?.className ?? uniqueName(cssName(node.name), used);
    let attributes = ` className="${className}"`;
    if (layer) {
      const { start, target, transition } = targetAndTransition(layer, motion);
      attributes = `\n${by}  className="${className}"\n${by}  initial={${start}}\n${by}  animate={${indent(target, `${by}  `)}}\n${by}  transition={${indent(transition, `${by}  `)}}\n${by}`;
    }
    return inner === '' ? `${by}<${tag}${attributes}${layer ? '' : ' '}/>` : `${by}<${tag}${attributes}>\n${inner}\n${by}</${tag}>`;
  };

  return [
    importLine('motion', 'motion/react'),
    ...(usesSpring(layers) ? [SPRING_HELPER] : []),
    timingCode(motion),
    `// Only the animated layers and what holds them. Their look and place come from your CSS.${motion.trigger === 'NONE' ? '\n// In the prototype this starts with an interaction, not when the frame appears.' : ''}\nexport function ${componentName(frame.name)}() {\n  return (\n${write(frameId, '    ')}\n  );\n}`,
  ].join('\n\n');
}

/** The same animation with Motion's `animate`, for pages without React. Empty when nothing is animated. */
export function motionJavaScript(doc: Document, frameId: NodeId, motion: Motion): string {
  const layers = animatedLayers(doc, frameId, motion);
  if (layers.length === 0) return '';
  return [
    importLine('animate', 'motion'),
    ...(usesSpring(layers) ? [SPRING_HELPER] : []),
    timingCode(motion),
    ...layers.map((layer) => {
      const { target, transition } = targetAndTransition(layer, motion);
      return `animate(".${layer.className}", ${target}, ${transition});`;
    }),
  ].join('\n\n');
}

/** The timeline as data: times in milliseconds, values as designed (colours in hex), each easing with its numbers. Empty when nothing is animated. */
export function motionJson(doc: Document, frameId: NodeId, motion: Motion): string {
  const layers = animatedLayers(doc, frameId, motion);
  if (layers.length === 0) return '';
  const hex = (color: RGB): string => `#${[color.r, color.g, color.b].map((part) => Math.round(Math.min(1, Math.max(0, part)) * 255).toString(16).padStart(2, '0')).join('')}`;
  const easing = (frame: Keyframe): object => {
    if (frame.easing === 'LINEAR') return { type: 'linear' };
    if (isSpring(frame.easing)) return { type: 'spring', ...springOf({ easing: frame.easing, spring: frame.spring }) };
    return { type: 'cubicBezier', points: (frame.easing === 'CUSTOM' ? frame.bezier : EASING_CURVES[frame.easing]) ?? [0.42, 0, 0.58, 1] };
  };
  return JSON.stringify(
    {
      name: doc.nodes[frameId]?.name ?? '',
      duration: motion.duration,
      loop: motion.loop,
      trigger: motion.trigger,
      ...(motion.trigger === 'AFTER_DELAY' ? { delay: motion.delay } : {}),
      layers: layers.map(({ node, tracks }) => ({
        id: node.id,
        name: node.name,
        tracks: tracks.map((track) => ({
          property: track.property,
          keyframes: track.keyframes.map((frame, index) => ({
            time: frame.time,
            value: typeof frame.value === 'object' ? hex(frame.value) : round(frame.value),
            // The easing is that of the way to the next keyframe, so the last has none.
            ...(index < track.keyframes.length - 1 ? { easing: easing(frame) } : {}),
          })),
        })),
      })),
    },
    null,
    2,
  );
}
