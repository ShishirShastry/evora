import type { ReactNode } from 'react';
import { useReadOnly } from '../collab/EditorChrome';

/** Fields that change the design: for someone who may only view, their values to read, plainly not to change. */
export function ViewerFields({ children }: { children: ReactNode }) {
  const readOnly = useReadOnly();
  if (!readOnly) return children;
  return (
    <>
      <p className="m-0 border-b border-line px-3 py-2 text-[11px] leading-relaxed text-dim">You can only view this file, so these values cannot be changed.</p>
      <fieldset disabled aria-label="Design values, view only" className="ev-viewer m-0 min-w-0 border-0 p-0">
        {children}
      </fieldset>
    </>
  );
}
