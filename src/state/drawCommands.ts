/**
 * Commands of the Draw tools (1.1): Brush (B), Shape builder (Shift+M),
 * text on a path, repeats, outline of a brush, rotation origin reset.
 * Spread into `COMMANDS` by commands.ts.
 */
import type { NodeId } from '../core/document/schema';
import { applyRepeat, repeatOf } from '../core/ops/repeat';
import { shapeBuilderSession } from '../core/ops/shapeBuilder';
import { attachTextToPath, detachTextFromPath, textPathPair } from '../core/ops/textPath';
import { patchNodes } from '../core/document/mutate';
import { setRotationOrigin, rotationOriginFor } from '../engine/input/rotationOrigin';
import type { Command } from './commands';
import type { EditorState, EditorStore } from './editorStore';

const selectedText = (state: EditorState): NodeId | null => {
  if (state.selection.length !== 1) return null;
  const node = state.doc.nodes[state.selection[0] as NodeId];
  return node?.type === 'TEXT' && node.textPath ? node.id : null;
};

/** Gives the selected layers a live repeat (or takes it off with `kind` null). */
export function setRepeat(store: EditorStore, kind: 'LINEAR' | 'RADIAL' | null): void {
  const { selection, apply } = store.getState();
  apply(kind ? 'Repeat' : 'Remove repeat', (doc) => {
    const patches: Record<NodeId, { repeat: undefined | { kind: 'LINEAR' | 'RADIAL'; count: number } }> = {};
    for (const id of selection) {
      const node = doc.nodes[id];
      if (!node || node.type === 'PAGE') continue;
      patches[id] = { repeat: kind ? { kind, count: kind === 'LINEAR' ? 3 : 8 } : undefined };
    }
    return patchNodes(doc, patches);
  });
}

export function flattenRepeats(store: EditorStore): void {
  const { selection, apply } = store.getState();
  const made: NodeId[] = [];
  apply('Flatten repeat', (doc) => {
    let next = doc;
    for (const id of selection) {
      const out = applyRepeat(next, id);
      if (!out) continue;
      next = out.doc;
      made.push(...out.ids);
    }
    return next;
  });
  if (made.length > 0) store.getState().setSelection(made);
}

export const DRAW_COMMANDS: readonly Command[] = [
  {
    id: 'tool.brush',
    label: 'Brush',
    group: 'Tools',
    shortcut: 'B',
    keys: [{ code: 'KeyB' }],
    run: ({ store, app }) => {
      app.cancelInteraction();
      store.getState().setTool('brush');
    },
  },
  {
    id: 'tool.shapeBuilder',
    label: 'Shape builder',
    group: 'Tools',
    shortcut: 'Shift+M',
    keys: [{ code: 'KeyM', shift: true }],
    run: ({ store, app }) => {
      app.cancelInteraction();
      // Developer Mode has no drawing tools: there, as in Figma's Dev Mode, Shift+M is the measure tool.
      if (store.getState().rightTab === 'inspect') {
        store.getState().setMeasuring(!store.getState().measuring);
        return;
      }
      store.getState().setTool('shapeBuilder');
    },
  },
  {
    id: 'object.textOnPath',
    label: 'Put text on path',
    group: 'Object',
    enabled: (state) => textPathPair(state.doc, state.selection) !== null,
    run: ({ store }) => {
      const { doc, selection, apply } = store.getState();
      const pair = textPathPair(doc, selection);
      if (!pair) return;
      apply('Put text on path', (d) => attachTextToPath(d, pair.textId, pair.pathId));
      store.getState().setSelection([pair.textId]);
    },
  },
  {
    id: 'object.detachTextFromPath',
    label: 'Take text off path',
    group: 'Object',
    enabled: (state) => selectedText(state) !== null,
    run: ({ store }) => {
      const id = selectedText(store.getState());
      if (id) store.getState().apply('Take text off path', (doc) => detachTextFromPath(doc, id));
    },
  },
  {
    id: 'object.repeatLinear',
    label: 'Repeat in a row',
    group: 'Object',
    enabled: (state) => state.selection.length > 0,
    run: ({ store }) => setRepeat(store, 'LINEAR'),
  },
  {
    id: 'object.repeatRadial',
    label: 'Repeat around a centre',
    group: 'Object',
    enabled: (state) => state.selection.length > 0,
    run: ({ store }) => setRepeat(store, 'RADIAL'),
  },
  {
    id: 'object.flattenRepeat',
    label: 'Flatten repeat',
    group: 'Object',
    enabled: (state) => state.selection.some((id) => repeatOf(state.doc.nodes[id]) !== null),
    run: ({ store }) => flattenRepeats(store),
  },
  {
    id: 'object.shapeBuilderReady',
    label: 'Shape builder on selection',
    group: 'Object',
    enabled: (state) => shapeBuilderSession(state.doc, state.selection) !== null,
    run: ({ store }) => store.getState().setTool('shapeBuilder'),
  },
  {
    id: 'object.resetRotationOrigin',
    label: 'Reset rotation origin',
    group: 'Object',
    enabled: (state) => rotationOriginFor(state.selection) !== null,
    run: ({ store }) => setRotationOrigin(store.getState().selection, null),
  },
];
