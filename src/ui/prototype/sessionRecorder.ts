import { useCallback, useEffect, useRef, useState } from 'react';
import type { NodeId, Player, Size } from '../../core';
import type { RecordedEvent, RecordedSession } from '../../engine/video/frameSources';

/**
 * Recording a session in the prototype viewer, for exporting it as a video
 * (File › Export animation… › Recorded session): Record starts the
 * prototype again from its first screen and keeps every click, pointer
 * move, scroll and key with its moment; Stop keeps the session in this
 * browser, one per start frame (the last one recorded).
 */

const KEY = 'evora.prototypeSession.';
/** Recording stops by itself after this long (the export's own limit). */
export const MAX_SESSION_MS = 120_000;
const MAX_EVENTS = 20_000;

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadSession(startId: NodeId): RecordedSession | null {
  try {
    const raw = storage()?.getItem(KEY + startId);
    if (!raw) return null;
    const value = JSON.parse(raw) as RecordedSession;
    if (value?.version !== 1 || value.startId !== startId || !Array.isArray(value.events) || typeof value.duration !== 'number') return null;
    return value;
  } catch {
    return null;
  }
}

export function saveSession(session: RecordedSession): boolean {
  try {
    storage()?.setItem(KEY + session.startId, JSON.stringify(session));
    return true;
  } catch {
    return false;
  }
}

/** The viewer's recorder: whether it records, how long it has, starting and stopping, and the hook its handlers call. */
export function useSessionRecorder(player: Player | null, startId: NodeId | null, viewport: Size | null): {
  recording: boolean;
  saved: RecordedSession | null;
  toggle(): void;
  record(event: Omit<RecordedEvent, 'at'>): void;
} {
  const [recording, setRecording] = useState(false);
  const [saved, setSaved] = useState<RecordedSession | null>(() => (startId === null ? null : loadSession(startId)));
  const current = useRef<{ start: number; events: RecordedEvent[] } | null>(null);
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  const stop = useCallback((): void => {
    const run = current.current;
    current.current = null;
    setRecording(false);
    if (!run || startId === null) return;
    const session: RecordedSession = { version: 1, startId, viewport: viewportRef.current, duration: Math.min(MAX_SESSION_MS, Math.round(performance.now() - run.start)), events: run.events, recordedAt: new Date().toISOString() };
    saveSession(session);
    setSaved(session);
  }, [startId]);

  // A new prototype or start frame ends a recording without keeping it.
  useEffect(() => {
    current.current = null;
    setRecording(false);
    setSaved(startId === null ? null : loadSession(startId));
  }, [player, startId]);

  useEffect(() => {
    if (!recording) return;
    const timer = window.setTimeout(stop, MAX_SESSION_MS);
    return () => window.clearTimeout(timer);
  }, [recording, stop]);

  return {
    recording,
    saved,
    toggle() {
      if (!player || startId === null) return;
      if (current.current) {
        stop();
        return;
      }
      const now = performance.now();
      player.advance(now);
      player.restart();
      current.current = { start: now, events: [] };
      setRecording(true);
    },
    record(event) {
      const run = current.current;
      if (!run || run.events.length >= MAX_EVENTS) return;
      const at = Math.round(performance.now() - run.start);
      const rounded = { ...event };
      if (rounded.x !== undefined) rounded.x = Math.round(rounded.x * 100) / 100;
      if (rounded.y !== undefined) rounded.y = Math.round(rounded.y * 100) / 100;
      run.events.push({ ...rounded, at });
    },
  };
}
