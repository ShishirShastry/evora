import { describe, expect, it } from 'vitest';
import { cleanPresence } from './hub.ts';
import { CURSOR_CHAT_MAX, MAX_CLOCK_SKEW_MS, makeClock, observe, parseClock, tick, type ClockState } from '../src/collab/protocol.ts';

describe('presence: spotlight, following, ask to spotlight and cursor chat', () => {
  const base = { pageId: 'p', cursor: null, selection: [], viewport: null };

  it('keeps the optional parts when they are sent', () => {
    const presence = cleanPresence({ ...base, spotlight: true, following: 'abc', askSpotlight: 'def', chat: 'hello' });
    expect(presence).toEqual({ ...base, spotlight: true, following: 'abc', askSpotlight: 'def', chat: 'hello' });
  });

  it('leaves them out when not sent, so older clients see the same presence as before', () => {
    expect(cleanPresence(base)).toEqual(base);
  });

  it('cuts cursor chat to its limit and drops parts of the wrong shape', () => {
    const presence = cleanPresence({ ...base, chat: 'x'.repeat(500), spotlight: 'yes', following: 42, askSpotlight: 'y'.repeat(5000) });
    expect(presence?.chat).toHaveLength(CURSOR_CHAT_MAX);
    expect(presence).not.toHaveProperty('spotlight');
    expect(presence).not.toHaveProperty('following');
    expect(presence).not.toHaveProperty('askSpotlight');
  });

  it('passes null through, which is how a part is cleared', () => {
    expect(cleanPresence({ ...base, chat: null, following: null, askSpotlight: null })).toEqual({ ...base, chat: null, following: null, askSpotlight: null });
  });
});

describe('clock skew', () => {
  it('does not let a clock far in the future drag the clocks made here with it', () => {
    const now = 1_700_000_000_000;
    const state: ClockState = { last: makeClock(now, 0, 'me'), clientId: 'me' };
    observe(state, makeClock(now + 30 * 24 * 60 * 60 * 1000, 0, 'skewed'), now);
    expect(parseClock(state.last).ms).toBe(now + MAX_CLOCK_SKEW_MS);
    // Once real time passes the limit, clocks follow real time again.
    const later = now + MAX_CLOCK_SKEW_MS + 5000;
    expect(parseClock(tick(state, later)).ms).toBe(later);
  });

  it('still takes in a clock a little ahead', () => {
    const now = 1_700_000_000_000;
    const state: ClockState = { last: makeClock(now, 0, 'me'), clientId: 'me' };
    observe(state, makeClock(now + 5000, 3, 'peer'), now);
    expect(parseClock(state.last)).toMatchObject({ ms: now + 5000, counter: 3 });
  });
});
