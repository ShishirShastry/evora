// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { evaluateExpression, parseFieldInput, scrubDelta } from './core/math/expression';
import { FieldHistoryContext, MIXED, NumberField, type Mixed } from './ui/components/Fields';
import { addLayer, createDocument, patchNode } from './core';
import { createEditorStore } from './state/editorStore';

afterEach(cleanup);

describe('field arithmetic', () => {
  it('evaluates expressions with precedence and parentheses', () => {
    expect(evaluateExpression('10+5')).toBe(15);
    expect(evaluateExpression('2+3*4')).toBe(14);
    expect(evaluateExpression('(2+3)*4')).toBe(20);
    expect(evaluateExpression('2^3^2')).toBe(512);
    expect(evaluateExpression('100/4 - 5')).toBe(20);
    expect(evaluateExpression('1,5*2')).toBe(3);
    expect(evaluateExpression('-4')).toBe(-4);
    expect(evaluateExpression('abc')).toBeNull();
    expect(evaluateExpression('1/0')).toBeNull();
    expect(evaluateExpression('alert(1)')).toBeNull();
  });

  it('reads leading operators and Mixed+N as relative edits', () => {
    const plus = parseFieldInput('+10');
    expect(plus?.kind).toBe('relative');
    if (plus?.kind === 'relative') expect(plus.apply(5)).toBe(15);
    const times = parseFieldInput('*2');
    if (times?.kind === 'relative') expect(times.apply(7)).toBe(14);
    const mixed = parseFieldInput('Mixed+100');
    if (mixed?.kind === 'relative') expect(mixed.apply(1)).toBe(101);
    const minus = parseFieldInput('-=3');
    if (minus?.kind === 'relative') expect(minus.apply(10)).toBe(7);
    expect(parseFieldInput('-5')).toEqual({ kind: 'absolute', value: -5 });
    expect(parseFieldInput('3*(2+1)')).toEqual({ kind: 'absolute', value: 9 });
  });

  it('scrubs one unit per pixel, ten with Shift, a tenth with Alt', () => {
    expect(scrubDelta(12, {})).toBe(12);
    expect(scrubDelta(3, { shift: true })).toBe(30);
    expect(scrubDelta(5, { alt: true })).toBe(0.5);
  });
});

function field(value: number | Mixed, each?: (f: (n: number) => number) => void) {
  const commits: number[] = [];
  render(<NumberField label="X position" prefix="X" value={value} onCommit={(n) => commits.push(n)} onCommitEach={each} />);
  const input = screen.getByRole('textbox', { name: 'X position' }) as HTMLInputElement;
  return { input, commits };
}

describe('number field with math', () => {
  it('commits an evaluated expression', () => {
    const { input, commits } = field(10);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '10*3+2' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(commits).toEqual([32]);
  });

  it('applies a relative edit to each layer of a Mixed field', () => {
    const values = [5, 20];
    const { input, commits } = field(MIXED, (f) => values.splice(0, 2, ...values.map(f)));
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '+100' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(commits).toEqual([]);
    expect(values).toEqual([105, 120]);
  });

  it('applies a relative edit to the shown value without per-layer support', () => {
    const { input, commits } = field(8);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '*2' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(commits).toEqual([16]);
  });

  it('scrubs by dragging the prefix, as one undo step', () => {
    let begun = 0;
    let ended = 0;
    const commits: number[] = [];
    render(
      <FieldHistoryContext.Provider value={{ begin: () => (begun++, () => void ended++) }}>
        <NumberField label="Width" prefix="W" value={50} onCommit={(n) => commits.push(n)} />
      </FieldHistoryContext.Provider>,
    );
    const handle = document.querySelector('[data-scrub="Width"]') as HTMLElement;
    fireEvent.pointerDown(handle, { button: 0, clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 105, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 110, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientX: 110, pointerId: 1 });
    expect(commits).toEqual([55, 60]);
    expect([begun, ended]).toEqual([1, 1]);
  });
});

describe('squashing history', () => {
  it('folds several commits into one undo step', () => {
    const store = createEditorStore(createDocument('Test'));
    let id = '';
    store.getState().apply('Add', (d) => {
      const added = addLayer(d, 'RECTANGLE', store.getState().pageId, { x: 0, width: 10, height: 10 });
      id = added.id;
      return added.doc;
    });
    const rect = { id };
    const mark = store.getState().historyMark();
    for (const x of [1, 2, 3]) store.getState().apply('Move', (d) => patchNode(d, rect.id, { x }));
    const before = store.getState().undoStack.length;
    store.getState().squashHistory(mark, 'Scrub value');
    expect(store.getState().undoStack.length).toBe(before - 2);
    store.getState().undo();
    expect((store.getState().doc.nodes[rect.id] as { x: number }).x).toBe(0);
  });
});
