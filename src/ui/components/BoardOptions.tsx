import { BOARD_COLORS, ROUTE_LABELS, SHAPE_LABELS, type BoardShape, type ConnectorRoute } from '../../core';
import { Icon, type IconName } from './Icon';

/** The choices a whiteboard's tools and its settings panel share: a colour, a shape, a connector's path. */

const SHAPES: readonly (readonly [BoardShape, IconName])[] = [
  ['RECTANGLE', 'rectangle'],
  ['ROUNDED', 'roundedRectangle'],
  ['ELLIPSE', 'ellipse'],
  ['DIAMOND', 'instance'],
];

const ROUTES: readonly (readonly [ConnectorRoute, IconName])[] = [
  ['ELBOW', 'connector'],
  ['STRAIGHT', 'routeStraight'],
  ['CURVED', 'routeCurved'],
];

export const shapeIcon = (shape: BoardShape): IconName => SHAPES.find(([each]) => each === shape)?.[1] ?? 'rectangle';

export function BoardColors({ label, value, onChange }: { label: string; value: number | null; onChange: (index: number) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap items-center gap-1">
      {BOARD_COLORS.map(({ name, fill, line }, index) => {
        const css = (c: typeof fill): string => `rgb(${Math.round(c.r * 255)} ${Math.round(c.g * 255)} ${Math.round(c.b * 255)})`;
        return (
          <button
            key={name}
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

function IconChoice<T extends string>({ label, value, options, names, onChange }: { label: string; value: T | null; options: readonly (readonly [T, IconName])[]; names: Readonly<Record<T, string>>; onChange: (value: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex items-center gap-0.5">
      {options.map(([option, icon]) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={value === option}
          aria-label={names[option]}
          title={names[option]}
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
  return <IconChoice label="Shape" value={value} options={SHAPES} names={SHAPE_LABELS} onChange={onChange} />;
}

export function ConnectorRoutes({ value, onChange }: { value: ConnectorRoute | null; onChange: (value: ConnectorRoute) => void }) {
  return <IconChoice label="Connector path" value={value} options={ROUTES} names={ROUTE_LABELS} onChange={onChange} />;
}
