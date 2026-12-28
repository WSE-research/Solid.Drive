/**
 * Global pub/sub for the starred items. A single counter: the user has one
 * starred document, and whatever changes it (a star, an unstar, a
 * permanent deletion that forgot stars) wakes every reader at once.
 *
 * @packageDocumentation
 */

import { useSyncExternalStore } from 'react';
import { createGlobalVersionStore } from '@/shared/utils/createVersionStore';

const store = createGlobalVersionStore();

/**
 * Bump the starred-items version and wake every subscriber, so they read
 * the starred document again.
 *
 * @public
 */
export const notifyStarsChanged = store.notify;

/**
 * Subscribe to the starred-items version.
 *
 * @public
 */
export function useStarredVersion(): number {
  return useSyncExternalStore(store.subscribe, store.getVersion, () => 0);
}

/**
 * @internal
 */
export const __resetStarredVersionForTests = store.reset;
