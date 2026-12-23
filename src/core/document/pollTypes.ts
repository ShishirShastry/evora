/**
 * A poll on a slide: a frame with a question and its answers. The layers in
 * the frame are its picture, made by slides/polls.ts. While the poll is open
 * the server keeps who chose what (server/polls.ts); what the file holds of
 * it is only the totals of the last time it was open. This file imports
 * nothing, since the server reads polls with it too.
 */

export interface PollOption {
  /** Kept when the text changes, so that results stay with their answer. */
  id: string;
  text: string;
}

export interface Poll {
  question: string;
  options: PollOption[];
  /** Whether people may choose several answers. Absent: one. */
  multiple?: boolean;
}

/** Totals of a poll that has closed. */
export interface PollResults {
  /** The layer they are of: a copy of the poll takes this along, but has no results of its own. */
  layer: string;
  /** How many people answered. */
  voters: number;
  /** How many chose each answer, by its ID. */
  votes: Record<string, number>;
}

export const POLL_OPTIONS_MIN = 2;
export const POLL_OPTIONS_MAX = 6;
export const POLL_QUESTION_MAX = 200;
export const POLL_OPTION_MAX = 80;

const OPTION_ID = /^[A-Za-z0-9_-]{1,40}$/;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.min(1_000_000_000, Math.max(0, Math.floor(value))) : 0);
/** One line of text, cut to a length without leaving half a character. */
const line = (value: unknown, limit: number): string => (typeof value === 'string' ? Array.from(value.slice(0, limit * 2).replace(/\s+/g, ' ')).slice(0, limit).join('') : '');

/** Reads a frame's `poll` from untrusted data; null when it is none. */
export function pollOf(value: unknown): Poll | null {
  if (!isObject(value) || !Array.isArray(value.options)) return null;
  const options: PollOption[] = [];
  for (const option of value.options.slice(0, POLL_OPTIONS_MAX)) {
    if (!isObject(option) || typeof option.id !== 'string' || !OPTION_ID.test(option.id) || options.some((held) => held.id === option.id)) return null;
    options.push({ id: option.id, text: line(option.text, POLL_OPTION_MAX) });
  }
  if (options.length < POLL_OPTIONS_MIN) return null;
  return { question: line(value.question, POLL_QUESTION_MAX), options, ...(value.multiple === true ? { multiple: true } : {}) };
}

/** Reads a frame's `pollResults` from untrusted data; null when there are none. */
export function pollResultsOf(value: unknown): PollResults | null {
  if (!isObject(value) || typeof value.layer !== 'string' || !value.layer || value.layer.length > 200 || !isObject(value.votes)) return null;
  const votes: Record<string, number> = {};
  for (const [id, held] of Object.entries(value.votes).slice(0, POLL_OPTIONS_MAX)) if (OPTION_ID.test(id) && id !== '__proto__') votes[id] = count(held);
  return { layer: value.layer, voters: count(value.voters), votes };
}
