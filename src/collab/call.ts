import { createStore, type StoreApi } from 'zustand/vanilla';
import { defaultSocketUrl } from './live';
import { CALL_MAX, type CallMember, type CallMessage, type CallRequest, type CallServer, type CallSignal } from './protocol';

/**
 * The audio call of a shared file, on this device (server/calls.ts has the
 * other end). Sound goes straight between the people in it, one WebRTC
 * connection for each pair; the live connection only carries who is there and
 * what two of them need to connect.
 *
 * - The microphone is asked for only by `join`, and let go by `leave`, when the
 *   file is closed and when the page goes.
 * - Of each pair the one whose client ID sorts first makes the offers, so the
 *   two never make one at once. It also tries again when the connection breaks.
 * - While the live connection is lost the sound goes on. When it is back, this
 *   device takes its place in the call again with the same session.
 * - No server outside is used unless the owner of the Evora server set one.
 */

export type LinkState = 'connecting' | 'connected' | 'failed';

export interface CallSettings {
  joinMuted: boolean;
  /** Device IDs; empty for the system's own choice. */
  microphone: string;
  speaker: string;
  /** Whether this person has read that people in a call can see each other's network address. */
  told: boolean;
}

export interface CallState {
  /** Whether the server has calls (since 2.2), and the file allows them. Null until it has said. */
  on: boolean | null;
  members: CallMember[];
  /** This device's own client ID. */
  me: string | null;
  phase: 'out' | 'joining' | 'in';
  muted: boolean;
  /** Who is speaking now, by client ID, oneself too. */
  speaking: Readonly<Record<string, boolean>>;
  /** How the connection to each of the others is. */
  links: Readonly<Record<string, LinkState>>;
  /** Why this person is not in the call, or cannot speak in it. */
  notice: string | null;
  settings: CallSettings;
  microphones: { id: string; name: string }[];
  speakers: { id: string; name: string }[];
}

export interface CallLine {
  clientId: string;
  status(): string;
  onStatus(callback: (status: string) => void): () => void;
  onCall(callback: (message: CallMessage) => void): () => void;
  send(message: CallRequest): boolean;
}

export interface Call {
  store: StoreApi<CallState>;
  attach(line: CallLine): () => void;
  /** Starts the call, or joins it. */
  join(): Promise<void>;
  leave(): void;
  setMuted(muted: boolean): void;
  setMicrophone(id: string): Promise<void>;
  setSpeaker(id: string): void;
  setJoinMuted(muted: boolean): void;
  /** The person has read what a call shows others of them. */
  setTold(): void;
  dismiss(): void;
}

const STORAGE_KEY = 'evora.call';
/** How long a connection may take before the two are told that they cannot hear each other. */
export const CONNECT_MS = 15_000;
/** Longest wait before a broken connection is tried again. */
const RETRY_MAX_MS = 30_000;
/** After this device's live connection came back, how long the others get to come back too (the server may have restarted). */
const RETURN_MS = 12_000;
const LEVEL_MS = 100;
/** How loud speech is at least, of 1, and how long someone still counts as speaking after it. */
const SPEECH_LEVEL = 0.012;
const SPEECH_HOLD_MS = 400;

function readSettings(): CallSettings {
  const settings: CallSettings = { joinMuted: false, microphone: '', speaker: '', told: false };
  try {
    const kept = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<CallSettings> | null;
    settings.joinMuted = kept?.joinMuted === true;
    settings.told = kept?.told === true;
    if (typeof kept?.microphone === 'string') settings.microphone = kept.microphone;
    if (typeof kept?.speaker === 'string') settings.speaker = kept.speaker;
  } catch {
    // Nothing kept, or nowhere to keep it.
  }
  return settings;
}

/** Why there is no microphone, in words for the person. */
export function microphoneProblem(error: unknown): string {
  const name = error instanceof Error || (typeof DOMException !== 'undefined' && error instanceof DOMException) ? error.name : '';
  if (name === 'InsecureContext') return 'Calls need a secure address. Open Evora at an https:// address, or use the desktop app.';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Evora may not use the microphone. Allow it in the browser’s or the computer’s settings, then join again.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone was found. Connect one, then join again.';
  if (name === 'NotReadableError' || name === 'AbortError') return 'The microphone could not be started. Another application may be using it.';
  return 'The microphone could not be started.';
}

/** The STUN and TURN servers to use. The Evora server's own is at the address the app reaches it at. */
export function iceServers(servers: readonly CallServer[], stunPort: number | null, socketUrl: string): RTCIceServer[] {
  const out: RTCIceServer[] = servers.map((server) => ({ ...server }));
  if (stunPort !== null) {
    try {
      const { hostname } = new URL(socketUrl);
      if (hostname) out.push({ urls: [`stun:${hostname}:${stunPort}`] });
    } catch {
      // No address to ask: only the servers set, if any.
    }
  }
  return out;
}

interface Link {
  clientId: string;
  session: string;
  pc: RTCPeerConnection;
  offers: boolean;
  /** The number of the last offer made or answered. */
  n: number;
  audio: HTMLAudioElement;
  /** What comes from the other is taken one after another. */
  queue: Promise<void>;
  tries: number;
  retry: ReturnType<typeof setTimeout> | null;
  overdue: ReturnType<typeof setTimeout> | null;
  heardAt: number;
  closed: boolean;
}

export function createCall(): Call {
  const store = createStore<CallState>()(() => ({ on: null, members: [], me: null, phase: 'out', muted: false, speaking: {}, links: {}, notice: null, settings: readSettings(), microphones: [], speakers: [] }));
  const get = store.getState;
  const set = (partial: Partial<CallState>): void => store.setState(partial);

  let line: CallLine | null = null;
  /** This joining: null while not in the call or on the way in. */
  let session: string | null = null;
  let microphone: MediaStream | null = null;
  let servers: RTCIceServer[] = [];
  let returnedAt = -Infinity;
  let returnTimer: ReturnType<typeof setTimeout> | null = null;
  let levels: ReturnType<typeof setInterval> | null = null;
  let meter: { context: AudioContext; source: MediaStreamAudioSourceNode; analyser: AnalyserNode; samples: Float32Array<ArrayBuffer> } | null = null;
  let spokeAt = 0;
  const links = new Map<string, Link>();

  const keep = (partial: Partial<CallSettings>): void => {
    const settings = { ...get().settings, ...partial };
    set({ settings });
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Not remembered, then.
    }
  };

  // ---------------------------------------------------------------- the microphone

  const stopTracks = (stream: MediaStream | null): void => {
    for (const track of stream?.getTracks() ?? []) {
      track.onended = null;
      track.stop();
    }
  };

  async function openMicrophone(id: string): Promise<MediaStream> {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('No microphone here'), { name: 'InsecureContext' });
    const audio = (deviceId: string): MediaTrackConstraints => ({ echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) });
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: audio(id) });
    } catch (error) {
      // The one chosen earlier is not connected now: the system's own choice.
      if (id && error instanceof Error && (error.name === 'OverconstrainedError' || error.name === 'NotFoundError')) return navigator.mediaDevices.getUserMedia({ audio: audio('') });
      throw error;
    }
  }

  const stopMeter = (): void => {
    meter?.source.disconnect();
    void meter?.context.close().catch(() => undefined);
    meter = null;
  };

  function useMicrophone(stream: MediaStream): void {
    const track = stream.getAudioTracks()[0] as MediaStreamTrack;
    track.enabled = !get().muted;
    const old = microphone;
    microphone = stream;
    for (const link of links.values()) for (const sender of link.pc.getSenders()) void sender.replaceTrack(track).catch(() => undefined);
    stopTracks(old);
    track.onended = () => {
      // Unplugged, or taken away in the browser's settings: the system's other one, if there is any.
      if (microphone !== stream) return;
      const joined = session;
      openMicrophone('').then(
        (next) => (session === joined && microphone === stream ? useMicrophone(next) : stopTracks(next)),
        (error: unknown) => {
          if (session !== joined) return;
          set({ notice: microphoneProblem(error) });
          call.setMuted(true);
        },
      );
    };
    stopMeter();
    try {
      const context = new AudioContext();
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      meter = { context, source, analyser, samples: new Float32Array(analyser.fftSize) };
    } catch {
      // One's own speaking is not shown, then.
    }
  }

  const listDevices = async (): Promise<void> => {
    const devices = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []);
    if (!devices || get().phase !== 'in') return;
    const of = (kind: MediaDeviceKind, word: string) =>
      devices.filter((device) => device.kind === kind && device.deviceId && device.deviceId !== 'default' && device.deviceId !== 'communications').map((device, i) => ({ id: device.deviceId, name: device.label || `${word} ${i + 1}` }));
    set({ microphones: of('audioinput', 'Microphone'), speakers: 'setSinkId' in HTMLMediaElement.prototype ? of('audiooutput', 'Speaker') : [] });
  };
  const onDevices = (): void => void listDevices();

  // ---------------------------------------------------------------- who is speaking

  const measure = (): void => {
    const now = Date.now();
    if (meter && !get().muted) {
      meter.analyser.getFloatTimeDomainData(meter.samples);
      let sum = 0;
      for (const sample of meter.samples) sum += sample * sample;
      if (Math.sqrt(sum / meter.samples.length) > SPEECH_LEVEL) spokeAt = now;
    }
    const muted = new Set(get().members.filter((member) => member.muted).map((member) => member.clientId));
    const speaking: Record<string, boolean> = {};
    const me = get().me;
    if (me && !get().muted && now - spokeAt < SPEECH_HOLD_MS) speaking[me] = true;
    for (const link of links.values()) {
      const level = Math.max(0, ...link.pc.getReceivers().map((receiver) => receiver.getSynchronizationSources?.()[0]?.audioLevel ?? 0));
      if (level > SPEECH_LEVEL) link.heardAt = now;
      if (now - link.heardAt < SPEECH_HOLD_MS && !muted.has(link.clientId)) speaking[link.clientId] = true;
    }
    const before = get().speaking;
    const ids = Object.keys(speaking);
    if (ids.length !== Object.keys(before).length || ids.some((id) => !before[id])) set({ speaking });
  };

  // ---------------------------------------------------------------- the connections

  const setLink = (clientId: string, state: LinkState | null): void => {
    if (get().links[clientId] === (state ?? undefined)) return;
    const next = { ...get().links };
    if (state) next[clientId] = state;
    else delete next[clientId];
    set({ links: next });
  };

  const send = (link: Link, signal: CallSignal): void => {
    line?.send({ t: 'call', do: 'signal', to: link.clientId, session: link.session, signal });
  };

  const outTo = (audio: HTMLAudioElement): void => {
    const { speaker } = get().settings;
    // The speaker chosen may be gone: the system's own choice is used then.
    if ('setSinkId' in audio) void audio.setSinkId(speaker).catch(() => audio.setSinkId('').catch(() => undefined));
  };

  const closeLink = (link: Link): void => {
    link.closed = true;
    if (link.retry) clearTimeout(link.retry);
    if (link.overdue) clearTimeout(link.overdue);
    link.pc.onicecandidate = link.pc.ontrack = link.pc.onconnectionstatechange = null;
    link.pc.close();
    link.audio.pause();
    link.audio.srcObject = null;
    if (links.get(link.clientId) === link) links.delete(link.clientId);
    setLink(link.clientId, null);
  };

  const offer = async (link: Link, again: boolean): Promise<void> => {
    if (link.closed) return;
    const n = ++link.n;
    const description = await link.pc.createOffer({ iceRestart: again });
    if (link.closed || link.n !== n) return;
    await link.pc.setLocalDescription(description);
    send(link, { kind: 'offer', n, sdp: description.sdp ?? '' });
  };

  /** The one who makes the offers tries again, after longer and longer waits. */
  const tryAgain = (link: Link, delay?: number): void => {
    if (!link.offers || link.closed || (link.retry && delay === undefined)) return;
    if (link.retry) clearTimeout(link.retry);
    link.retry = setTimeout(() => {
      link.retry = null;
      if (link.closed || link.pc.connectionState === 'connected') return;
      link.tries++;
      link.queue = link.queue.then(() => offer(link, true)).catch(() => undefined);
      tryAgain(link);
    }, delay ?? Math.min(RETRY_MAX_MS, CONNECT_MS + 5000 * link.tries));
  };

  const watch = (link: Link): void => {
    if (link.overdue) return;
    link.overdue = setTimeout(() => {
      link.overdue = null;
      if (!link.closed && link.pc.connectionState !== 'connected') setLink(link.clientId, 'failed');
    }, CONNECT_MS);
  };

  function openLink(member: CallMember): Link {
    const pc = new RTCPeerConnection({ iceServers: servers });
    const audio = new Audio();
    audio.autoplay = true;
    const link: Link = { clientId: member.clientId, session: member.session, pc, offers: (get().me as string) < member.clientId, n: 0, audio, queue: Promise.resolve(), tries: 0, retry: null, overdue: null, heardAt: 0, closed: false };
    links.set(member.clientId, link);
    setLink(member.clientId, 'connecting');
    const track = microphone?.getAudioTracks()[0];
    if (track) pc.addTrack(track, microphone as MediaStream);
    pc.onicecandidate = ({ candidate }) => {
      if (candidate?.candidate) send(link, { kind: 'candidate', candidate: candidate.candidate, mid: candidate.sdpMid, line: candidate.sdpMLineIndex });
    };
    pc.ontrack = (event) => {
      if (event.track.kind !== 'audio') return;
      audio.srcObject = new MediaStream([event.track]);
      outTo(audio);
      void audio.play().catch(() => undefined);
    };
    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (state === 'connected') {
        link.tries = 0;
        if (link.retry) clearTimeout(link.retry);
        if (link.overdue) clearTimeout(link.overdue);
        link.retry = link.overdue = null;
        setLink(link.clientId, 'connected');
      } else if (state === 'disconnected' || state === 'failed') {
        if (get().links[link.clientId] === 'connected') setLink(link.clientId, 'connecting');
        watch(link);
        // A short loss mends itself; one that lasts needs new addresses (another network, a computer that slept).
        tryAgain(link, state === 'failed' && link.tries === 0 ? 0 : state === 'disconnected' ? 3000 : undefined);
      }
    };
    watch(link);
    if (link.offers) {
      link.queue = offer(link, false).catch(() => undefined);
      tryAgain(link);
    }
    return link;
  }

  const take = async (link: Link, signal: CallSignal): Promise<void> => {
    if (link.closed) return;
    const { pc } = link;
    if (signal.kind === 'candidate') {
      await pc.addIceCandidate({ candidate: signal.candidate, sdpMid: signal.mid, sdpMLineIndex: signal.line }).catch(() => undefined);
    } else if (signal.kind === 'offer' && !link.offers) {
      await pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp });
      await pc.setLocalDescription();
      if (!link.closed) send(link, { kind: 'answer', n: signal.n, sdp: pc.localDescription?.sdp ?? '' });
    } else if (signal.kind === 'answer' && link.offers && signal.n === link.n && pc.signalingState === 'have-local-offer') {
      // An answer to an offer made before the last one is of no use any more.
      await pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp });
    }
  };

  /** Connects to those who came, and lets go of those who left. */
  const settle = (): void => {
    if (get().phase !== 'in') return;
    const { me, members } = get();
    const others = members.filter((member) => member.clientId !== me);
    for (const link of [...links.values()]) {
      const member = others.find((one) => one.clientId === link.clientId);
      if (member?.session === link.session) continue;
      // After this device was away the others may not be back yet either.
      const left = returnedAt + RETURN_MS - Date.now();
      if (!member && left > 0) {
        returnTimer ??= setTimeout(() => {
          returnTimer = null;
          settle();
        }, left + 50);
        continue;
      }
      closeLink(link);
    }
    for (const member of others) if (!links.has(member.clientId)) openLink(member);
  };

  // ---------------------------------------------------------------- in and out

  /** Lets go of everything, the microphone first. */
  const stop = (notice: string | null): void => {
    stopTracks(microphone);
    microphone = null;
    session = null;
    stopMeter();
    if (levels) clearInterval(levels);
    if (returnTimer) clearTimeout(returnTimer);
    levels = returnTimer = null;
    for (const link of [...links.values()]) closeLink(link);
    if (typeof navigator !== 'undefined') navigator.mediaDevices?.removeEventListener?.('devicechange', onDevices);
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', call.leave);
    set({ phase: 'out', speaking: {}, links: {}, notice, microphones: [], speakers: [] });
  };

  const onMessage = (message: CallMessage): void => {
    if (message.t === 'call') {
      const away = new Set(get().members.filter((member) => member.away).map((member) => member.clientId));
      set({ on: message.on, members: message.members });
      const { me, phase } = get();
      // Left while the live connection was lost: the server is told now.
      if (phase === 'out' && message.members.some((member) => member.clientId === me && !member.away)) line?.send({ t: 'call', do: 'leave' });
      settle();
      // Someone is back whose sound was lost too: what was sent to them meanwhile did not reach them.
      for (const member of message.members) {
        const link = links.get(member.clientId);
        if (link && !member.away && away.has(member.clientId) && link.pc.connectionState !== 'connected') tryAgain(link, 0);
      }
    } else if (message.t === 'call-joined') {
      if (message.session !== session) return;
      servers = iceServers(message.servers, message.stunPort, defaultSocketUrl());
      if (get().phase === 'in') {
        // Back in: connections made earlier use the new passwords when they try again.
        for (const link of links.values()) {
          try {
            link.pc.setConfiguration({ iceServers: servers });
          } catch {
            // They go on with the old ones.
          }
          if (link.pc.connectionState !== 'connected') tryAgain(link, 0);
        }
        return;
      }
      set({ phase: 'in' });
      levels = setInterval(measure, LEVEL_MS);
      navigator.mediaDevices.addEventListener?.('devicechange', onDevices);
      void listDevices();
    } else if (message.t === 'call-ended') {
      if (message.session === session) stop(message.message);
    } else {
      const link = links.get(message.from);
      if (get().phase === 'in' && link?.session === message.session) link.queue = link.queue.then(() => take(link, message.signal)).catch(() => undefined);
    }
  };

  const call: Call = {
    store,

    attach(next) {
      line = next;
      set({ me: next.clientId });
      const stops = [
        next.onCall(onMessage),
        next.onStatus((status) => {
          if (status === 'denied') {
            if (session) stop('You can no longer open this file, so you are not in its call any more.');
            set({ on: null, members: [] });
          }
          if (status !== 'online' || !session) return;
          returnedAt = Date.now();
          next.send({ t: 'call', do: 'join', session, muted: get().muted, again: get().phase === 'in' });
        }),
      ];
      return () => {
        call.leave();
        for (const stopIt of stops) stopIt();
        if (line === next) line = null;
        set({ on: null, members: [], notice: null });
      };
    },

    async join() {
      if (get().phase !== 'out' || !line) return;
      if (get().members.length >= CALL_MAX) {
        set({ notice: `This call is full: ${CALL_MAX} people at most, because everyone's sound goes straight to everyone else` });
        return;
      }
      const mine = Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, '0')).join('');
      session = mine;
      set({ phase: 'joining', muted: get().settings.joinMuted, notice: null });
      let stream: MediaStream;
      try {
        stream = await openMicrophone(get().settings.microphone);
      } catch (error) {
        if (session === mine) stop(microphoneProblem(error));
        return;
      }
      if (session !== mine) {
        // Left meanwhile.
        stopTracks(stream);
        return;
      }
      useMicrophone(stream);
      window.addEventListener('pagehide', call.leave);
      // Without a connection it is sent once that is back.
      line?.send({ t: 'call', do: 'join', session: mine, muted: get().muted });
    },

    leave() {
      if (!session) return;
      line?.send({ t: 'call', do: 'leave' });
      stop(null);
    },

    setMuted(muted) {
      if (!session || get().muted === muted) return;
      for (const track of microphone?.getAudioTracks() ?? []) track.enabled = !muted;
      set({ muted });
      if (get().phase === 'in') line?.send({ t: 'call', do: 'mute', muted });
      measure();
    },

    async setMicrophone(id) {
      keep({ microphone: id });
      const mine = session;
      if (!mine) return;
      try {
        const stream = await openMicrophone(id);
        if (session === mine && get().settings.microphone === id) useMicrophone(stream);
        else stopTracks(stream);
      } catch (error) {
        if (session === mine) set({ notice: microphoneProblem(error) });
      }
    },

    setSpeaker(id) {
      keep({ speaker: id });
      for (const link of links.values()) outTo(link.audio);
    },

    setJoinMuted: (joinMuted) => keep({ joinMuted }),
    setTold: () => keep({ told: true }),
    dismiss: () => set({ notice: null }),
  };
  return call;
}
