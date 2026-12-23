import {
  DEFAULT_SPLIT_DELAY,
  lastRank,
  layoutText,
  makeRoomForSplit,
  MAX_SPLIT_DELAY,
  setTextSplit,
  splitDelay,
  splitTracks,
  TEXT_SPLIT_BY,
  TEXT_SPLIT_ORDERS,
  type Document,
  type FrameNode,
  type Motion,
  type NodeId,
  type TextMeasurer,
  type TextNode,
  type TextSplit,
  type TextSplitBy,
  type TextSplitOrder,
} from '../../core';
import { approximateMeasurer } from '../../core/text/layout';
import { getBrowserMeasurer } from '../../engine/text/measure';
import { NumberField } from '../components/Fields';

const BY_LABELS: Record<TextSplitBy, string> = { LETTER: 'By letter', WORD: 'By word', LINE: 'By line' };
const ORDER_LABELS: Record<TextSplitOrder, string> = { FORWARD: 'Forward', BACKWARD: 'Backward', CENTER: 'From the centre', RANDOM: 'Random' };

const measurerOf = (): TextMeasurer => getBrowserMeasurer() ?? approximateMeasurer;

/** The timeline, made long enough for the parts of every text on it to finish. */
export function withRoomForSplits(doc: Document, motion: Motion): Motion {
  let next = motion;
  for (const split of motion.splits ?? []) {
    const node = doc.nodes[split.nodeId];
    if (node?.type === 'TEXT') next = makeRoomForSplit(next, node.id, lastRank(layoutText(node, measurerOf()), split, measurerOf(), node.language));
  }
  return next;
}

/** For selected texts in the Timeline: whether each moves as a whole or by letter, word or line, and in which order. */
export function SplitRow({ doc, frame, motion, selection, disabled, onChange }: { doc: Document; frame: FrameNode; motion: Motion; selection: readonly NodeId[]; disabled: boolean; onChange: (title: string, motion: Motion) => void }) {
  const texts = selection.map((id) => doc.nodes[id]).filter((node): node is TextNode => node?.type === 'TEXT');
  if (texts.length === 0) return null;
  const splits = texts.map((node) => motion.splits?.find((entry) => entry.nodeId === node.id));
  const first = splits.find((split) => split !== undefined);
  const mixed = splits.some((split) => split?.by !== splits[0]?.by);
  const change = (title: string, patch: Partial<Omit<TextSplit, 'nodeId'>> | null): void => {
    let next = motion;
    texts.forEach((node, index) => {
      const was = splits[index];
      if (patch === null) next = setTextSplit(next, node.id, null);
      else if (was || patch.by) next = setTextSplit(next, node.id, { by: 'LETTER', order: 'FORWARD', delay: DEFAULT_SPLIT_DELAY, ...was, ...patch });
    });
    onChange(title, withRoomForSplits(doc, next));
  };
  const squeezed = texts.flatMap((node, index) => {
    const split = splits[index];
    const tracks = splitTracks(motion, node.id);
    if (!split || tracks.length === 0) return [];
    const last = lastRank(layoutText(node, measurerOf()), split, measurerOf(), node.language);
    const step = splitDelay(motion, split, tracks, last);
    return last > 0 && step < split.delay - 0.01 ? [step] : [];
  })[0];
  const still = first && texts.every((node) => splitTracks(motion, node.id).length === 0);
  return (
    <div role="group" aria-label="Split text" className="flex flex-none flex-wrap items-center gap-2 border-t border-line px-3 py-1.5">
      <span className="max-w-40 truncate text-dim">{texts.length === 1 ? texts[0]!.name : `${texts.length} texts`} moves</span>
      <select
        aria-label="Split text by"
        className="ev-field !w-32"
        disabled={disabled}
        value={mixed ? 'MIXED' : (first?.by ?? 'WHOLE')}
        onChange={(event) => {
          const by = event.currentTarget.value;
          if (by === 'WHOLE') change('Animate text as a whole', null);
          else change('Split text', { by: by as TextSplitBy });
        }}
      >
        {mixed && (
          <option value="MIXED" disabled>
            Mixed
          </option>
        )}
        <option value="WHOLE">As a whole</option>
        {TEXT_SPLIT_BY.map((by) => (
          <option key={by} value={by}>
            {BY_LABELS[by]}
          </option>
        ))}
      </select>
      {first && (
        <>
          <select aria-label="Split order" className="ev-field !w-36" disabled={disabled} value={first.order} onChange={(event) => change('Change split order', { order: event.currentTarget.value as TextSplitOrder })}>
            {TEXT_SPLIT_ORDERS.map((order) => (
              <option key={order} value={order}>
                {ORDER_LABELS[order]}
              </option>
            ))}
          </select>
          <div className="w-28">
            <NumberField label="Delay between parts" prefix="Delay" suffix="ms" value={first.delay} min={0} max={MAX_SPLIT_DELAY} onCommit={(delay) => change('Change split delay', { delay })} />
          </div>
          {still && <span className="text-[11px] text-faint">Nothing to split yet: add a preset, or keyframes for position, rotation, scale, opacity or blur.</span>}
          {squeezed !== undefined && (
            <>
              <span role="status" aria-label="Split delay in use" className="text-[11px] text-faint">
                Plays with {Math.round(squeezed * 10) / 10} ms between parts, so that all finish within the timeline.
              </span>
              <button type="button" className="ev-button !h-7 !px-2.5" disabled={disabled} onClick={() => onChange('Lengthen animation', withRoomForSplits(doc, frame.motion ?? motion))}>
                Lengthen to fit
              </button>
            </>
          )}
        </>
      )}
    </div>
  );
}
