import { useEffect, useRef, useState } from 'react';
import { getAncestorIds, getPageIdOf, isBoardItem, isLayer } from '../../core';
import { TIMER_DONE_MS, timerAt, timerLeft, VOTES_MAX, VOTING_TITLE_MAX, votesUsed, type BoardVoting, type TimerCommand, type VotingResult } from '../../collab/protocol';
import { zoomToSelection } from '../../state/commands';
import type { EditorStore } from '../../state/editorStore';
import { useCollabState } from '../collab/CollabContext';
import { Icon, type IconName } from '../components/Icon';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { clockText, parseMinutes } from './board';
import { useBoard, useBoardState, useOptionalBoard } from './BoardContext';
import { chime } from './chime';

const PRESETS = [1, 3, 5, 10, 15];

/** Whether this person may run the timer and votings, followed as their access changes. */
function useCanRun(): boolean {
  const board = useBoard();
  useCollabState((s) => s.role);
  useEditor((s) => s.readOnly);
  return board.canRun();
}

/** Selects a layer and brings it into view, on its page. */
function goToLayer(store: EditorStore, id: string): void {
  const pageId = getPageIdOf(store.getState().doc, id);
  if (pageId === null) return;
  if (pageId !== store.getState().pageId) store.getState().setPage(pageId);
  store.getState().setSelection([id]);
  zoomToSelection(store);
}

// ------------------------------------------------------------------ in the toolbar

/** The Timer and Voting buttons at the end of the whiteboard's tools. */
export function BoardButtons() {
  return useOptionalBoard() ? <Buttons /> : null;
}

function Buttons() {
  const board = useBoard();
  const panel = useBoardState((s) => s.panel);
  const button = (id: 'timer' | 'voting', icon: IconName, name: string) => (
    <button type="button" className="ev-icon-button !h-8 !w-8 !rounded-[9px]" aria-label={name} aria-expanded={panel === id} title={name} onClick={() => board.setPanel(panel === id ? null : id)}>
      <Icon name={icon} />
    </button>
  );
  return (
    <>
      {button('timer', 'timer', 'Timer')}
      {button('voting', 'vote', 'Voting')}
    </>
  );
}

// ------------------------------------------------------------------ the running timer

/** The time left, over the canvas, for everyone in the file. It ends quietly: "Time's up", and a soft sound unless muted. */
export function TimerPill() {
  return useOptionalBoard() ? <Pill /> : null;
}

function Pill() {
  const board = useBoard();
  const timer = useBoardState((s) => s.timer);
  const sound = useBoardState((s) => s.sound);
  const canRun = useCanRun();
  const [now, setNow] = useState(() => board.now());
  /** The end this person has put away, or whose sound was made. */
  const [closed, setClosed] = useState<number | null>(null);
  const seen = useRef<{ endsAt: number; left: number } | null>(null);

  const endsAt = timer?.endsAt ?? null;
  useEffect(() => {
    setNow(board.now());
    if (endsAt === null) return;
    const timerId = setInterval(() => {
      const time = board.now();
      setNow(time);
      const left = endsAt - time;
      const before = seen.current;
      // Only for someone who saw it run out: not for one who opens the file just after.
      if (left <= 0 && left > -5000 && before?.endsAt === endsAt && before.left > 0 && board.store.getState().sound) chime();
      seen.current = { endsAt, left };
      if (left < -TIMER_DONE_MS) clearInterval(timerId);
    }, 200);
    return () => clearInterval(timerId);
  }, [board, endsAt]);

  const shown = timerAt(timer, now);
  if (!shown || (endsAt !== null && closed === endsAt)) return null;
  const left = timerLeft(shown, now);
  const done = left === 0;
  const paused = endsAt === null;
  const act = (icon: IconName, name: string, action: () => void) => (
    <button type="button" className="ev-icon-button !h-7 !w-7" aria-label={name} title={name} onClick={action}>
      <Icon name={icon} size={14} />
    </button>
  );
  const run = (command: TimerCommand) => () => void board.timer(command);
  return (
    <div role="group" aria-label="Running timer" className={`ev-dock absolute left-7 top-7 z-20 flex items-center gap-0.5 !py-1 !pl-3 !pr-1 ${done ? 'outline outline-2 outline-accent' : ''}`}>
      {done ? (
        <span role="status" className="pr-1.5 text-[13px] font-semibold">
          Time’s up
        </span>
      ) : (
        <span role="timer" aria-label="Time left" className={`min-w-11 pr-1.5 text-[15px] font-semibold tabular-nums ${paused ? 'text-dim' : ''}`}>
          {clockText(left)}
        </span>
      )}
      {paused && <span className="pr-1.5 text-[11px] text-dim">Paused</span>}
      {canRun && !done && (paused ? act('play', 'Resume the timer', run({ action: 'resume' })) : act('pause', 'Pause the timer', run({ action: 'pause' })))}
      {canRun && (
        <button type="button" className="ev-button !h-6 !px-2 text-[11px]" aria-label="Add a minute" title="Add a minute" onClick={run({ action: 'add' })}>
          +1 min
        </button>
      )}
      {act(sound ? 'sound' : 'soundOff', sound ? 'Mute the sound at the end' : 'Play a sound at the end', () => board.setSound(!sound))}
      {canRun ? act('stop', done ? 'Close the timer' : 'Stop the timer', run({ action: 'stop' })) : done && act('close', 'Close the timer', () => setClosed(endsAt))}
    </div>
  );
}

// ------------------------------------------------------------------ the panels

export function BoardPanels() {
  return useOptionalBoard() ? <Panels /> : null;
}

function Panels() {
  const board = useBoard();
  const panel = useBoardState((s) => s.panel);
  const notice = useBoardState((s) => s.notice);
  const ready = useBoardState((s) => s.ready);
  const online = useCollabState((s) => s.status === 'online');
  if (panel === null) return null;
  const title = panel === 'timer' ? 'Timer' : 'Voting';
  return (
    // Not a dialog: work goes on beside it, and the editor's shortcuts wait while one is open.
    <div
      role="region"
      aria-label={title}
      className="ev-popover absolute right-3 top-3 z-20 flex max-h-[calc(100%-90px)] w-[280px] flex-col gap-3 overflow-y-auto p-3"
      onKeyDown={(event) => {
        if (event.key === 'Escape') board.setPanel(null);
      }}
    >
      <div className="flex items-center justify-between">
        <h2 className="m-0 text-[13px] font-semibold">{title}</h2>
        <button type="button" className="ev-icon-button !h-6 !w-6" aria-label="Close" onClick={() => board.setPanel(null)}>
          <Icon name="close" size={12} />
        </button>
      </div>
      {notice && (
        <p role="alert" className="m-0 rounded-[7px] bg-[var(--ev-field)] px-2.5 py-2 leading-relaxed">
          {notice}
        </p>
      )}
      {!ready ? (
        <p className="m-0 leading-relaxed text-dim">{online ? 'The server this file is on needs a newer version of Evora for the timer and voting.' : 'The timer and voting are here once you are connected to this file.'}</p>
      ) : panel === 'timer' ? (
        <TimerPanel />
      ) : (
        <VotingPanel />
      )}
    </div>
  );
}

function TimerPanel() {
  const board = useBoard();
  const timer = useBoardState((s) => s.timer);
  const sound = useBoardState((s) => s.sound);
  const canRun = useCanRun();
  const [text, setText] = useState('5');
  const ms = parseMinutes(text);
  const start = (): void => {
    if (ms !== null) void board.timer({ action: 'start', ms }).then(() => board.store.getState().notice === null && board.setPanel(null));
  };
  return (
    <>
      {canRun ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            start();
          }}
        >
          <div role="group" aria-label="Minutes to choose from" className="flex gap-1">
            {PRESETS.map((minutes) => (
              <button key={minutes} type="button" className="ev-button flex-1 !px-0" aria-pressed={ms === minutes * 60_000} aria-label={minutes === 1 ? '1 minute' : `${minutes} minutes`} onClick={() => setText(String(minutes))}>
                {minutes}
              </button>
            ))}
          </div>
          <label className="flex items-center justify-between gap-3">
            <span className="text-dim">Minutes</span>
            <input className="ev-field h-7 w-24 px-2" value={text} aria-label="Minutes" aria-invalid={ms === null} title="Minutes, or minutes and seconds such as 1:30" onChange={(event) => setText(event.target.value)} />
          </label>
          <button type="submit" className="ev-button ev-button-primary" disabled={ms === null}>
            {timer ? 'Start again' : 'Start timer'}
          </button>
        </form>
      ) : (
        <p className="m-0 leading-relaxed text-dim">People who can edit this file can start a timer. You will see the time left.</p>
      )}
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={sound} onChange={(event) => board.setSound(event.target.checked)} />
        Play a soft sound at the end
      </label>
    </>
  );
}

function VotingPanel() {
  const voting = useBoardState((s) => s.voting);
  const results = useBoardState((s) => s.results);
  const earlier = useBoardState((s) => s.earlier);
  const resultId = useBoardState((s) => s.resultId);
  const canRun = useCanRun();
  const board = useBoard();
  if (voting) return <OpenVoting voting={voting} />;
  const all = [...results, ...earlier];
  const result = all.find((entry) => entry.id === resultId);
  if (result) return <Result result={result} own={results.includes(result)} />;
  return (
    <>
      {canRun ? <NewVoting /> : <p className="m-0 leading-relaxed text-dim">People who can edit this file can start a voting. Everyone who can comment can vote.</p>}
      {all.length > 0 && (
        <section aria-label="Results" className="flex flex-col gap-1">
          <h3 className="m-0 text-[11px] font-semibold text-dim">Results</h3>
          {all.map((entry) => (
            <button key={entry.id} type="button" className="flex items-baseline justify-between gap-2 rounded-[6px] border-0 bg-transparent px-1.5 py-1 text-left text-ink hover:bg-hover" onClick={() => board.showResult(entry.id)}>
              <span className="min-w-0 truncate">{entry.title}</span>
              <span className="flex-none text-[11px] text-dim">{new Date(entry.endedAt).toLocaleDateString()}</span>
            </button>
          ))}
        </section>
      )}
    </>
  );
}

function NewVoting() {
  const board = useBoard();
  const [title, setTitle] = useState('');
  const [votes, setVotes] = useState('3');
  const count = Number(votes);
  const valid = title.trim() !== '' && Number.isInteger(count) && count >= 1 && count <= VOTES_MAX;
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) void board.start(title.trim(), count);
      }}
    >
      <label className="flex flex-col gap-1">
        <span className="text-dim">What is it about?</span>
        <input className="ev-field h-7 px-2" value={title} maxLength={VOTING_TITLE_MAX} aria-label="Title of the voting" placeholder="Best idea" onChange={(event) => setTitle(event.target.value)} />
      </label>
      <label className="flex items-center justify-between gap-3">
        <span className="text-dim">Votes per person</span>
        <input className="ev-field h-7 w-16 px-2" type="number" min={1} max={VOTES_MAX} value={votes} aria-label="Votes per person" onChange={(event) => setVotes(event.target.value)} />
      </label>
      <button type="submit" className="ev-button ev-button-primary" disabled={!valid}>
        Start voting
      </button>
    </form>
  );
}

function OpenVoting({ voting }: { voting: BoardVoting }) {
  const board = useBoard();
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const clicking = useBoardState((s) => s.clicking);
  const waiting = useBoardState((s) => s.waiting);
  const online = useCollabState((s) => s.status === 'online' || s.docId === null);
  const shared = useCollabState((s) => s.docId !== null);
  const canRun = useCanRun();
  const left = Math.max(0, voting.perPerson - votesUsed(voting.mine));
  // With the text on a note selected, the note.
  const only = selection.length === 1 ? (selection[0] as string) : null;
  const selected = only === null ? undefined : doc.nodes[[only, ...getAncestorIds(doc, only)].find((id) => isBoardItem(doc.nodes[id])) ?? only];
  return (
    <>
      <div>
        <p className="m-0 break-words text-[13px] font-semibold">{voting.title}</p>
        <p role="status" className="m-0 mt-1 text-dim">
          {left} of {voting.perPerson} votes left
        </p>
      </div>
      <button type="button" className={`ev-button ${clicking ? '' : 'ev-button-primary'}`} aria-pressed={clicking} onClick={() => board.setClicking(!clicking)}>
        {clicking ? 'Stop clicking to vote' : 'Click to vote'}
      </button>
      {clicking && <p className="m-0 text-[11px] leading-relaxed text-dim">Click a layer to vote for it. Hold Alt and click to take a vote back.</p>}
      {!clicking && isLayer(selected) && (
        <button type="button" className="ev-button min-w-0" disabled={left === 0} onClick={() => board.vote(selected.id, 1)}>
          <span className="truncate">Vote for {selected.name}</span>
        </button>
      )}
      {Object.keys(voting.mine).length > 0 && (
        <ul aria-label="Your votes" className="m-0 flex list-none flex-col gap-0.5 p-0">
          {Object.entries(voting.mine).map(([id, votes]) => {
            const node = doc.nodes[id];
            const name = isLayer(node) ? node.name : null;
            return (
              <li key={id} className="flex items-center gap-1">
                <button type="button" className="min-w-0 flex-1 truncate rounded-[6px] border-0 bg-transparent px-1.5 py-1 text-left text-ink enabled:hover:bg-hover disabled:text-dim" disabled={name === null} onClick={() => goToLayer(store, id)}>
                  {name ?? 'Deleted layer'}
                </button>
                <button type="button" className="ev-icon-button !h-6 !w-6" aria-label={name === null ? 'Take back a vote for a deleted layer' : `Take back a vote for ${name}`} onClick={() => board.vote(id, -1)}>
                  <Icon name="minus" size={12} />
                </button>
                <span className="w-4 text-center tabular-nums">{votes}</span>
                <button type="button" className="ev-icon-button !h-6 !w-6" aria-label={`Another vote for ${name ?? ''}`} disabled={left === 0 || name === null} onClick={() => board.vote(id, 1)}>
                  <Icon name="plus" size={12} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {waiting && !online && <p className="m-0 text-[11px] leading-relaxed text-dim">You are offline. Your votes are kept here and sent when you are back. They count if the voting is still open then.</p>}
      {shared && <p className="m-0 text-[11px] leading-relaxed text-dim">Nobody in the file sees who voted for what, and the totals show when the voting ends.</p>}
      {canRun && (
        <button type="button" className="ev-button" onClick={() => void board.end()}>
          End voting
        </button>
      )}
    </>
  );
}

function Result({ result, own }: { result: VotingResult; own: boolean }) {
  const board = useBoard();
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const totals = useBoardState((s) => s.totals);
  const canRun = useCanRun();
  const most = result.layers[0]?.votes ?? 1;
  return (
    <>
      <div>
        <p className="m-0 break-words text-[13px] font-semibold">{result.title}</p>
        <p className="m-0 mt-1 text-dim">{result.voters === 0 ? 'Nobody voted.' : result.voters === 1 ? '1 person voted.' : `${result.voters} people voted.`}</p>
      </div>
      {result.layers.length > 0 && (
        <ol aria-label="Votes by layer" className="m-0 flex list-none flex-col gap-1 p-0">
          {result.layers.map((entry) => {
            const node = doc.nodes[entry.id];
            const here = isLayer(node);
            // Those with as many votes share a place.
            const place = result.layers.findIndex((other) => other.votes === entry.votes) + 1;
            return (
              <li key={entry.id}>
                <button
                  type="button"
                  className="relative flex w-full items-center gap-2 overflow-hidden rounded-[6px] border-0 bg-[var(--ev-field)] px-2 py-1.5 text-left text-ink enabled:hover:bg-hover disabled:text-dim"
                  disabled={!here}
                  title={here ? 'Go to this layer' : 'This layer has been deleted'}
                  onClick={() => goToLayer(store, entry.id)}
                >
                  <span aria-hidden="true" className="absolute inset-y-0 left-0 bg-[var(--ev-selected)]" style={{ width: `${(entry.votes / most) * 100}%` }} />
                  <span className="relative w-4 flex-none text-dim">{place}</span>
                  <span className="relative min-w-0 flex-1 truncate">{here ? node.name : entry.name ? `${entry.name} (deleted)` : 'Deleted layer'}</span>
                  <span className="relative font-semibold tabular-nums">{entry.votes}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={totals} onChange={(event) => board.store.setState({ totals: event.target.checked })} />
        Show the totals on the layers
      </label>
      <div className="flex gap-2">
        <button type="button" className="ev-button flex-1" onClick={() => board.store.setState({ resultId: null, totals: false })}>
          {canRun ? 'New voting' : 'All results'}
        </button>
        {canRun && own && (
          <button type="button" className="ev-button" onClick={() => void board.remove(result.id)}>
            Delete result
          </button>
        )}
      </div>
    </>
  );
}
