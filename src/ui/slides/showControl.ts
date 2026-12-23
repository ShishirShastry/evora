import type { NodeId } from '../../core';

/**
 * What steers a slide show, from its own window or from the presenter view's:
 * the commands, the keys that give them, and the messages the two windows
 * exchange (over a BroadcastChannel, so only within one browser).
 */

export type ShowCommand =
  | { do: 'next' | 'previous' | 'first' | 'last' | 'blank' | 'full-screen' | 'leave' }
  /** To a slide by its number in the show, from 1. */
  | { do: 'number'; number: number }
  | { do: 'slide'; id: NodeId };

/** What the slide show says it is showing. The show is in charge; the presenter view only follows and asks. */
export interface ShowState {
  slideId: NodeId;
  /** How many of the slide's parts that appear one by one have come. */
  step: number;
  /** Past the last slide. */
  ended: boolean;
  /** The screen is black (B). */
  blank: boolean;
  /** When the show began, as Date.now() has it. */
  startedAt: number;
}

export type ShowMessage =
  | { type: 'state'; state: ShowState }
  | { type: 'bye' }
  /** The presenter view has opened and asks where the show is. */
  | { type: 'hello' }
  | { type: 'command'; command: ShowCommand };

export const showChannelName = (session: string): string => `evora-slide-show-${session}`;

/** The session a presenter view's address names (`?presenter=<session>`), or null for the show itself. */
export function presenterSession(hash: string): string | null {
  const query = hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '';
  const session = new URLSearchParams(query).get('presenter');
  return session && /^[0-9A-Za-z_-]{1,64}$/.test(session) ? session : null;
}

/** The address of the presenter view of the show at `href`. */
export function presenterAddress(href: string, session: string): string {
  const hash = href.indexOf('#');
  const [place = ''] = href.slice(hash + 1).split('?');
  return `${href.slice(0, hash)}#${place}?presenter=${session}`;
}

interface Key {
  key: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
}

const KEYS: Record<string, ShowCommand['do']> = {
  ArrowRight: 'next',
  ArrowDown: 'next',
  PageDown: 'next',
  ' ': 'next',
  Enter: 'next',
  n: 'next',
  ArrowLeft: 'previous',
  ArrowUp: 'previous',
  PageUp: 'previous',
  Backspace: 'previous',
  p: 'previous',
  Home: 'first',
  End: 'last',
  b: 'blank',
  '.': 'blank',
  f: 'full-screen',
  Escape: 'leave',
};

/** How long a number typed for "go to slide" waits for its Enter. */
const NUMBER_MS = 3000;

/** Reads the keys of a slide show: one command a key, but a number and then Enter goes to that slide. */
export function createShowKeys(now: () => number = Date.now): (event: Key) => ShowCommand | null {
  let typed = '';
  let typedAt = 0;
  return (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return null;
    if (now() - typedAt > NUMBER_MS) typed = '';
    if (/^[0-9]$/.test(event.key)) {
      typed = `${typed}${event.key}`.slice(-4);
      typedAt = now();
      return null;
    }
    const number = Number(typed);
    typed = '';
    if (event.key === 'Enter' && number > 0) return { do: 'number', number };
    const command = KEYS[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    return command === undefined ? null : ({ do: command } as ShowCommand);
  };
}

/** Whether a key press belongs to the control it was made on (typing in a field, pressing a button) rather than to the show. */
export function keyIsForControl(event: KeyboardEvent): boolean {
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (!target) return false;
  if (target.closest('input, select, textarea')) return true;
  return target.closest('button, a[href]') !== null && (event.key === 'Enter' || event.key === ' ');
}
