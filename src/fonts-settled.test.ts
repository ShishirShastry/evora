import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearFontData, registerFontBytes } from './engine/text/fontData';
import { onFontsSettled } from './engine/text/fonts';

describe('fonts that arrive one after another', () => {
  let clock = 0;
  let sizes = 1;
  const arrive = (): void => registerFontBytes('Test', 400, false, new Uint8Array(sizes++));

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(performance, 'now').mockImplementation(() => Date.now() + clock);
  });
  afterEach(() => {
    clearFontData();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('are each taken at once while that is quick', () => {
    const taken = vi.fn();
    const stop = onFontsSettled(taken);
    arrive();
    arrive();
    expect(taken).toHaveBeenCalledTimes(2);
    stop();
    arrive();
    expect(taken).toHaveBeenCalledTimes(2);
  });

  it('are taken together once it was slow, also when they keep coming', () => {
    const taken = vi.fn(() => void (clock += 500));
    const stop = onFontsSettled(taken);
    arrive();
    expect(taken).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 5; i++) arrive();
    expect(taken).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(300);
    expect(taken).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 16; i++) {
      arrive();
      vi.advanceTimersByTime(200);
    }
    expect(taken).toHaveBeenCalledTimes(3);
    stop();
    vi.advanceTimersByTime(1000);
    expect(taken).toHaveBeenCalledTimes(3);
  });

  it('wait until what is going on is over', () => {
    let busy = true;
    const taken = vi.fn(() => void (clock += 500));
    const stop = onFontsSettled(taken, { busy: () => busy });
    arrive();
    arrive();
    vi.advanceTimersByTime(5000);
    expect(taken).toHaveBeenCalledTimes(1);
    busy = false;
    vi.advanceTimersByTime(300);
    expect(taken).toHaveBeenCalledTimes(2);
    stop();
  });
});
