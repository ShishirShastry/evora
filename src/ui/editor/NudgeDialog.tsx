import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { NUDGE_MAX, NUDGE_MIN } from '../../persistence/prefs';
import { DEFAULT_NUDGE, NUDGE_EVENT, nudgeAmounts, setNudgeAmounts } from '../../state/nudge';
import { Dialog } from '../components/Dialog';
import { NumberField } from '../components/Fields';

/** Opens the nudge amount dialog when asked (Edit ▸ Nudge amount…). */
export function NudgeMount() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onOpen = (): void => setOpen(true);
    window.addEventListener(NUDGE_EVENT, onOpen);
    return () => window.removeEventListener(NUDGE_EVENT, onOpen);
  }, []);
  return open ? <NudgeDialog onClose={() => setOpen(false)} /> : null;
}

/** How far the arrow keys move things, for every file on this device. A value takes effect as soon as it is entered. */
export function NudgeDialog({ onClose }: { onClose: () => void }) {
  const { small, big } = useStore(nudgeAmounts);
  const row = 'flex flex-1 flex-col gap-1 text-[11px] text-dim';
  return (
    <Dialog
      title="Nudge amount"
      onClose={onClose}
      width={320}
      footer={
        <>
          <button type="button" className="ev-button" disabled={small === DEFAULT_NUDGE.small && big === DEFAULT_NUDGE.big} onClick={() => setNudgeAmounts(DEFAULT_NUDGE)}>
            Reset
          </button>
          <button type="button" className="ev-button ev-button-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="flex gap-3">
        <div className={row}>
          <span>Small nudge (arrow keys)</span>
          <NumberField label="Small nudge" value={small} min={NUDGE_MIN} max={NUDGE_MAX} onCommit={(value) => setNudgeAmounts({ small: value })} />
        </div>
        <div className={row}>
          <span>Big nudge (Shift + arrow)</span>
          <NumberField label="Big nudge" value={big} min={NUDGE_MIN} max={NUDGE_MAX} onCommit={(value) => setNudgeAmounts({ big: value })} />
        </div>
      </div>
    </Dialog>
  );
}
