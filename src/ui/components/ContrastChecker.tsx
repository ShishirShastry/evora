import { useContext, useState } from 'react';
import { apcaContrast, APCA_THRESHOLDS, backdropOf, nearestPassing, WCAG_THRESHOLDS, wcagCheck, type ContrastCategory, type RGB } from '../../core';
import { EditorContext } from '../editor/EditorContext';
import { hexToRgb, rgbToHex } from './Fields';

const CATEGORY_LABELS: Record<ContrastCategory, string> = { NORMAL: 'Normal text', LARGE: 'Large text', GRAPHICS: 'Graphics' };

/**
 * The contrast checker in the colour picker: the WCAG 2 ratio with its AA and
 * AAA verdicts, and the APCA Lc beside it, against what the selected layer is
 * seen on (worked out from the layers under it, or typed in). Its fix buttons
 * move only the colour's OKLCH lightness, so the hue stays as it was.
 */
export function ContrastChecker({ value, onChange }: { value: RGB; onChange: (color: RGB, phase: 'live' | 'commit') => void }) {
  const context = useContext(EditorContext);
  const state = context?.store.getState();
  const only = state && state.selection.length === 1 ? state.selection[0] : undefined;
  const found = state && only !== undefined ? backdropOf(state.doc, only) : null;
  const [category, setCategory] = useState<ContrastCategory | 'AUTO'>('AUTO');
  const [typed, setTyped] = useState<string | null>(null);
  const [open, setOpen] = useState(true);
  const backdrop: RGB = (typed !== null ? hexToRgb(typed) : null) ?? found?.color ?? { r: 1, g: 1, b: 1 };
  const used: ContrastCategory = category === 'AUTO' ? (found?.category ?? 'NORMAL') : category;
  const check = wcagCheck(value, backdrop, used);
  const lc = apcaContrast(value, backdrop);
  const apcaPass = Math.abs(lc) >= APCA_THRESHOLDS[used];
  const thresholds = WCAG_THRESHOLDS[used];
  const fixTo = (target: number): RGB | null => nearestPassing(value, backdrop, target);
  const badge = (label: string, pass: boolean | null) =>
    pass === null ? null : (
      <span className={`rounded px-1 text-[10px] font-semibold ${pass ? 'bg-[var(--ev-success)] text-white' : 'bg-[var(--ev-danger)] text-white'}`} aria-label={`${label} ${pass ? 'passes' : 'fails'}`}>
        {label} {pass ? '✓' : '✗'}
      </span>
    );
  return (
    <section aria-label="Contrast" className="flex flex-col gap-1.5 border-t border-line pt-2">
      <button type="button" className="flex items-center justify-between text-left text-[11px] font-semibold text-dim" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>Contrast</span>
        <span data-testid="contrast-ratio" className="font-normal text-ink">
          {check.ratio.toFixed(2)}:1 · Lc {Math.round(Math.abs(lc))}
        </span>
      </button>
      {open && (
        <>
          <div className="flex flex-wrap items-center gap-1">
            {badge('AA', check.AA)}
            {badge('AAA', check.AAA)}
            {badge('APCA', apcaPass)}
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-4 w-4 flex-none rounded shadow-[var(--ev-sunk)]" style={{ background: `#${rgbToHex(backdrop)}` }} />
            <label className="ev-input-shell !h-6 flex-1">
              <span className="mr-1 flex-none text-dim">on #</span>
              <input
                aria-label="Backdrop colour"
                title={found?.from ? 'Worked out from the layers under the selection' : 'The page background; type another colour to check against it'}
                className="h-full w-full min-w-0 border-0 bg-transparent p-0 uppercase outline-none"
                maxLength={7}
                spellCheck={false}
                value={typed ?? rgbToHex(backdrop)}
                onChange={(event) => setTyped(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Escape') event.stopPropagation();
                }}
              />
            </label>
            <select aria-label="Contrast category" className="ev-input-shell !h-6 !w-auto text-[11px]" value={category} onChange={(event) => setCategory(event.currentTarget.value as ContrastCategory | 'AUTO')}>
              <option value="AUTO">Auto ({CATEGORY_LABELS[found?.category ?? 'NORMAL']})</option>
              <option value="NORMAL">{CATEGORY_LABELS.NORMAL}</option>
              <option value="LARGE">{CATEGORY_LABELS.LARGE}</option>
              <option value="GRAPHICS">{CATEGORY_LABELS.GRAPHICS}</option>
            </select>
          </div>
          {(!check.AA || check.AAA === false) && (
            <div className="flex items-center gap-1.5">
              {!check.AA && (
                <FixButton label={`Fix for AA (${thresholds.AA}:1)`} color={fixTo(thresholds.AA)} onChange={onChange} />
              )}
              {check.AAA === false && thresholds.AAA !== null && (
                <FixButton label={`Fix for AAA (${thresholds.AAA}:1)`} color={fixTo(thresholds.AAA)} onChange={onChange} />
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function FixButton({ label, color, onChange }: { label: string; color: RGB | null; onChange: (color: RGB, phase: 'live' | 'commit') => void }) {
  if (!color) return <span className="text-[11px] text-dim">No lighter or darker shade reaches it</span>;
  return (
    <button type="button" className="ev-button !h-6 flex items-center gap-1 !px-1.5 text-[11px]" title={`Use #${rgbToHex(color)}`} onClick={() => onChange(color, 'commit')}>
      <span className="h-3 w-3 rounded-sm" style={{ background: `#${rgbToHex(color)}` }} />
      {label}
    </button>
  );
}
