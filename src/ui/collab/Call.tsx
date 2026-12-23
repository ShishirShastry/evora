import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { errorMessage, type EvoraApi } from '../../collab/api';
import type { CallState } from '../../collab/call';
import { Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { Avatar } from './Avatar';
import { useCollab } from './CollabContext';
import { Popover } from './Popover';

/** The audio call of a shared file (src/collab/call.ts): the button by the people in the file, and the bar over the canvas while in it. */

export function useCall<T>(selector: (state: CallState) => T): T {
  return useStore(useCollab().call.store, selector);
}

/** An embed in another site's page has no calls: the browser would ask for the microphone in that site's name. */
const framed = (): boolean => typeof window !== 'undefined' && window.top !== window.self;

/** The ring round the avatar of someone who is speaking. */
export const SPEAKING_RING = '0 0 0 2px var(--ev-success)';

/** People's names in a sentence: "Ada", "Ada and Ben", "Ada, Ben and Cleo". */
export function namesOf(names: readonly string[]): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** "Start call", or "Join call" with who is in it. Nothing for a file on this device, or while in the call. */
export function CallButton() {
  const { call } = useCollab();
  const on = useCall((s) => s.on);
  const phase = useCall((s) => s.phase);
  const members = useCall((s) => s.members);
  const told = useCall((s) => s.settings.told);
  const [asking, setAsking] = useState(false);
  if (!on || phase !== 'out' || framed()) return null;
  const others = members.map((member) => member.user.name);
  const enter = (): void => (told ? void call.join() : setAsking(true));
  return (
    <>
      {others.length > 0 ? (
        <button
          type="button"
          className="ml-1 flex h-6 flex-none items-center gap-1 rounded-full border-0 bg-success px-2 text-[10.5px] font-semibold text-[#08130c]"
          title={`In the call: ${namesOf(others)}`}
          aria-description={`In the call: ${namesOf(others)}`}
          onClick={enter}
        >
          <Icon name="microphone" size={12} />
          Join call
          <span aria-hidden="true">· {others.length}</span>
        </button>
      ) : (
        <button type="button" className="ev-icon-button ml-0.5 !h-7 !w-7 flex-none" aria-label="Start call" title="Start an audio call with the people in this file" onClick={enter}>
          <Icon name="microphone" />
        </button>
      )}
      {asking && (
        <FirstCall
          start={others.length === 0}
          onClose={() => setAsking(false)}
          onEnter={() => {
            setAsking(false);
            call.setTold();
            void call.join();
          }}
        />
      )}
    </>
  );
}

/** Read once, before one's first call: whom the sound goes to, and what the others can learn. */
function FirstCall({ start, onClose, onEnter }: { start: boolean; onClose: () => void; onEnter: () => void }) {
  const { call } = useCollab();
  const joinMuted = useCall((s) => s.settings.joinMuted);
  return (
    <Dialog
      title="Audio calls"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="ev-button" onClick={onClose}>
            Not now
          </button>
          <button type="button" className="ev-button ev-button-primary" data-autofocus onClick={onEnter}>
            {start ? 'Start the call' : 'Enter the call'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="m-0">Sound goes straight from your device to each person in the call, encrypted. It does not pass through the Evora server, and nothing is recorded.</p>
        <p className="m-0">
          <strong>Because you are connected directly, the others in the call can find out your network (IP) address, and you theirs.</strong> Anyone who may open this file can join.
        </p>
        <p className="m-0 text-dim">Your browser or computer asks for the microphone now. Evora uses it only while you are in a call.</p>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={joinMuted} onChange={(event) => call.setJoinMuted(event.target.checked)} />
          <span>Join calls muted</span>
        </label>
      </div>
    </Dialog>
  );
}

/** Over the canvas while in the call: who is in it and speaking, the microphone, the settings, and leaving. */
export function CallBar() {
  const { call } = useCollab();
  const phase = useCall((s) => s.phase);
  const members = useCall((s) => s.members);
  const me = useCall((s) => s.me);
  const muted = useCall((s) => s.muted);
  const speaking = useCall((s) => s.speaking);
  const links = useCall((s) => s.links);
  const notice = useCall((s) => s.notice);
  const gear = useRef<HTMLButtonElement>(null);
  const [settings, setSettings] = useState(false);
  const inside = phase !== 'out';

  // Also while typing, and with a dialog open: someone may walk in at any time.
  useEffect(() => {
    if (!inside) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.code !== 'KeyM' || !event.shiftKey || event.altKey || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) call.setMuted(!call.store.getState().muted);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [call, inside]);

  if (!inside && !notice) return null;
  const others = members.filter((member) => member.clientId !== me);
  const unheard = others.filter((member) => links[member.clientId] === 'failed').map((member) => member.user.name);
  return (
    <div className="pointer-events-none absolute left-3 top-3 z-20 flex max-w-[min(420px,calc(100%-24px))] flex-col items-start gap-1.5">
      {inside && (
        <div role="group" aria-label="Call" className="ev-popover pointer-events-auto flex max-w-full flex-wrap items-center gap-2 py-1.5 pl-2.5 pr-1.5">
          {phase === 'joining' ? (
            <span role="status" className="text-[11.5px] text-dim">
              Joining the call…
            </span>
          ) : (
            <ul aria-label="In the call" className="m-0 flex list-none items-center gap-1.5 p-0">
              {members.map((member) => {
                const mine = member.clientId === me;
                const isMuted = mine ? muted : member.muted;
                const link = links[member.clientId];
                const state = member.away ? 'reconnecting' : !mine && link === 'failed' ? 'not connected' : !mine && link !== 'connected' ? 'connecting' : isMuted ? 'muted' : speaking[member.clientId] ? 'speaking' : '';
                return (
                  <li
                    key={member.clientId}
                    aria-label={`${member.user.name}${mine ? ' (you)' : ''}${state ? `, ${state}` : ''}`}
                    title={`${member.user.name}${mine ? ' (you)' : ''}${state ? ` · ${state}` : ''}`}
                    data-speaking={state === 'speaking' || undefined}
                    className="relative flex rounded-full transition-shadow duration-100"
                    style={{ boxShadow: state === 'speaking' ? SPEAKING_RING : undefined, opacity: state === '' || state === 'speaking' || state === 'muted' ? 1 : 0.5 }}
                  >
                    <Avatar name={member.user.name} color={member.user.color} picture={member.user.picture} size={26} />
                    {isMuted && (
                      <span aria-hidden="true" className="absolute -bottom-1 -right-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[var(--ev-elevated)] text-danger">
                        <Icon name="microphoneOff" size={10} />
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <span className="flex flex-none items-center gap-0.5">
            <button
              type="button"
              className={`ev-icon-button !h-7 !w-7 ${muted ? '!text-danger' : ''}`}
              aria-label="Mute microphone"
              aria-pressed={muted}
              title={`${muted ? 'Unmute' : 'Mute'} (Ctrl+Shift+M)`}
              onClick={() => call.setMuted(!muted)}
            >
              <Icon name={muted ? 'microphoneOff' : 'microphone'} />
            </button>
            <button ref={gear} type="button" className="ev-icon-button !h-7 !w-7" aria-label="Call settings" aria-haspopup="dialog" aria-expanded={settings} title="Microphone and speaker" onClick={() => setSettings(!settings)}>
              <Icon name="chevronDown" />
            </button>
            <button type="button" className="ml-1 h-7 flex-none rounded-[8px] border-0 bg-danger px-2.5 text-[11.5px] font-semibold text-white" onClick={() => call.leave()}>
              Leave
            </button>
          </span>
          {settings && <CallSettingsPanel anchor={gear.current} onClose={() => setSettings(false)} />}
        </div>
      )}
      {inside && unheard.length > 0 && (
        <p role="status" className="ev-popover pointer-events-auto m-0 px-3 py-2 text-[11.5px]">
          {`You and ${namesOf(unheard)} cannot hear each other: your networks do not let you connect directly. Evora keeps trying. Being on the same network helps, or the person who runs this Evora server can set up a relay for calls.`}
        </p>
      )}
      {notice && (
        <div role="alert" className="ev-popover pointer-events-auto flex items-center gap-2 py-1.5 pl-3 pr-1.5 text-[11.5px]">
          <span>{notice}</span>
          <button type="button" className="ev-button !h-6 flex-none" onClick={() => call.dismiss()}>
            OK
          </button>
        </div>
      )}
    </div>
  );
}

function CallSettingsPanel({ anchor, onClose }: { anchor: HTMLElement | null; onClose: () => void }) {
  const { call } = useCollab();
  const settings = useCall((s) => s.settings);
  const microphones = useCall((s) => s.microphones);
  const speakers = useCall((s) => s.speakers);
  const choice = (label: string, devices: CallState['speakers'], value: string, onChange: (id: string) => void) => (
    <label className="flex flex-col gap-1">
      <span className="text-dim">{label}</span>
      <select className="ev-field !h-7" aria-label={label} value={devices.some((device) => device.id === value) ? value : ''} onChange={(event) => onChange(event.target.value)}>
        <option value="">The system’s choice</option>
        {devices.map((device) => (
          <option key={device.id} value={device.id}>
            {device.name}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <Popover anchor={anchor} label="Call settings" onClose={onClose} width={280}>
      <div className="flex flex-col gap-3 p-3">
        {choice('Microphone', microphones, settings.microphone, (id) => void call.setMicrophone(id))}
        {speakers.length > 0 ? choice('Speaker', speakers, settings.speaker, call.setSpeaker) : <p className="m-0 text-[11px] text-dim">This browser plays the call on the system’s speaker.</p>}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={settings.joinMuted} onChange={(event) => call.setJoinMuted(event.target.checked)} />
          <span>Join calls muted</span>
        </label>
      </div>
    </Popover>
  );
}

/** In the Share dialog, for the file's owners: whether it has calls. */
export function CallsSetting({ api, docId }: { api: EvoraApi; docId: string }) {
  const on = useCall((s) => s.on);
  const [error, setError] = useState<string | null>(null);
  if (on === null) return null;
  return (
    <label className="flex items-start gap-2">
      <input
        type="checkbox"
        className="mt-0.5"
        checked={on}
        onChange={(event) => {
          setError(null);
          api.request('PUT', `/documents/${encodeURIComponent(docId)}/calls`, { on: event.target.checked }).catch((cause: unknown) => setError(errorMessage(cause)));
        }}
      />
      <span className="flex flex-col">
        <span>Audio calls in this file</span>
        <span className="text-[11px] text-dim">Anyone who may open the file can join. Switching this off ends a call that is on.</span>
        {error && (
          <span role="alert" className="text-[11px] text-danger">
            {error}
          </span>
        )}
      </span>
    </label>
  );
}
