import { useEffect, useState } from 'react';
import { Icon } from './Icon';

/** The way out of a screen: an arrow and where it leads, at the top left. */
export function BackButton({ label, onClick, className = '' }: { label: string; onClick: () => void; className?: string }) {
  return (
    <button type="button" className={`ev-button flex-none !gap-1 !pl-2 ${className}`} onClick={onClick}>
      <Icon name="chevronLeft" size={14} />
      {label}
    </button>
  );
}

/** How long something opens before a way back is shown: most files are there sooner, and nothing flashes by. */
const SLOW_MS = 1500;

/** A way back from something that takes long to open. */
export function SlowBack({ label, onClick }: { label: string; onClick: () => void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  return slow ? <BackButton label={label} onClick={onClick} /> : null;
}
