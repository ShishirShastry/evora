import { BOARD_COLORS, boardFillOf, isBoardItem, isConnector, patchNodes, setBoardColor, setBoardShape, type LayerNode, type LayerPatch, type NodeId } from '../../core';
import { BoardColors, BoardShapes, ConnectorRoutes, shapeName } from '../components/BoardOptions';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { Section } from './panelParts';

export const isBoardLayer = (layer: LayerNode): boolean => (isBoardItem(layer) && layer.board.type !== 'LABEL') || isConnector(layer);

/** What a layer made with a whiteboard tool is called, or null for any other layer. */
export function boardLabel(layer: LayerNode): string | null {
  if (isConnector(layer)) return 'Connector';
  if (!isBoardItem(layer)) return null;
  if (layer.board.type === 'LABEL') return 'Connector text';
  return layer.board.type === 'STICKY' ? 'Sticky note' : shapeName(layer.board.shape);
}

/** The one value all have, or null where they differ or there are none. */
function same<T>(values: readonly T[]): T | null {
  return values.length > 0 && values.every((value) => value === values[0]) ? (values[0] as T) : null;
}

/** The colour and shape of sticky notes and shapes, and the path of connectors. */
export function BoardSection({ layers }: { layers: LayerNode[] }) {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const items = layers.filter(isBoardItem).filter((item) => item.board.type !== 'LABEL');
  const shapes = items.flatMap((item) => (item.board.type === 'SHAPE' ? [{ id: item.id, shape: item.board.shape }] : []));
  const connectors = layers.filter(isConnector);
  const colorOf = (id: NodeId): number => {
    const fill = boardFillOf(doc, id);
    return fill ? BOARD_COLORS.findIndex(({ fill: c }) => Math.abs(c.r - fill.r) + Math.abs(c.g - fill.g) + Math.abs(c.b - fill.b) < 0.01) : -1;
  };
  return (
    <Section title="Whiteboard">
      {shapes.length > 0 && (
        <BoardShapes value={same(shapes.map(({ shape }) => shape))} onChange={(shape) => store.getState().apply('Change shape', (d) => setBoardShape(d, shapes.map(({ id }) => id), shape))} />
      )}
      {items.length > 0 && (
        <BoardColors
          label="Color"
          value={same(items.map(({ id }) => colorOf(id)))}
          onChange={(index) => {
            const look = BOARD_COLORS[index];
            if (look) store.getState().apply('Change color', (d) => setBoardColor(d, items.map(({ id }) => id), look));
          }}
        />
      )}
      {connectors.length > 0 && (
        <ConnectorRoutes
          value={same(connectors.map(({ connector }) => connector.route))}
          onChange={(route) => {
            const patches: Record<NodeId, LayerPatch> = {};
            for (const layer of connectors) patches[layer.id] = { connector: { ...layer.connector, route } };
            store.getState().apply('Change connector path', (d) => patchNodes(d, patches));
          }}
        />
      )}
    </Section>
  );
}
