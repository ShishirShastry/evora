import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import { rememberOpener } from './useModalFocus';

export type MenuItem =
  | { type?: 'item'; label: string; shortcut?: string; disabled?: boolean; checked?: boolean; danger?: boolean; onSelect: () => void }
  | { type: 'separator' }
  | { type: 'submenu'; label: string; items: MenuItem[] };

interface MenuListProps {
  items: MenuItem[];
  label: string;
  onClose: () => void;
  /** Called when Left is pressed in a submenu, to return to the parent. */
  onBack?: () => void;
  autoFocus?: boolean;
}

function focusSibling(current: HTMLElement, direction: 1 | -1): void {
  const menu = current.closest('[role="menu"]');
  if (!menu) return;
  const items = [...menu.querySelectorAll<HTMLElement>(':scope > [role^="menuitem"]:not([aria-disabled="true"])')];
  const index = items.indexOf(current);
  const next = items[(index + direction + items.length) % items.length];
  next?.focus();
}

const itemsBeside = (current: HTMLElement): HTMLElement[] => [...(current.closest('[role="menu"]')?.querySelectorAll<HTMLElement>(':scope > [role^="menuitem"]:not([aria-disabled="true"])') ?? [])];

function focusEnd(current: HTMLElement, last: boolean): void {
  const items = itemsBeside(current);
  items[last ? items.length - 1 : 0]?.focus();
}

/** The next item that begins with a letter, as in the menus of the system. */
function focusLetter(current: HTMLElement, letter: string): void {
  const items = itemsBeside(current);
  const at = items.indexOf(current);
  const found = [...items.slice(at + 1), ...items.slice(0, at + 1)].find((item) => item.textContent?.trim().toLowerCase().startsWith(letter.toLowerCase()));
  found?.focus();
}

/** Where a submenu hangs off its item: moved up as far as it must be to stay inside the window, and scrolled if taller than it. */
function SubmenuPanel({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ top: -5 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const room = window.innerHeight - 8;
    const over = rect.bottom - (window.innerHeight - 4);
    if (over <= 0) return;
    const lift = Math.min(over, rect.top - 4);
    setStyle(rect.height > room ? { top: -5 - lift, maxHeight: room, overflowY: 'auto' } : { top: -5 - lift });
  }, []);

  return (
    <div ref={ref} className="absolute left-full z-10 pl-1" style={style}>
      {children}
    </div>
  );
}

function MenuList({ items, label, onClose, onBack, autoFocus }: MenuListProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  useEffect(() => {
    if (!autoFocus) return;
    ref.current?.querySelector<HTMLElement>(':scope > [role^="menuitem"]:not([aria-disabled="true"])')?.focus();
  }, [autoFocus]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>, index: number, item: MenuItem): void => {
    const target = event.currentTarget;
    if (event.key === 'ArrowDown') focusSibling(target, 1);
    else if (event.key === 'ArrowUp') focusSibling(target, -1);
    else if (event.key === 'ArrowRight' && item.type === 'submenu') setOpenIndex(index);
    else if (event.key === 'ArrowLeft' && onBack) onBack();
    // The menu is out of the page's order: Tab puts it away, and the focus goes back to what opened it.
    else if (event.key === 'Escape' || event.key === 'Tab') onClose();
    else if (event.key === 'Home' || event.key === 'End') focusEnd(target, event.key === 'End');
    else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) focusLetter(target, event.key);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      // A submenu hangs off the side of its item, where there is no width to fill: its items must not wrap,
      // so that it is as wide as its longest label and shortcut.
      className="ev-popover min-w-[210px] whitespace-nowrap p-1 text-ink"
    >
      {items.map((item, index) => {
        if (item.type === 'separator') return <div key={index} role="separator" className="mx-1 my-1 h-px bg-line" />;
        if (item.type === 'submenu') {
          const open = openIndex === index;
          return (
            <div
              key={index}
              role="menuitem"
              tabIndex={-1}
              aria-haspopup="menu"
              aria-expanded={open}
              className="relative flex h-7 cursor-default items-center justify-between rounded-[6px] px-2.5 outline-none transition-colors duration-100 hover:bg-accent hover:text-accent-ink focus:bg-accent focus:text-accent-ink"
              onMouseEnter={() => setOpenIndex(index)}
              onClick={() => setOpenIndex(index)}
              onKeyDown={(event) => {
                // Keys pressed in the open submenu are its items' own: Enter presses them.
                if (event.target !== event.currentTarget) return;
                if (event.key === 'Enter' || event.key === ' ') {
                  setOpenIndex(index);
                  event.preventDefault();
                } else onKeyDown(event, index, item);
              }}
            >
              <span>{item.label}</span>
              <span className="text-dim">
                <Icon name="chevronRight" size={12} />
              </span>
              {open && (
                <SubmenuPanel>
                  <MenuList
                    items={item.items}
                    label={item.label}
                    onClose={onClose}
                    autoFocus
                    onBack={() => {
                      setOpenIndex(null);
                      ref.current?.querySelectorAll<HTMLElement>(':scope > [role^="menuitem"]')[
                        items.slice(0, index).filter((i) => i.type !== 'separator').length
                      ]?.focus();
                    }}
                  />
                </SubmenuPanel>
              )}
            </div>
          );
        }
        return (
          <button
            key={index}
            type="button"
            role={item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
            aria-checked={item.checked}
            tabIndex={-1}
            aria-disabled={item.disabled ? 'true' : undefined}
            className={`group flex h-7 w-full cursor-default items-center justify-between gap-6 rounded-[6px] border-0 bg-transparent px-2.5 text-left outline-none transition-colors duration-100 ${
              item.disabled
                ? 'text-faint'
                : item.danger
                  ? 'text-danger hover:bg-danger hover:text-white focus:bg-danger focus:text-white'
                  : 'hover:bg-accent hover:text-accent-ink focus:bg-accent focus:text-accent-ink'
            }`}
            onMouseEnter={() => setOpenIndex(null)}
            onClick={(event) => {
              event.stopPropagation();
              if (item.disabled) return;
              onClose();
              item.onSelect();
            }}
            onKeyDown={(event) => onKeyDown(event, index, item)}
          >
            <span className="flex items-center gap-2">
              {item.checked !== undefined && (
                <span className="w-3 text-accent group-hover:text-accent-ink group-focus:text-accent-ink">{item.checked ? <Icon name="check" size={12} /> : null}</span>
              )}
              {item.label}
            </span>
            {item.shortcut && <span className="text-dim group-hover:text-accent-ink/80 group-focus:text-accent-ink/80">{item.shortcut}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Where the focus was when a menu was opened: asked before the menu takes it, and kept for a dialog that one of its items opens. */
function menuOpenedFrom(): HTMLElement | null {
  const from = typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null);
  // A button pressed with the mouse does not get the focus back: Enter and Space are to go on working on the design.
  const kept = from && from !== document.body && (from.tagName !== 'BUTTON' || from.matches(':focus-visible')) ? from : null;
  rememberOpener(kept);
  return kept;
}

interface PopupMenuProps {
  /** Viewport position of the menu's top-left corner. */
  x: number;
  y: number;
  items: MenuItem[];
  label: string;
  onClose: () => void;
}

/** A menu shown at a point: used for context menus and for menus opened from buttons. */
export function PopupMenu({ x, y, items, label, onClose }: PopupMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });

  // Keep the menu inside the window.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPosition({
      left: Math.max(4, Math.min(x, window.innerWidth - rect.width - 4)),
      top: Math.max(4, Math.min(y, window.innerHeight - rect.height - 4)),
    });
  }, [x, y]);

  // Return focus to where it was when the menu closes, unless what was chosen has taken it.
  const [opener] = useState(menuOpenedFrom);
  useEffect(
    () => () => {
      if (document.activeElement === null || document.activeElement === document.body) opener?.focus({ preventScroll: true });
    },
    [opener],
  );

  // In a portal on the body, so no panel's stacking (the tool dock, the canvas) can cover the menu.
  const menu = (
    <div
      className="fixed inset-0 z-50"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div ref={ref} className="absolute" style={position}>
        <MenuList items={items} label={label} onClose={onClose} autoFocus />
      </div>
    </div>
  );
  return typeof document === 'undefined' ? menu : createPortal(menu, document.fullscreenElement ?? document.body);
}
