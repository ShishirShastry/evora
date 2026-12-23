import { useStore } from 'zustand';
import { reader, readerOn } from '../../state/reader';

/** Whether screen reader support is on, for a component to follow. */
export function useReaderOn(): boolean {
  return useStore(reader, readerOn);
}
