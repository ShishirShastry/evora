/**
 * Arithmetic typed into a number field, as in Figma: `10+5`, `(4+2)*3`,
 * `100/3`, `2^3`, and relative edits that start with an operator (`+10`,
 * `*2`, `/2`, `-5` is a plain negative number). No `eval`: a small
 * recursive-descent parser over + - * / ^ % and parentheses.
 */

export type FieldExpression =
  | { kind: 'absolute'; value: number }
  /** Applied to the current value of each layer: "+10", "*2", "/2", "-=5". */
  | { kind: 'relative'; apply: (current: number) => number };

class Parser {
  private pos = 0;
  constructor(private readonly src: string) {}

  parse(): number {
    const value = this.sum();
    this.space();
    if (this.pos !== this.src.length) throw new Error('Unexpected input');
    return value;
  }

  private space(): void {
    while (this.src[this.pos] === ' ') this.pos++;
  }

  private peek(): string | undefined {
    this.space();
    return this.src[this.pos];
  }

  private sum(): number {
    let value = this.product();
    for (;;) {
      const op = this.peek();
      if (op !== '+' && op !== '-') return value;
      this.pos++;
      const rhs = this.product();
      value = op === '+' ? value + rhs : value - rhs;
    }
  }

  private product(): number {
    let value = this.power();
    for (;;) {
      const op = this.peek();
      if (op !== '*' && op !== '/' && op !== '%' && op !== 'x' && op !== '×' && op !== '÷') return value;
      this.pos++;
      const rhs = this.power();
      if (op === '/' || op === '÷') value = value / rhs;
      else if (op === '%') value = value % rhs;
      else value = value * rhs;
    }
  }

  private power(): number {
    const base = this.unary();
    if (this.peek() === '^') {
      this.pos++;
      return base ** this.power();
    }
    return base;
  }

  private unary(): number {
    const op = this.peek();
    if (op === '-') {
      this.pos++;
      return -this.unary();
    }
    if (op === '+') {
      this.pos++;
      return this.unary();
    }
    return this.atom();
  }

  private atom(): number {
    if (this.peek() === '(') {
      this.pos++;
      const value = this.sum();
      if (this.peek() !== ')') throw new Error('Missing )');
      this.pos++;
      return value;
    }
    this.space();
    const match = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(this.src.slice(this.pos));
    if (!match) throw new Error('Expected a number');
    this.pos += match[0].length;
    return Number(match[0]);
  }
}

/** Evaluates an arithmetic expression; null when it is not one. */
export function evaluateExpression(input: string): number | null {
  const src = input.trim().replace(/,/g, '.');
  if (src === '') return null;
  try {
    const value = new Parser(src).parse();
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Reads what was typed into a number field. A leading `+`, `*`, `/`, `x`
 * (or `-=`) makes the edit relative to each layer's value, so "Mixed" fields
 * can be nudged together ("+100" moves every layer 100 to the right). A
 * leading "-" followed by a number is a negative number, as Figma reads it.
 * Text such as "Mixed+10" or "mixed*2" is relative too.
 */
export function parseFieldInput(input: string): FieldExpression | null {
  let src = input.trim().replace(/,/g, '.');
  src = src.replace(/^mixed\s*/i, '');
  const relative = /^(\+|\*|\/|x|×|÷|-=|\+=|\*=|\/=)\s*(.*)$/i.exec(src);
  if (relative) {
    const op = (relative[1] as string).replace('=', '');
    const operand = evaluateExpression(relative[2] as string);
    if (operand === null) return null;
    const apply = (current: number): number => {
      switch (op) {
        case '+':
          return current + operand;
        case '-':
          return current - operand;
        case '/':
        case '÷':
          return operand === 0 ? current : current / operand;
        default:
          return current * operand;
      }
    };
    return { kind: 'relative', apply };
  }
  const value = evaluateExpression(src);
  return value === null ? null : { kind: 'absolute', value };
}

/**
 * The value change of a horizontal scrub: one unit per pixel, ten with
 * Shift, a tenth with Alt, as in Figma's drag-to-scrub on field labels.
 */
export function scrubDelta(dxPixels: number, modifiers: { shift?: boolean; alt?: boolean }): number {
  const factor = modifiers.shift ? 10 : modifiers.alt ? 0.1 : 1;
  return Math.round(dxPixels * factor * 100) / 100;
}
