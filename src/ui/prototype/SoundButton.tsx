import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { documentHasSound, documentSoundHashes, type Document } from '../../core';
import { SoundBank, SoundPlayback, type PlayingTimeline, type SoundLoader } from '../../engine/media/sounds';

type SoundState = 'ON' | 'MUTED' | 'BLOCKED';

export interface PresentedSound {
  /** Whether the file has any sound: without it there is no button. */
  any: boolean;
  state: SoundState;
  toggle(): void;
  /** For every picture: which timelines are playing. */
  sync(playing: readonly PlayingTimeline[]): void;
}

/** The sound of a prototype or a slide show. Browsers let nothing be heard before a click or a key press; the first one turns it on, where the animation is by then. */
export function usePresentedSound(doc: Document, load: SoundLoader): PresentedSound {
  const any = useMemo(() => documentHasSound(doc), [doc]);
  const bank = useMemo(() => new SoundBank(load), [load]);
  const playback = useMemo(() => new SoundPlayback(bank), [bank]);
  const [muted, setMuted] = useState(false);
  const [blocked, setBlocked] = useState(false);
  /** When a click or key press turned held back sound on. */
  const woke = useRef(-Infinity);
  useEffect(() => () => playback.dispose(), [playback]);
  // Read before they are needed, so that a sound at the very start is not late.
  useEffect(() => {
    if (any) for (const hash of documentSoundHashes(doc)) void bank.load(hash);
  }, [any, bank, doc]);
  useEffect(() => playback.setMuted(muted), [playback, muted]);
  useEffect(() => {
    if (!any) return;
    const wake = (): void => {
      if (playback.blocked) woke.current = performance.now();
      playback.unlock();
    };
    window.addEventListener('pointerdown', wake, true);
    window.addEventListener('keydown', wake, true);
    return () => {
      window.removeEventListener('pointerdown', wake, true);
      window.removeEventListener('keydown', wake, true);
    };
  }, [any, playback]);
  const sync = useCallback(
    (playing: readonly PlayingTimeline[]): void => {
      if (!any) return;
      playback.sync(playing);
      setBlocked(playback.blocked);
    },
    [any, playback],
  );
  const state: SoundState = muted ? 'MUTED' : blocked ? 'BLOCKED' : 'ON';
  const toggle = useCallback(() => {
    playback.unlock();
    // The press of this very click turned the sound on already: it is not to mute it again.
    const turnedOn = performance.now() - woke.current < 1000;
    woke.current = -Infinity;
    if (!turnedOn) setMuted(!muted);
  }, [playback, muted]);
  return { any, state, toggle, sync };
}

const LABELS: Record<SoundState, { label: string; text: string; title: string }> = {
  ON: { label: 'Mute sound', text: 'Sound on', title: 'Sound is on: click to mute it' },
  MUTED: { label: 'Unmute sound', text: 'Sound off', title: 'Sound is off: click to hear it' },
  BLOCKED: { label: 'Turn on sound', text: 'Turn on sound', title: 'The browser plays sound only after a click' },
};

/** Mutes and unmutes a presentation, and says when the browser still holds its sound back. `floating` where there is no bar to be in. */
export function SoundButton({ sound, floating = false }: { sound: PresentedSound; floating?: boolean }) {
  if (!sound.any) return null;
  const { label, text, title } = LABELS[sound.state];
  return (
    <button type="button" className={`ev-button !h-7 flex-none !gap-1 !px-2.5 ${floating ? 'absolute bottom-4 right-4 z-10' : ''} ${sound.state === 'BLOCKED' ? 'ev-button-primary' : ''}`} aria-label={label} title={title} onClick={sound.toggle}>
      <span aria-hidden>♪</span>
      {text}
    </button>
  );
}
