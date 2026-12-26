/**
 * Context object and hook for the user's starred items. Split out from
 * the provider component so React Fast Refresh treats every edit to the
 * provider as a hot replacement instead of a full page reload.
 *
 * @packageDocumentation
 */

import { createContext, useContext } from 'react';
import type { StarRecord } from '@/infrastructure/solid/starredItems';

/**
 * What {@link useStarred} gives a component.
 *
 * @public
 */
export interface StarredContextValue {
  /** Whether stars can be read and written: a provider is mounted, and the user and their storage are known. */
  enabled: boolean;
  /** Whether the starred document has been read once (or the read failed). */
  loaded: boolean;
  /** Whether the last read failed. The stars of the read before stay. */
  readFailed: boolean;
  /** The stars, with changes this tab is still writing already applied. */
  stars: readonly StarRecord[];
  /** The signed-in user's storage root and catalog, for resolving their own stars. */
  storageRootUri: string | undefined;
  catalogUri: string | undefined;
  webId: string | undefined;
  /** The session's fetch, which reads the user's and their contacts' items. */
  solidFetch: typeof fetch | undefined;
  /** Shows an error message (a toast), or does nothing outside a provider. */
  reportError: (message: string) => void;
  /** Whether the item with this address is starred. */
  isStarred: (itemUri: string) => boolean;
  /** Whether the item with this address can be starred at all. */
  canStar: (itemUri: string) => boolean;
  /**
   * Stars or unstars an item. The change shows at once and is undone, with
   * a message naming the item, when it could not be written. Resolves to
   * whether it was written.
   */
  setStarred: (itemUri: string, starred: boolean, name: string) => Promise<boolean>;
}

const NO_STARS: StarredContextValue = {
  enabled: false,
  loaded: false,
  readFailed: false,
  stars: [],
  storageRootUri: undefined,
  catalogUri: undefined,
  webId: undefined,
  solidFetch: undefined,
  reportError: () => undefined,
  isStarred: () => false,
  canStar: () => false,
  setStarred: () => Promise.resolve(false),
};

/**
 * Underlying React context. Consumers call {@link useStarred}.
 *
 * @internal
 */
export const StarredContext = createContext<StarredContextValue>(NO_STARS);

/**
 * The user's starred items. Outside a `StarredProvider` (the classic
 * layout, or a component rendered on its own in a test) nothing is
 * starred and nothing can be.
 *
 * @public
 */
export function useStarred(): StarredContextValue {
  return useContext(StarredContext);
}
