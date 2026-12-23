// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { hasMarkdown, Markdown, withoutMarkdown } from './Markdown';

/** The Markdown of notes and component descriptions: what it shows, and what a hostile file cannot do with it. */

afterEach(cleanup);
const html = (text: string): string => render(<Markdown text={text} />).container.innerHTML.replace(/ class="[^"]*"/g, '');

describe('Markdown in descriptions', () => {
  it('shows bold, italic, code, lists, headings and links', () => {
    expect(html('Use **one** and *only* _one_ `Button`')).toBe('<div><p>Use <strong>one</strong> and <em>only</em> <em>one</em> <code>Button</code></p></div>');
    expect(html('## Rules\n- a\n* b\n\n3. c\n4. d')).toBe('<div><p>Rules</p><ul><li>a</li><li>b</li></ul><ol start="3"><li>c</li><li>d</li></ol></div>');
    expect(html('**see [docs](https://example.com/a)**')).toBe('<div><p><strong>see <a href="https://example.com/a" target="_blank" rel="noreferrer noopener" title="https://example.com/a">docs</a></strong></p></div>');
    // Names in code keep their underscores and stars.
    expect(html('snake_case_name and 2 * 3 * 4')).toBe('<div><p>snake_case_name and 2 * 3 * 4</p></div>');
  });

  it('follows only safe links and reads nothing as HTML', () => {
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'JaVaScRiPt:alert`1`', 'file:///etc/passwd', '//evil.example', 'vbscript:x']) expect(html(`[go](${url})`)).not.toContain('<a');
    expect(html('<img src=x onerror=alert(1)>')).toBe('<div><p>&lt;img src=x onerror=alert(1)&gt;</p></div>');
    expect(html('[x](https://a.example/"onmouseover="alert`1`)')).not.toMatch(/ onmouseover="alert/);
  });

  it('takes no longer over a text made to be slow', () => {
    const began = performance.now();
    for (const piece of ['[', '*a', '**', '_a ', '`', '[a](', '__a']) {
      const text = piece.repeat(500_000);
      hasMarkdown(text);
      withoutMarkdown(text);
      html(text);
      cleanup();
    }
    expect(performance.now() - began).toBeLessThan(6000);
  });

  it('gives the words alone, and says whether there is any', () => {
    expect(withoutMarkdown('# A **b _c_** [d](https://x.example)')).toBe('A b c d');
    expect([hasMarkdown('Plain words.'), hasMarkdown('1. one'), hasMarkdown('a **b**')]).toEqual([false, true, true]);
    expect([hasMarkdown('a **b**'), hasMarkdown('a **b**')]).toEqual([true, true]);
  });
});
