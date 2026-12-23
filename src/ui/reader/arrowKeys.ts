import { readerOn } from '../../state/reader';
import { tabStops } from '../components/useModalFocus';

/**
 * The arrow keys, Home and End in a row of tabs or a toolbar, as assistive
 * technology tells people to expect. In the editor the arrow keys move the
 * selected layers, also while a button has the focus, so there this waits for
 * screen reader support to be on; in a dialog it always works.
 */
export function moveInRow(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  const target = event.target instanceof HTMLElement ? event.target : null;
  const tab = target?.closest<HTMLElement>('[role="tab"]') ?? null;
  const row = tab?.closest<HTMLElement>('[role="tablist"]') ?? target?.closest<HTMLElement>('button')?.closest<HTMLElement>('[role="toolbar"]') ?? null;
  if (!row || !target || (!readerOn() && !row.closest('[aria-modal="true"]'))) return;
  const stops = tab ? [...row.querySelectorAll<HTMLElement>('[role="tab"]')] : tabStops(row);
  const at = stops.indexOf(tab ?? (target.closest('button') as HTMLElement));
  const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: stops.length - 1 }[event.key];
  if (at < 0 || to === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  const next = stops[(to + stops.length) % stops.length] as HTMLElement;
  next.focus();
  if (tab) next.click();
}
