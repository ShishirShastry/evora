import { describe, expect, it } from 'vitest';
import { mentionQueryAt } from './mentions';

describe('a mention being typed', () => {
  const ben = { id: 'b', name: 'Ben', color: '#000' } as never;
  it('is finished once someone was picked, so that Enter sends', () => {
    expect(mentionQueryAt('Look @be', 8)).toEqual({ start: 5, query: 'be' });
    expect(mentionQueryAt('Look @Ben ', 10, [ben])).toBeNull();
    expect(mentionQueryAt('Look @Ben so', 12, [ben])).toBeNull();
    expect(mentionQueryAt('@Ben and @an', 12, [ben])).toEqual({ start: 9, query: 'an' });
  });
});
