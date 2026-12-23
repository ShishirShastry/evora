import type { BoardShape, BoardSide, ConnectorRoute } from '../document/boardTypes';
import { solidPaint } from '../document/factory';
import type { Document, NodeId, RGB } from '../document/schema';
import type { Point } from '../math/geometry';
import { applyToPoint, invert } from '../math/matrix';
import { getWorldMatrix } from '../scene/tree';
import { patchNode } from '../document/mutate';
import { addLayer } from '../ops/nodes';
import { addConnector } from './connectors';
import { addBoardItem, addConnectorLabel, BOARD_COLORS, BOARD_INK, connectorProps, SHAPE_SIZE, STICKY_SIZE, type BoardColor, type NoteItem } from './items';

/**
 * Whiteboards to start from. Each is made of the layers anyone could have
 * put there themselves (notes, shapes, connectors, sections and texts), so
 * nothing about it is special once it is on the page. The words are Evora's
 * own.
 */

export const BOARD_TEMPLATES = ['RETROSPECTIVE', 'BRAINSTORM', 'FLOWCHART', 'MIND_MAP', 'KANBAN', 'WEEKLY_PLAN'] as const;
export type BoardTemplate = (typeof BOARD_TEMPLATES)[number];

type ColorName = 'Yellow' | 'Orange' | 'Red' | 'Pink' | 'Purple' | 'Blue' | 'Teal' | 'Green' | 'Gray' | 'White';
const colored = (name: ColorName): BoardColor => BOARD_COLORS.find((each) => each.name === name) as BoardColor;
/** A colour thinned with white, for what notes lie on. */
const pale = ({ name, fill }: BoardColor): RGB => {
  const share = name === 'Gray' ? 0.7 : 0.35;
  return { r: 1 - (1 - fill.r) * share, g: 1 - (1 - fill.g) * share, b: 1 - (1 - fill.b) * share };
};

/** Puts a template's layers on a page, one after another. Places are measured from the template's own corner. */
class Builder {
  readonly ids: NodeId[] = [];

  constructor(
    public doc: Document,
    private readonly pageId: NodeId,
    private readonly origin: Point,
  ) {}

  private item(parentId: NodeId | null, item: NoteItem, rect: { x: number; y: number; width: number; height: number }, look: ColorName, text: string): NodeId {
    const made = addBoardItem(this.doc, parentId ?? this.pageId, item, { ...rect, x: this.origin.x + rect.x, y: this.origin.y + rect.y }, colored(look));
    this.doc = text ? patchNode(patchNode(made.doc, made.textId, { characters: text }), made.id, { name: text.split('\n')[0] as string }) : made.doc;
    if (!parentId) this.ids.push(made.id);
    return made.id;
  }

  note(x: number, y: number, color: ColorName, text = '', parentId: NodeId | null = null): NodeId {
    return this.item(parentId, { type: 'STICKY' }, { x, y, width: STICKY_SIZE, height: STICKY_SIZE }, color, text);
  }

  shape(shape: BoardShape, x: number, y: number, color: ColorName, text: string, size: { width: number; height: number } = SHAPE_SIZE): NodeId {
    return this.item(null, { type: 'SHAPE', shape }, { x, y, ...size }, color, text);
  }

  text(x: number, y: number, characters: string, fontSize: number, fontWeight = 400, parentId: NodeId | null = null): void {
    const at = applyToPoint(invert(getWorldMatrix(this.doc, parentId ?? this.pageId)), { x: this.origin.x + x, y: this.origin.y + y });
    const made = addLayer(this.doc, 'TEXT', parentId ?? this.pageId, { name: characters, characters, ...at, fontSize, fontWeight, fills: [solidPaint(BOARD_INK)], textAutoResize: 'WIDTH_AND_HEIGHT' });
    this.doc = made.doc;
    if (!parentId) this.ids.push(made.id);
  }

  section(x: number, y: number, width: number, height: number, name: string, color: ColorName): NodeId {
    const made = addLayer(this.doc, 'FRAME', this.pageId, { name, kind: 'SECTION', x: this.origin.x + x, y: this.origin.y + y, width, height, fills: [solidPaint(pale(colored(color)))], cornerRadius: 12, clipsContent: false });
    this.doc = made.doc;
    this.ids.push(made.id);
    return made.id;
  }

  join(from: NodeId, to: NodeId, options: { sides?: [BoardSide, BoardSide]; route?: ConnectorRoute; label?: string; arrow?: boolean } = {}): void {
    const { sides, route = 'ELBOW', label, arrow = true } = options;
    const made = addConnector(this.doc, this.pageId, { nodeId: from, side: sides?.[0] ?? 'AUTO' }, { nodeId: to, side: sides?.[1] ?? 'AUTO' }, { ...connectorProps(route), ...(arrow ? {} : { endArrow: 'NONE' as const }) });
    this.doc = made.doc;
    this.ids.push(made.id);
    const written = label ? addConnectorLabel(this.doc, made.id) : null;
    if (!written || !label) return;
    this.doc = patchNode(patchNode(written.doc, written.textId, { characters: label }), written.id, { name: label });
    this.ids.push(written.id);
  }
}

/** The room round notes in a section, and between them. */
const GAP = 24;
/** Under a section's top edge, for a heading. */
const HEAD = 72;

/** Sections side by side, each with a heading and its notes below one another. */
function columns(b: Builder, y: number, list: readonly { name: string; color: ColorName; notes: readonly string[]; hint?: string }[], rows: number): void {
  const width = STICKY_SIZE + 2 * GAP;
  list.forEach(({ name, color, notes, hint }, i) => {
    const x = i * (width + GAP);
    const section = b.section(x, y, width, HEAD + rows * (STICKY_SIZE + GAP), name, color);
    b.text(x + GAP, y + (hint ? 16 : 24), name, 20, 600, section);
    if (hint) b.text(x + GAP, y + 44, hint, 13, 400, section);
    notes.forEach((text, row) => b.note(x + GAP, y + HEAD + row * (STICKY_SIZE + GAP), color, text, section));
  });
}

const BUILD: Readonly<Record<BoardTemplate, (b: Builder) => void>> = {
  RETROSPECTIVE(b) {
    b.text(0, 0, 'Retrospective', 40, 700);
    b.text(0, 58, 'Ten quiet minutes to write, then read them out and vote on what to talk about.', 18);
    columns(
      b,
      112,
      [
        { name: 'Went well', color: 'Green', hint: 'Worth doing again', notes: ['Something that worked, and why', ''] },
        { name: 'Was hard', color: 'Red', hint: 'It cost time or nerves', notes: ['What got in the way?', ''] },
        { name: 'Puzzles us', color: 'Purple', hint: 'Open questions', notes: ['What do we not understand yet?', ''] },
        { name: 'We will try', color: 'Blue', hint: 'Small, and by whom', notes: ['One change for the next weeks', ''] },
      ],
      3,
    );
  },

  BRAINSTORM(b) {
    b.text(0, 0, 'Brainstorm', 40, 700);
    b.text(0, 58, 'Many ideas first. Build on each other’s. Choose later.', 18);
    b.shape('SPEECH', 0, 120, 'White', 'How might we …?', { width: 420, height: 170 });
    const step = STICKY_SIZE + GAP;
    const ideas = b.section(0, 330, 4 * step + GAP, HEAD + 2 * step, 'Ideas', 'Gray');
    b.text(GAP, 354, 'Ideas', 20, 600, ideas);
    const palette: readonly ColorName[] = ['Yellow', 'Pink', 'Blue', 'Green', 'Orange', 'Purple', 'Teal', 'Yellow'];
    palette.forEach((color, i) => b.note(GAP + (i % 4) * step, 330 + HEAD + Math.floor(i / 4) * step, color, i === 0 ? 'One idea on each note' : '', ideas));
    const best = b.section(4 * step + 2 * GAP + 24, 330, step + GAP, HEAD + 2 * step, 'Worth a closer look', 'Yellow');
    b.text(4 * step + 3 * GAP + 24, 354, 'Worth a closer look', 20, 600, best);
    b.note(4 * step + 3 * GAP + 24, 330 + HEAD, 'White', 'Move the ones with most votes here', best);
  },

  FLOWCHART(b) {
    b.text(0, 0, 'Flowchart', 40, 700);
    const start = b.shape('ROUNDED', 0, 120, 'Green', 'Request comes in');
    const check = b.shape('RECTANGLE', 280, 120, 'White', 'Read it through');
    const enough = b.shape('DIAMOND', 560, 90, 'Yellow', 'Is all there?', { width: 200, height: 170 });
    const work = b.shape('RECTANGLE', 880, 120, 'White', 'Do the work');
    const end = b.shape('ROUNDED', 1160, 120, 'Red', 'Tell them it is done');
    const ask = b.shape('PARALLELOGRAM', 570, 360, 'Blue', 'Ask for what is missing');
    const keep = b.shape('CYLINDER', 880, 350, 'Teal', 'Records', { width: 180, height: 130 });
    b.join(start, check);
    b.join(check, enough);
    b.join(enough, work, { label: 'Yes' });
    b.join(work, end);
    b.join(enough, ask, { sides: ['BOTTOM', 'TOP'], label: 'No' });
    b.join(ask, check, { sides: ['LEFT', 'BOTTOM'] });
    b.join(work, keep, { sides: ['BOTTOM', 'TOP'] });
  },

  MIND_MAP(b) {
    const middle = b.shape('ELLIPSE', 480, 290, 'Yellow', 'Main topic', { width: 240, height: 140 });
    const branches: readonly { name: string; color: ColorName; x: number; y: number }[] = [
      { name: 'Who is it for?', color: 'Blue', x: 860, y: 110 },
      { name: 'What do they need?', color: 'Green', x: 860, y: 500 },
      { name: 'What do we have?', color: 'Pink', x: 160, y: 110 },
      { name: 'What is missing?', color: 'Purple', x: 160, y: 500 },
    ];
    for (const { name, color, x, y } of branches) {
      const right = x > 480;
      const branch = b.shape('ROUNDED', x, y, color, name);
      b.join(middle, branch, { route: 'CURVED', sides: right ? ['RIGHT', 'LEFT'] : ['LEFT', 'RIGHT'], arrow: false });
      for (const dy of [-60, 80]) {
        const leaf = b.shape('ROUNDED', right ? x + 270 : x - 250, y + dy, 'White', dy < 0 ? 'A thought' : 'Another', { width: 160, height: 70 });
        b.join(branch, leaf, { route: 'CURVED', sides: right ? ['RIGHT', 'LEFT'] : ['LEFT', 'RIGHT'], arrow: false });
      }
    }
  },

  KANBAN(b) {
    b.text(0, 0, 'Board', 40, 700);
    b.text(0, 58, 'Move a note to the right as the work goes on.', 18);
    columns(
      b,
      112,
      [
        { name: 'Ideas', color: 'Gray', hint: 'Not decided yet', notes: ['Something we could do'] },
        { name: 'Next', color: 'Yellow', hint: 'Most important on top', notes: ['A task, small enough for a few days', ''] },
        { name: 'Doing', color: 'Blue', hint: 'Three at most', notes: ['Who is on it?'] },
        { name: 'To check', color: 'Purple', hint: 'By someone else', notes: [''] },
        { name: 'Done', color: 'Green', hint: 'Well done', notes: [''] },
      ],
      3,
    );
  },

  WEEKLY_PLAN(b) {
    b.text(0, 0, 'The week', 40, 700);
    const goals: readonly string[] = ['The one thing that has to happen', 'Good to have', 'Can wait'];
    b.text(0, 74, 'This week', 20, 600);
    goals.forEach((goal, i) => b.shape('ROUNDED', i * 300, 110, i === 0 ? 'Orange' : 'White', goal, { width: 276, height: 80 }));
    columns(
      b,
      226,
      [
        { name: 'Monday', color: 'Yellow', notes: ['Plan the week', ''] },
        { name: 'Tuesday', color: 'Teal', notes: [''] },
        { name: 'Wednesday', color: 'Blue', notes: [''] },
        { name: 'Thursday', color: 'Purple', notes: [''] },
        { name: 'Friday', color: 'Pink', notes: ['', 'Look back: what is left over?'] },
      ],
      3,
    );
  },
};

/** Puts a template on a page with its top left corner at a point. `ids` are its layers on the page itself. */
export function addTemplate(doc: Document, pageId: NodeId, template: BoardTemplate, at: Point): { doc: Document; ids: NodeId[] } {
  const builder = new Builder(doc, pageId, at);
  BUILD[template](builder);
  return { doc: builder.doc, ids: builder.ids };
}
