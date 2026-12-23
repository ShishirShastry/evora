import type { ReactNode } from 'react';
import { BOARD_COLORS, boardOutline, outlineShape, segmentCubic, STAMP_SIZE, stampParts, type BoardShape, type BoardStamp, type ConnectorRoute, type VectorNetwork } from '../../core';
import { Icon, type IconName } from './Icon';

/** The choices a whiteboard's tools and its settings panel share: a colour, a shape, a connector's path. */

/** The shapes, with their icons; those without one are shown by their outline. (Names for the screen, which are translated; layers are named in English, by the core.) */
const SHAPES: readonly (readonly [BoardShape, IconName | null, string])[] = [
  ['RECTANGLE', 'rectangle', 'Rectangle'],
  ['ROUNDED', 'roundedRectangle', 'Rounded rectangle'],
  ['ELLIPSE', 'ellipse', 'Ellipse'],
  ['DIAMOND', 'instance', 'Diamond'],
  ['TRIANGLE', null, 'Triangle'],
  ['TRIANGLE_DOWN', null, 'Triangle pointing down'],
  ['PARALLELOGRAM', null, 'Parallelogram'],
  ['TRAPEZOID', null, 'Trapezoid'],
  ['PENTAGON', null, 'Pentagon'],
  ['HEXAGON', null, 'Hexagon'],
  ['OCTAGON', null, 'Octagon'],
  ['STAR', null, 'Star'],
  ['PLUS', null, 'Plus'],
  ['CHEVRON', null, 'Chevron'],
  ['ARROW_LEFT', null, 'Left arrow'],
  ['ARROW_RIGHT', null, 'Right arrow'],
  ['CYLINDER', null, 'Database'],
  ['DOCUMENT', null, 'Document'],
  ['FOLDER', null, 'Folder'],
  ['PROCESS', null, 'Predefined process'],
  ['MANUAL_INPUT', null, 'Manual input'],
  ['SHIELD', null, 'Shield'],
  ['SPEECH', null, 'Speech bubble'],
];

const ROUTES: readonly (readonly [ConnectorRoute, IconName, string])[] = [
  ['ELBOW', 'connector', 'Elbow'],
  ['STRAIGHT', 'routeStraight', 'Straight'],
  ['CURVED', 'routeCurved', 'Curved'],
];

/** The names of `BOARD_COLORS`, in their order. */
const COLOR_NAMES: readonly string[] = ['Yellow', 'Orange', 'Red', 'Pink', 'Purple', 'Blue', 'Teal', 'Green', 'Gray', 'White'];

export const shapeName = (shape: BoardShape): string => SHAPES.find(([each]) => each === shape)?.[2] ?? 'Shape';

/** A shape as an icon of 16 by 16. */
export function ShapeIcon({ shape }: { shape: BoardShape }) {
  const icon = SHAPES.find(([each]) => each === shape)?.[1];
  const outline = icon ? null : outlineShape(shape);
  if (!outline) return <Icon name={icon ?? 'rectangle'} />;
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d={networkSvg(boardOutline(outline.path, 11, shape === 'ARROW_LEFT' || shape === 'ARROW_RIGHT' ? 9 : 10.5))} transform="translate(2.5 2.75)" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** A network of paths, each segment following the one before, as an SVG path. */
function networkSvg(network: VectorNetwork): string {
  let last = -1;
  return network.segments
    .map((segment, index) => {
      const { p0, p1, p2, p3 } = segmentCubic(network, index);
      const start = segment.start === last ? '' : `M${p0.x} ${p0.y}`;
      last = segment.end;
      return `${start}C${p1.x} ${p1.y} ${p2.x} ${p2.y} ${p3.x} ${p3.y}`;
    })
    .join('');
}

export function BoardColors({ label, value, onChange }: { label: string; value: number | null; onChange: (index: number) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap items-center gap-1">
      {BOARD_COLORS.map(({ name: key, fill, line }, index) => {
        const name = COLOR_NAMES[index] ?? key;
        const css = (c: typeof fill): string => `rgb(${Math.round(c.r * 255)} ${Math.round(c.g * 255)} ${Math.round(c.b * 255)})`;
        return (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={value === index}
            aria-label={name}
            title={name}
            className={`h-[18px] w-[18px] flex-none cursor-pointer rounded-full border p-0 ${value === index ? 'outline outline-2 outline-offset-1 outline-accent' : ''}`}
            style={{ background: css(fill), borderColor: css(line) }}
            onClick={() => onChange(index)}
          />
        );
      })}
    </div>
  );
}

function IconChoice<T extends string>({ label, value, options, onChange }: { label: string; value: T | null; options: readonly (readonly [T, ReactNode, string])[]; onChange: (value: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex max-w-[366px] flex-wrap items-center gap-0.5">
      {options.map(([option, icon, name]) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={value === option}
          aria-label={name}
          title={name}
          className={`ev-icon-button !h-7 !w-7 ${value === option ? '!bg-hover !text-accent' : ''}`}
          onClick={() => onChange(option)}
        >
          {icon}
        </button>
      ))}
    </div>
  );
}

export function BoardShapes({ value, onChange }: { value: BoardShape | null; onChange: (value: BoardShape) => void }) {
  return <IconChoice label="Shape" value={value} options={SHAPES.map(([shape, , name]) => [shape, <ShapeIcon shape={shape} />, name] as const)} onChange={onChange} />;
}

const STAMPS: readonly (readonly [BoardStamp, string])[] = [
  ['THUMBS_UP', 'Thumbs up'],
  ['THUMBS_DOWN', 'Thumbs down'],
  ['HEART', 'Heart'],
  ['STAR', 'Gold star'],
  ['CHECK', 'Done'],
  ['CROSS', 'Cross'],
  ['QUESTION', 'Question'],
  ['ATTENTION', 'Attention'],
  ['PLUS_ONE', 'Plus one'],
  ['SMILE', 'Smile'],
  ['LAUGH', 'Laugh'],
  ['SURPRISE', 'Surprise'],
  ['FIRE', 'Fire'],
  ['IDEA', 'Idea'],
];

export function StampIcon({ stamp, size = 22 }: { stamp: BoardStamp; size?: number }) {
  return (
    <svg width={size} height={size} viewBox={`0 0 ${STAMP_SIZE} ${STAMP_SIZE}`} aria-hidden="true">
      {stampParts(stamp).map(({ path, color, line }, index) => (
        <path key={index} d={path} fill={line ? 'none' : color} stroke={line ? color : 'none'} strokeWidth={line} strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </svg>
  );
}

export function BoardStamps({ value, onChange }: { value: BoardStamp | null; onChange: (value: BoardStamp) => void }) {
  return <IconChoice label="Stamp" value={value} options={STAMPS.map(([stamp, name]) => [stamp, <StampIcon stamp={stamp} />, name] as const)} onChange={onChange} />;
}

export function ConnectorRoutes({ value, onChange }: { value: ConnectorRoute | null; onChange: (value: ConnectorRoute) => void }) {
  return <IconChoice label="Connector path" value={value} options={ROUTES.map(([route, icon, name]) => [route, <Icon name={icon} />, name] as const)} onChange={onChange} />;
}
