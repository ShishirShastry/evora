import type { Peer } from '../../collab/protocol';

/**
 * Spotlight, Ask to spotlight and the "hide cursors" setting, worked out
 * from presence. Spotlight is following started from the other side: a peer
 * whose presence says `spotlight: true` asks everyone else to follow them.
 */

/** The person spotlighting themselves (the most recent to join wins when there are several), or null. */
export function spotlightPresenter(peers: readonly Peer[], youId: string | null): string | null {
  let found: string | null = null;
  for (const peer of peers) if (peer.clientId !== youId && peer.presence?.spotlight) found = peer.clientId;
  return found;
}

/** How many people follow a client: those whose presence says they follow it. */
export function followerCount(peers: readonly Peer[], clientId: string | null): number {
  if (!clientId) return 0;
  return peers.filter((peer) => peer.clientId !== clientId && peer.presence?.following === clientId).length;
}

/** The people asking this client to spotlight themselves. */
export function spotlightAskers(peers: readonly Peer[], youId: string | null): Peer[] {
  if (!youId) return [];
  return peers.filter((peer) => peer.clientId !== youId && peer.presence?.askSpotlight === youId);
}

/** Others' cursor chat messages that are showing. */
export function chatOf(peer: Peer): string | null {
  const chat = peer.presence?.chat;
  return typeof chat === 'string' && chat.trim() ? chat : null;
}

const HIDE_CURSORS_KEY = 'evora.collab.hideCursors';

export function readHideCursors(): boolean {
  try {
    return globalThis.localStorage?.getItem(HIDE_CURSORS_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeHideCursors(hide: boolean): void {
  try {
    if (hide) globalThis.localStorage?.setItem(HIDE_CURSORS_KEY, '1');
    else globalThis.localStorage?.removeItem(HIDE_CURSORS_KEY);
  } catch {
    // Storage may be off (private windows); the setting then lasts only this session.
  }
}
