import { EASING_TYPES, formatCubicBezier, listVariables, parseCubicBezier, springOf, type Document, type EasingType, type EasingValue, type VariableType } from '../../core';
import { NumberField } from '../components/Fields';

/** What the easings are called, wherever one is chosen for motion. */
export const MOTION_EASING_LABELS: Record<EasingType, string> = {
  LINEAR: 'Linear',
  EASE_IN: 'Ease in',
  EASE_OUT: 'Ease out',
  EASE_IN_OUT: 'Ease in and out',
  EASE_IN_BACK: 'Ease in back',
  EASE_OUT_BACK: 'Ease out back',
  EASE_IN_OUT_BACK: 'Ease in and out back',
  CUSTOM: 'Custom curve',
  GENTLE: 'Spring: gentle',
  QUICK: 'Spring: quick',
  BOUNCY: 'Spring: bouncy',
  SLOW: 'Spring: slow',
  CUSTOM_SPRING: 'Spring: custom',
};

/** Chooses an easing: a named one, a curve as CSS writes it, or a spring by its numbers. `value` null shows that there are several. */
export function EasingEditor({ label, value, disabled = false, onChange }: { label: string; value: EasingValue | null; disabled?: boolean; onChange: (value: EasingValue) => void }) {
  const curve = value?.bezier ?? [0.42, 0, 0.58, 1];
  const spring = springOf({ easing: 'CUSTOM_SPRING', spring: value?.spring });
  const choose = (easing: EasingType): void => onChange({ easing, ...(easing === 'CUSTOM' ? { bezier: [...curve] as [number, number, number, number] } : {}), ...(easing === 'CUSTOM_SPRING' ? { spring } : {}) });
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <select aria-label={label} className="ev-field !w-40 flex-none" disabled={disabled} value={value?.easing ?? 'MIXED'} onChange={(event) => choose(event.currentTarget.value as EasingType)}>
        {!value && <option value="MIXED">Mixed</option>}
        {EASING_TYPES.map((entry) => (
          <option key={entry} value={entry}>
            {MOTION_EASING_LABELS[entry]}
          </option>
        ))}
      </select>
      {value?.easing === 'CUSTOM' && (
        <input
          key={formatCubicBezier(curve)}
          aria-label={`${label} curve as CSS`}
          title="Such as cubic-bezier(0.2, 0.8, 0.2, 1)"
          className="ev-field !w-52 flex-none font-mono text-[11px]"
          defaultValue={formatCubicBezier(curve)}
          disabled={disabled}
          spellCheck={false}
          onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
          onBlur={(event) => {
            const parsed = parseCubicBezier(event.currentTarget.value);
            // What cannot be read goes back to the curve there is.
            if (!parsed) event.currentTarget.value = formatCubicBezier(curve);
            else if (formatCubicBezier(parsed) !== formatCubicBezier(curve)) onChange({ easing: 'CUSTOM', bezier: parsed });
          }}
        />
      )}
      {value?.easing === 'CUSTOM_SPRING' &&
        (['mass', 'stiffness', 'damping'] as const).map((part) => (
          <div key={part} className="w-20 flex-none">
            <NumberField
              label={`${label} spring ${part}`}
              prefix={part === 'mass' ? 'M' : part === 'stiffness' ? 'K' : 'D'}
              value={spring[part]}
              min={part === 'damping' ? 0 : 0.01}
              max={part === 'mass' ? 100 : part === 'stiffness' ? 10000 : 1000}
              disabled={disabled}
              onCommit={(next) => onChange({ easing: 'CUSTOM_SPRING', spring: { ...spring, [part]: next } })}
            />
          </div>
        ))}
    </div>
  );
}

/** Chooses the variable of a type that something follows. Not shown while the file has none. */
export function VariableSelect({ doc, type, label, value, disabled = false, onChange }: { doc: Document; type: VariableType; label: string; value: string | undefined; disabled?: boolean; onChange: (variableId: string | null) => void }) {
  const variables = listVariables(doc).filter((variable) => variable.type === type);
  if (variables.length === 0 && !value) return null;
  return (
    <select aria-label={label} title={label} className={`ev-field !w-32 flex-none ${value ? '!text-accent' : '!text-dim'}`} disabled={disabled} value={value ?? ''} onChange={(event) => onChange(event.currentTarget.value || null)}>
      <option value="">No variable</option>
      {variables.map((variable) => (
        <option key={variable.id} value={variable.id}>
          {variable.name}
        </option>
      ))}
    </select>
  );
}
