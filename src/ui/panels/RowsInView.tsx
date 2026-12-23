import { useEffect, useRef, useState, type ReactNode } from 'react';
import { visibleRows } from './LayersPanel';

/**
 * A list of rows of one height that only makes those in view and a few on
 * either side, however long it is.
 */
export function RowsInView({ label, count, rowHeight, maxHeight, active, className, row }: {
  label: string;
  count: number;
  rowHeight: number;
  maxHeight: number;
  /** The row to keep in view as the arrow keys move. */
  active?: number;
  className?: string;
  row: (index: number) => ReactNode;
}) {
  const ref = useRef<HTMLUListElement>(null);
  const [top, setTop] = useState(0);
  const height = Math.min(maxHeight, count * rowHeight);
  // A list that got shorter is not scrolled past its end.
  const { start, end } = visibleRows(count, Math.max(0, Math.min(top, count * rowHeight - height)), height, rowHeight);
  useEffect(() => {
    const list = ref.current;
    if (!list || active === undefined || active < 0) return;
    const at = active * rowHeight;
    if (at < list.scrollTop) list.scrollTop = at;
    else if (at + rowHeight > list.scrollTop + height) list.scrollTop = at + rowHeight - height;
  }, [active, rowHeight, height]);
  return (
    <ul ref={ref} aria-label={label} className={`relative m-0 list-none overflow-y-auto p-0 ${className ?? ''}`} style={{ height }} onScroll={(event) => setTop(event.currentTarget.scrollTop)}>
      <li role="presentation" aria-hidden="true" style={{ height: count * rowHeight }} />
      {Array.from({ length: end - start }, (_, i) => start + i).map((index) => (
        <li key={index} aria-setsize={count} aria-posinset={index + 1} className="absolute inset-x-0" style={{ top: index * rowHeight, height: rowHeight }}>
          {row(index)}
        </li>
      ))}
    </ul>
  );
}
