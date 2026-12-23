import { useEffect, useState } from 'react';
import { getCommand } from '../../state/commands';
import { useCollab } from '../collab/CollabContext';
import { useEditorContext } from '../editor/EditorContext';
import { describeChange } from './describe';
import { hush, onSay, say, SpeechQueue } from './say';

/** The polite live region: shows, for screen readers only, what is said (say.ts). */
export function LiveRegion() {
  const [said, setSaid] = useState({ text: '', turn: 0 });
  useEffect(() => {
    const queue = new SpeechQueue((text) => setSaid((last) => ({ text, turn: last.turn + 1 })));
    const stop = onSay((text, subject) => queue.add(text, subject));
    return () => {
      stop();
      queue.dispose();
    };
  }, []);
  return (
    <div aria-live="polite" aria-atomic="true" className="sr-only" data-live-region>
      {/* The same words twice are only read again when the text differs. */}
      {said.text + (said.turn % 2 === 1 ? '\u00a0' : '')}
    </div>
  );
}

const inMirror = (): boolean => document.activeElement?.closest('[data-canvas-mirror]') != null;

/** Says what happens in the open file: steps, selection, tools, zoom, and who comes and goes. */
export function useEditorSpeech(): void {
  const { store } = useEditorContext();
  const session = useCollab();

  useEffect(() => {
    const toolName = (tool: string): string => getCommand(`tool.${tool}`)?.label ?? tool;
    let stepAt = -Infinity;
    const stopStore = store.subscribe((state, previous) => {
      if (
        state.undoStack === previous.undoStack &&
        state.redoStack === previous.redoStack &&
        state.selection === previous.selection &&
        state.tool === previous.tool &&
        state.pageId === previous.pageId &&
        state.viewport.zoom === previous.viewport.zoom
      )
        return;
      const change = describeChange(state, previous, toolName);
      if (change.page) say(change.page, 'page');
      if (change.step) {
        stepAt = Date.now();
        hush('selection');
        say(change.step, 'step');
      } else if (change.selection && state.gesture === null) {
        // A single layer reached in the canvas's tree is read as the focus lands on it.
        if (state.selection.length === 1 && inMirror()) hush('selection');
        else say(change.selection, 'selection');
      }
      // A tool puts itself down after drawing: what was drawn says enough.
      if (change.tool && !(state.tool === 'move' && (change.step || Date.now() - stepAt < 100))) say(change.tool, 'tool');
      if (change.zoom) say(change.zoom, 'zoom');
    });

    // Who is in a shared file. Compared with who was last said to be there, so that a dropped connection says nothing.
    let known: Map<string, string> | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const people = (): void => {
      const state = session.store.getState();
      if (state.status !== 'online') return;
      const now = new Map(state.peers.filter((peer) => peer.clientId !== state.you?.clientId).map((peer) => [peer.user.id, peer.user.name]));
      const before = known;
      known = now;
      if (before === null) {
        if (now.size > 0) say(now.size === 1 ? `${[...now.values()][0]} is here` : `${now.size} other people are here`, 'people');
        return;
      }
      const came = [...now].filter(([id]) => !before.has(id)).map(([, name]) => name);
      const left = [...before].filter(([id]) => !now.has(id)).map(([, name]) => name);
      if (came.length > 0) say(came.length > 2 ? `${came.length} people joined` : `${came.join(', ')} joined`, 'joined');
      if (left.length > 0) say(left.length > 2 ? `${left.length} people left` : `${left.join(', ')} left`, 'left');
    };
    const later = (): void => {
      clearTimeout(timer);
      timer = setTimeout(people, 1000);
    };
    if (session.docId !== null) later();
    const stopSession = session.store.subscribe((state, previous) => {
      if (state.peers !== previous.peers || state.status !== previous.status) later();
      if (state.commentMode !== previous.commentMode && state.commentMode) say('Comment tool. Enter comments on the layer you are on', 'tool');
    });
    return () => {
      stopStore();
      stopSession();
      clearTimeout(timer);
    };
  }, [store, session]);
}
