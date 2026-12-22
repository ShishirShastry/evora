import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}

/** True inside something that covers the whole window (AccessCover): dialogs opened from there go over it. */
export const DialogOverCover = createContext(false);

/** A modal dialog: closes on Escape or a click outside, and returns focus to where it was. */
export function Dialog({ title, onClose, children, footer, width = 420 }: DialogProps) {
  const ref = useRef<HTMLDivElement>(null);
  const overCover = useContext(DialogOverCover);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    // A field marked data-autofocus wins over the Close button that comes before it in the header.
    const focusable = ref.current?.querySelector<HTMLElement>('[data-autofocus]') ?? ref.current?.querySelector<HTMLElement>('button, input');
    (focusable ?? ref.current)?.focus();
    return () => previous?.focus?.();
  }, []);

  const dialog = (
    <div
      className={`ev-backdrop fixed inset-0 flex items-center justify-center p-6 ${overCover ? 'z-[90]' : 'z-50'}`}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="ev-popover flex max-h-full flex-col !rounded-[14px] outline-none"
        style={{ width }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <header className="flex h-12 flex-none items-center justify-between border-b border-line pl-4 pr-2">
          <h2 className="m-0 text-[13px] font-semibold">{title}</h2>
          <button type="button" className="ev-icon-button" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
        {footer && <footer className="flex flex-none justify-end gap-2 border-t border-line px-4 py-3">{footer}</footer>}
      </div>
    </div>
  );
  // In the body, so that a panel it was opened from does not hold it under the tools over the canvas.
  return typeof document === 'undefined' ? dialog : createPortal(dialog, document.body);
}
