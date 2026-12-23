/**
 * What the whiteboard tools make next: the colour of sticky notes and shapes,
 * the outline of shapes, the path of connectors and which stamp. Not part of the document;
 * kept for as long as the application is open.
 */
import { createStore } from 'zustand/vanilla';
import type { BoardShape, BoardStamp, ConnectorRoute } from '../core';

export interface BoardSettings {
  /** Indices into `BOARD_COLORS`. */
  stickyColor: number;
  shapeColor: number;
  shape: BoardShape;
  route: ConnectorRoute;
  stamp: BoardStamp;
}

export const boardSettings = createStore<BoardSettings>()(() => ({ stickyColor: 0, shapeColor: 9, shape: 'RECTANGLE', route: 'ELBOW', stamp: 'THUMBS_UP' }));
