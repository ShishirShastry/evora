import { afterEach, describe, expect, it, vi } from 'vitest';
import { namesOf } from '../ui/collab/Call';
import { createCall, iceServers, microphoneProblem, type CallLine } from './call';
import { CALL_MAX, type CallMember, type CallMessage, type CallRequest } from './protocol';

/** The parts of a call that need no real sound; e2e/calls.spec.ts measures that in browsers. */

function line() {
  let hear: (message: CallMessage) => void = () => undefined;
  let say: (status: string) => void = () => undefined;
  const sent: CallRequest[] = [];
  const it: CallLine = { clientId: 'me', status: () => 'online', onStatus: (callback) => ((say = callback), () => undefined), onCall: (callback) => ((hear = callback), () => undefined), send: (message) => (sent.push(message), true) };
  return { it, sent, hear: (message: CallMessage) => hear(message), say: (status: string) => say(status) };
}
const member = (clientId: string): CallMember => ({ clientId, session: `${clientId}-session`, muted: false, user: { id: clientId, name: clientId, color: '#888888' } });

function microphone() {
  const track = { kind: 'audio', enabled: true, stop: vi.fn(), onended: null };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const getUserMedia = vi.fn(async (_wanted: { audio: MediaTrackConstraints }) => stream);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia, enumerateDevices: async () => [], addEventListener: () => undefined, removeEventListener: () => undefined } });
  vi.stubGlobal('window', new EventTarget());
  return { track, getUserMedia };
}
afterEach(() => vi.unstubAllGlobals());

describe('a call on this device', () => {
  it('asks for the microphone only on joining, and lets go of it on leaving, on being put out, and with the page', async () => {
    const { track, getUserMedia } = microphone();
    const server = line();
    const call = createCall();
    const detach = call.attach(server.it);
    server.hear({ t: 'call', on: true, members: [] });
    expect(getUserMedia).not.toHaveBeenCalled();
    const enter = async (): Promise<string> => {
      await call.join();
      const { session } = server.sent.at(-1) as { session: string };
      server.hear({ t: 'call-joined', session, servers: [], stunPort: null });
      expect(call.store.getState().phase).toBe('in');
      return session;
    };
    await enter();
    call.leave();
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(server.sent.at(-1)).toEqual({ t: 'call', do: 'leave' });
    const session = await enter();
    server.hear({ t: 'call-ended', session: 'older', reason: 'off', message: 'no' });
    expect(call.store.getState().phase).toBe('in');
    server.hear({ t: 'call-ended', session, reason: 'elsewhere', message: 'You joined the call in another window' });
    expect(track.stop).toHaveBeenCalledTimes(2);
    expect(call.store.getState()).toMatchObject({ phase: 'out', notice: 'You joined the call in another window' });
    await enter();
    window.dispatchEvent(new Event('pagehide'));
    expect(track.stop).toHaveBeenCalledTimes(3);
    await enter();
    detach();
    expect(track.stop).toHaveBeenCalledTimes(4);
  });

  it('lets go of a microphone that comes after one has left again', async () => {
    const { track, getUserMedia } = microphone();
    const server = line();
    const call = createCall();
    call.attach(server.it);
    const joining = call.join();
    call.leave();
    await joining;
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(server.sent.some((message) => message.do === 'join')).toBe(false);
  });

  it('takes its place again after the live connection was lost, with the same session and muted as it was', async () => {
    const { track } = microphone();
    const server = line();
    const call = createCall();
    call.attach(server.it);
    call.setJoinMuted(true);
    await call.join();
    expect(track.enabled).toBe(false);
    const { session } = server.sent.at(-1) as { session: string };
    server.hear({ t: 'call-joined', session, servers: [], stunPort: null });
    server.say('offline');
    expect(track.stop).not.toHaveBeenCalled();
    server.say('online');
    expect(server.sent.at(-1)).toEqual({ t: 'call', do: 'join', session, muted: true, again: true });
    server.say('denied');
    expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it('tells the server it left when that could not be said, and asks for nothing when the call is full', async () => {
    const { getUserMedia } = microphone();
    const server = line();
    const call = createCall();
    call.attach(server.it);
    server.hear({ t: 'call', on: true, members: [member('me')] });
    expect(server.sent).toEqual([{ t: 'call', do: 'leave' }]);
    server.hear({ t: 'call', on: true, members: Array.from({ length: CALL_MAX }, (_, i) => member(`c${i}`)) });
    await call.join();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(call.store.getState().notice).toContain('full');
  });
});

describe('what a call needs', () => {
  it('uses no server unless one is set, and the Evora server’s own where the app reaches it', () => {
    expect(iceServers([], null, 'wss://evora.example.com/ws')).toEqual([]);
    expect(iceServers([{ urls: ['turn:t.example'], username: 'u', credential: 'c' }], 3478, 'wss://evora.example.com/ws')).toEqual([{ urls: ['turn:t.example'], username: 'u', credential: 'c' }, { urls: ['stun:evora.example.com:3478'] }]);
  });

  it('says in words why there is no microphone, and names people', () => {
    expect(microphoneProblem(new DOMException('', 'NotAllowedError'))).toContain('may not use the microphone');
    expect(microphoneProblem(new DOMException('', 'NotFoundError'))).toContain('No microphone was found');
    expect(microphoneProblem(Object.assign(new Error(), { name: 'InsecureContext' }))).toContain('https://');
    expect(microphoneProblem(null)).toBe('The microphone could not be started.');
    expect([[], ['Ada'], ['Ada', 'Ben'], ['Ada', 'Ben', 'Cleo']].map(namesOf)).toEqual(['', 'Ada', 'Ada and Ben', 'Ada, Ben and Cleo']);
  });
});
