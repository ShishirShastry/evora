import { useEffect, useRef, useState, type RefObject } from 'react';

/** The modal boxes that are open, the one on top last. */
const open: RefObject<HTMLElement | null>[] = [];

/** Held weakly: an element of an editor that was closed would keep its document in memory. */
let menuOpener: WeakRef<HTMLElement> | null = null;

/** Where the focus goes back to after the menu that is open now. */
export function rememberOpener(element: HTMLElement | null): void {
  menuOpener = element && new WeakRef(element);
}

/** Where the focus is as a box is about to open: asked while rendering, before a field in the box takes it. */
function focusBefore(): HTMLElement | null {
  const at = typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null);
  return at?.closest('[role="menu"]') ? (menuOpener?.deref() ?? null) : at;
}

const CONTROLS = 'button, [href], input, select, textarea, iframe, [contenteditable="true"], [tabindex]';

/** What Tab stops at in a box, in order. */
export function tabStops(box: Element): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>(CONTROLS)].filter((element) => element.tabIndex >= 0 && !(element as HTMLButtonElement).disabled && !element.closest('[inert]') && (element.getClientRects().length > 0 || element.offsetParent !== null));
}

/**
 * The keyboard in a modal box: focus goes into it when it opens (unless
 * something in it took it), Tab goes round in it, and focus returns to where
 * it was when it closes. A focused button that is taken away or disabled
 * leaves the focus on nothing; Escape and Tab still work then.
 */
export function useModalFocus(box: RefObject<HTMLElement | null>, onClose?: () => void): void {
  const close = useRef(onClose);
  close.current = onClose;
  const [previous] = useState(focusBefore);
  useEffect(() => {
    const element = box.current;
    if (element && !element.contains(document.activeElement)) (element.querySelector<HTMLElement>('[data-autofocus]') ?? tabStops(element)[0] ?? element).focus();
    open.push(box);
    const onKeyDown = (event: KeyboardEvent): void => {
      const inside = box.current;
      if (!inside || open[open.length - 1] !== box || event.defaultPrevented) return;
      const at = document.activeElement;
      const nowhere = at === null || at === document.body;
      // A menu, or a picker beside the box, has the keyboard: it is its own.
      if (!nowhere && !inside.contains(at)) return;
      if (event.key === 'Escape' && nowhere && close.current && !document.querySelector('[role="menu"]')) {
        event.preventDefault();
        event.stopPropagation();
        close.current();
      } else if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) {
        const stops = tabStops(inside);
        const first = stops[0];
        const last = stops[stops.length - 1];
        if (!first || !last) event.preventDefault();
        else if (nowhere || at === inside || (event.shiftKey ? at === first : at === last)) {
          if (at === inside && !event.shiftKey) return;
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      open.splice(open.indexOf(box), 1);
      previous?.focus?.();
    };
  }, [box, previous]);
}
