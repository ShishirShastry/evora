import { useSyncExternalStore } from 'react';
import { copyRestricted, subscribeCopyRestricted } from '../../state/shareRestrictions';

/** Whether the open shared file keeps the person looking from copying, exporting and Dev Mode (src/state/shareRestrictions.ts). */
export function useCopyRestricted(): boolean {
  return useSyncExternalStore(subscribeCopyRestricted, copyRestricted, copyRestricted);
}
