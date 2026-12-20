import { useRef, useState } from 'react';
import { ease, formatCubicBezier, parseCubicBezier, type Transition } from '../../core';

/**
 * A transition's easing as a graph: time along, progress up. A custom curve
 * has two handles to drag (they may go above and below the box, for
 * overshoot), and a field that takes CSS (`cubic-bezier(…)` or a keyword) and
 * shows the curve as CSS for copying. Any other easing, springs included, is
 * drawn as it moves, so the shape can be seen before playing it.
 */

const SIZE = 120;
const PAD = 36;
const Y0 = PAD + SIZE;
const toX = (x: number): number => x * SIZE;
const toY = (y: number): number => Y0 - y * SIZE;

export function CurveEditor({ label, transition, onChange }: { label: string; transition: Transition; onChange: (next: Transition) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const [dragging, setDragging] = useState<0 | 1 | null>(null);
  const [problem, setProblem] = useState(false);
  const custom = transition.easing === 'CUSTOM';
  const [x1, y1, x2, y2] = transition.bezier;
  const points: string[] = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    points.push(`${toX(t).toFixed(1)},${toY(ease(transition, t)).toFixed(1)}`);
  }
  const move = (event: React.PointerEvent): void => {
    if (dragging === null || !svg.current) return;
    const box = svg.current.getBoundingClientRect();
    const scale = box.width / SIZE;
    const x = Math.min(1, Math.max(0, (event.clientX - box.left) / scale / SIZE));
    const y = Math.min(3, Math.max(-2, (Y0 - (event.clientY - box.top) / scale) / SIZE));
    const round = (n: number): number => Math.round(n * 100) / 100;
    const bezier: Transition['bezier'] = dragging === 0 ? [round(x), round(y), x2, y2] : [x1, y1, round(x), round(y)];
    onChange({ ...transition, bezier });
  };
  return (
    <div className="flex flex-col gap-1.5">
      <svg
        ref={svg}
        role="img"
        aria-label={`${label} easing curve`}
        viewBox={`-4 0 ${SIZE + 8} ${SIZE + PAD * 2}`}
        className="h-[110px] w-full rounded-[8px] bg-bg/60"
        onPointerMove={move}
        onPointerUp={() => setDragging(null)}
        onPointerLeave={() => setDragging(null)}
      >
        <rect x={0} y={PAD} width={SIZE} height={SIZE} fill="none" stroke="currentColor" strokeOpacity={0.15} />
        {custom && (
          <>
            <line x1={toX(0)} y1={toY(0)} x2={toX(x1)} y2={toY(y1)} stroke="currentColor" strokeOpacity={0.4} />
            <line x1={toX(1)} y1={toY(1)} x2={toX(x2)} y2={toY(y2)} stroke="currentColor" strokeOpacity={0.4} />
          </>
        )}
        <polyline points={points.join(' ')} fill="none" stroke="var(--ev-accent)" strokeWidth={2} />
        {custom &&
          ([0, 1] as const).map((handle) => (
            <circle
              key={handle}
              data-handle={handle}
              aria-label={`${label} curve handle ${handle + 1}`}
              cx={toX(handle === 0 ? x1 : x2)}
              cy={toY(handle === 0 ? y1 : y2)}
              r={5}
              fill="var(--ev-accent)"
              className="cursor-grab"
              onPointerDown={(event) => {
                (event.currentTarget.ownerSVGElement as SVGSVGElement).setPointerCapture?.(event.pointerId);
                setDragging(handle);
              }}
            />
          ))}
      </svg>
      {custom && (
        <>
          <input
            key={formatCubicBezier(transition.bezier)}
            aria-label={`${label} curve as CSS`}
            className="ev-field w-full font-mono text-[11px]"
            defaultValue={formatCubicBezier(transition.bezier)}
            spellCheck={false}
            onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
            onBlur={(event) => {
              const parsed = parseCubicBezier(event.currentTarget.value);
              setProblem(parsed === null);
              if (parsed) onChange({ ...transition, bezier: parsed });
            }}
          />
          {problem && (
            <p role="alert" className="m-0 leading-[1.45] text-danger">
              Paste a CSS curve such as cubic-bezier(0.2, 0.8, 0.2, 1) or ease-in-out.
            </p>
          )}
        </>
      )}
    </div>
  );
}
