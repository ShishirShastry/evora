import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import type { Board, BoardState } from './board';

/** The timer and voting of the open file, provided by the editor. Null where there is no editor (an embedded file). */
export const BoardContext = createContext<Board | null>(null);

export const useOptionalBoard = (): Board | null => useContext(BoardContext);

export function useBoard(): Board {
  const board = useContext(BoardContext);
  if (!board) throw new Error('This component must be rendered inside an editor');
  return board;
}

/** Subscribes a component to part of the state. The selector must return a stable value. */
export function useBoardState<T>(selector: (state: BoardState) => T): T {
  return useStore(useBoard().store, selector);
}
