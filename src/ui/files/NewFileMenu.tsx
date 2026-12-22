import { useState } from 'react';
import type { FileKind } from '../../core';
import { Icon } from '../components/Icon';
import { PopupMenu } from '../components/Menu';

/** The kinds of file that can be started, as the menu lists them. */
const NEW_FILES: readonly { kind: FileKind; label: string }[] = [
  { kind: 'DESIGN', label: 'Design file' },
  { kind: 'WHITEBOARD', label: 'Whiteboard' },
  { kind: 'SLIDES', label: 'Slides' },
];

/** The arrow beside a "New file" button: starts a file of another kind. */
export function NewFileMenu({ label = 'New file of another kind', disabled, onCreate }: { label?: string; disabled?: boolean; onCreate: (kind: FileKind) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button
        type="button"
        className="ev-button ev-button-primary !px-1.5"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        disabled={disabled}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          setAt({ x: rect.right - 200, y: rect.bottom + 4 });
        }}
      >
        <Icon name="chevronDown" size={12} />
      </button>
      {at && <PopupMenu x={at.x} y={at.y} label="New file" items={NEW_FILES.map(({ kind, label: name }) => ({ label: name, onSelect: () => onCreate(kind) }))} onClose={() => setAt(null)} />}
    </>
  );
}
