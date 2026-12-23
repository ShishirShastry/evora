import { useEffect, useState, type ReactNode } from 'react';

/** The fields of the website dialog. */

/** A line of text that takes effect when it is left or Enter is pressed. */
export function LineField({ label, value, placeholder, disabled, maxLength, onCommit }: { label: string; value: string; placeholder?: string; disabled?: boolean; maxLength: number; onCommit: (value: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = (): void => {
    const next = text.trim();
    if (next !== value) onCommit(next);
    // What was kept may not be what was typed (an address that is taken).
    setText(value);
  };
  return (
    <input
      aria-label={label}
      className="ev-field min-w-0 flex-1"
      value={text}
      placeholder={placeholder}
      disabled={disabled}
      maxLength={maxLength}
      onChange={(event) => setText(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
      }}
    />
  );
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-20 flex-none text-dim">{label}</span>
      {children}
    </div>
  );
}
