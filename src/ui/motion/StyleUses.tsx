import { detachMotionStyle, moveMotionStyle, removeMotionStyle, type Document, type Motion, type NodeId } from '../../core';
import { NumberField } from '../components/Fields';

/** The animation styles the selected layers use on the timeline: when each starts, and the ways off it. */
export function StyleUses({ doc, motion, nodeIds, disabled, onChange }: { doc: Document; motion: Motion; nodeIds: readonly NodeId[]; disabled: boolean; onChange: (title: string, motion: Motion) => void }) {
  const uses = (motion.styles ?? []).filter((use) => nodeIds.includes(use.nodeId));
  if (uses.length === 0) return null;
  return (
    <ul className="m-0 flex flex-none list-none flex-col gap-1 border-t border-line px-3 py-1.5" aria-label="Animation styles in use">
      {uses.map((use) => {
        const name = doc.styles[use.styleId]?.name ?? 'Missing style';
        const label = `${name} on ${doc.nodes[use.nodeId]?.name ?? 'a missing layer'}`;
        return (
          <li key={use.id} className="flex items-center gap-2" aria-label={`Animation style ${label}`}>
            <span className="w-40 flex-none truncate text-dim" title={label}>
              {label}
            </span>
            <div className="w-28 flex-none">
              <NumberField label={`Start of ${label}`} prefix="Start" suffix="ms" value={use.offset} min={0} max={600000} disabled={disabled} onCommit={(offset) => onChange('Move animation style', moveMotionStyle(motion, use.id, offset))} />
            </div>
            <button type="button" className="ev-button !h-7 !px-2.5" disabled={disabled} title="Keep the keyframes, but no longer follow the style" onClick={() => onChange('Detach animation style', detachMotionStyle(motion, use.id))}>
              Detach
            </button>
            <button type="button" className="ev-button !h-7 !px-2.5" disabled={disabled} onClick={() => onChange('Remove animation style', removeMotionStyle(motion, use.id))}>
              Remove
            </button>
          </li>
        );
      })}
    </ul>
  );
}
