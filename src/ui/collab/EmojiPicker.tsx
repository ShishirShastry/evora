import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { searchEmoji } from '../../collab/emoji';
import { Popover } from './Popover';

/** Emoji in a row. */
const COLUMNS = 8;

/**
 * Picks an emoji to react with: the often used ones first, then the list by
 * group, narrowed by typing a name. From the keyboard, the arrow keys go
 * from the search into the emoji and among them.
 */
export function EmojiPicker({ anchor, onPick, onClose }: { anchor: HTMLElement | null; onPick: (code: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const groups = useMemo(() => searchEmoji(query), [query]);
  const all = groups.flatMap((group) => group.entries);
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);

  // Before the popover looks whether it has the focus.
  useEffect(() => search.current?.focus({ preventScroll: true }), []);

  const focusOn = (index: number): void => {
    setActive(index);
    list.current?.querySelectorAll<HTMLElement>('button')[index]?.focus();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    // Keys here are for the picker, not for the canvas or the prototype behind it.
    event.stopPropagation();
    const inList = event.target !== search.current;
    if (!inList) {
      if (event.key === 'ArrowDown' && all.length > 0) {
        event.preventDefault();
        focusOn(0);
      } else if (event.key === 'Enter' && all[0] && query.trim()) {
        event.preventDefault();
        onPick(all[0].code);
      }
      return;
    }
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    if (active + step < 0) search.current?.focus();
    else focusOn(Math.min(all.length - 1, active + step));
  };

  let index = -1;
  return (
    <Popover anchor={anchor} label="Reactions" width={296} onClose={onClose}>
      <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
        <div className="flex-none p-2 pb-1">
          <input
            ref={search}
            type="search"
            className="ev-field w-full"
            aria-label="Search emoji"
            placeholder="Search emoji by name"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
          />
          <p role="status" className="sr-only">
            {query.trim() ? `${all.length} emoji found` : ''}
          </p>
        </div>
        <div ref={list} className="h-[260px] overflow-y-auto px-2 pb-2">
          {all.length === 0 && <p className="m-0 py-6 text-center text-dim">No emoji with that name.</p>}
          {groups.map((group) => (
            <section key={group.name} aria-label={group.name}>
              <h3 className="m-0 pb-1 pt-2 text-[10.5px] font-semibold text-dim">{group.name}</h3>
              <div className="grid grid-cols-8">
                {group.entries.map((entry) => {
                  const at = ++index;
                  return (
                    <button
                      key={entry.code}
                      type="button"
                      tabIndex={at === active ? 0 : -1}
                      aria-label={entry.name}
                      title={entry.name}
                      className="flex h-[34px] items-center justify-center rounded-[6px] border-0 bg-transparent p-0 text-[19px] leading-none hover:bg-hover"
                      onFocus={() => setActive(at)}
                      onClick={() => onPick(entry.code)}
                    >
                      <span aria-hidden="true">{entry.emoji}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>
    </Popover>
  );
}
