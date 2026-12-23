import { useDeferredValue, useMemo } from 'react';
import { approximateMeasurer, differsFromMain, instanceChanges, type Document, type InstanceChange, type NodeId } from '../../core';
import { getBrowserMeasurer } from '../../engine/text/measure';
import { CURRENT, MAIN, versionsActions } from '../versions/state';
import { EMPTY, WELL } from './inspectParts';
import { Section } from './panelParts';

/** How many changes are listed at once: more would hide what else Inspect has to say. */
const SHOWN = 200;

function Value({ text, color, tone }: { text: string; color?: string; tone: string }) {
  return (
    <span className={`inline-flex min-w-0 items-center gap-1 ${tone}`}>
      {color && <span aria-hidden="true" className="h-2.5 w-2.5 flex-none rounded-[3px] border border-line" style={{ background: color }} />}
      <span className="min-w-0 break-words">{text === '' ? 'Empty' : text}</span>
    </span>
  );
}

/** What was changed in an instance, a row for each layer: property by property, the component's value and the instance's. */
export function InstanceChangeList({ changes }: { changes: readonly InstanceChange[] }) {
  const byLayer: { id: NodeId; name: string; changes: InstanceChange[] }[] = [];
  for (const change of changes.slice(0, SHOWN)) {
    const last = byLayer[byLayer.length - 1];
    if (last?.id === change.layerId) last.changes.push(change);
    else byLayer.push({ id: change.layerId, name: change.layerName, changes: [change] });
  }
  return (
    <>
      <ul aria-label="Changed from the main component" className="m-0 flex list-none flex-col gap-1.5 p-0">
        {byLayer.map((layer, index) => (
          <li key={`${layer.id}:${index}`} className={`flex flex-col gap-0.5 px-2.5 py-1.5 ${WELL}`}>
            <span className="truncate font-medium">{layer.name}</span>
            {layer.changes.map((change, at) => (
              <span key={at} className="break-words text-[11px] text-dim">
                {change.kind === 'ADDED' || change.kind === 'REMOVED' ? (
                  change.label
                ) : (
                  <>
                    {change.label}: <Value text={change.before} color={change.beforeColor} tone="text-dim" /> → <Value text={change.after} color={change.afterColor} tone="text-ink" />
                  </>
                )}
              </span>
            ))}
          </li>
        ))}
      </ul>
      {changes.length > SHOWN && <p className="m-0 text-[11px] text-dim">{changes.length - SHOWN} more</p>}
    </>
  );
}

/** Inspect's section on an instance, or a layer in one: what differs from the main component, and the two side by side. */
export function InstanceChangesSection({ doc, id }: { doc: Document; id: NodeId }) {
  // Working out the instance the component's way can wait until what was clicked is shown.
  const looked = useDeferredValue(doc, null as Document | null);
  const found = useMemo(() => (looked?.nodes[id] && differsFromMain(looked, id) ? instanceChanges(looked, id, getBrowserMeasurer() ?? approximateMeasurer) : null), [looked, id]);
  return (
    <Section title="Changes from the main component">
      {!found || found.changes.length === 0 ? (
        <p className={EMPTY}>{looked ? 'Just as the main component has it.' : 'Comparing…'}</p>
      ) : (
        <>
          <InstanceChangeList changes={found.changes} />
          <button type="button" className="ev-button !h-7 !px-2" title="The main component and this instance, side by side or overlaid" onClick={() => versionsActions.openCompare(MAIN, CURRENT, id)}>
            Compare with main component
          </button>
        </>
      )}
    </Section>
  );
}
