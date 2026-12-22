import { BOARD_COLORS, type BoardShape, type ConnectorRoute } from '../../core';
import { Icon, type IconName } from './Icon';

/** The choices a whiteboard's tools and its settings panel share: a colour, a shape, a connector's path. */

/** (Names for the screen, which are translated; layers are named in English, by the core.) */
const SHAPES: readonly (readonly [BoardShape, IconName, string])[] = [
  ['RECTANGLE', 'rectangle', 'Rectangle'],
  ['ROUNDED', 'roundedRectangle', 'Rounded rectangle'],
  ['ELLIPSE', 'ellipse', 'Ellipse'],
  ['DIAMOND', 'instance', 'Diamond'],
];

const ROUTES: readonly (readonly [ConnectorRoute, IconName, string])[] = [
  ['ELBOW', 'connector', 'Elbow'],
  ['STRAIGHT', 'routeStraight', 'Straight'],
  ['CURVED', 'routeCurved', 'Curved'],
];

/** The names of `BOARD_COLORS`, in their order. */
const COLOR_NAMES: readonly string[] = ['Yellow', 'Orange', 'Red', 'Pink', 'Purple', 'Blue', 'Teal', 'Green', 'Gray', 'White'];

export const shapeName = (shape: BoardShape): string => SHAPES.find(([each]) => each === shape)?.[2] ?? 'Shape';
export const shapeIcon = (shape: BoardShape): IconName => SHAPES.find(([each]) => each === shape)?.[1] ?? 'rectangle';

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

function IconChoice<T extends string>({ label, value, options, onChange }: { label: string; value: T | null; options: readonly (readonly [T, IconName, string])[]; onChange: (value: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex items-center gap-0.5">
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
          <Icon name={icon} />
        </button>
      ))}
    </div>
  );
}

export function BoardShapes({ value, onChange }: { value: BoardShape | null; onChange: (value: BoardShape) => void }) {
  return <IconChoice label="Shape" value={value} options={SHAPES} onChange={onChange} />;
}

export function ConnectorRoutes({ value, onChange }: { value: ConnectorRoute | null; onChange: (value: ConnectorRoute) => void }) {
  return <IconChoice label="Connector path" value={value} options={ROUTES} onChange={onChange} />;
}
