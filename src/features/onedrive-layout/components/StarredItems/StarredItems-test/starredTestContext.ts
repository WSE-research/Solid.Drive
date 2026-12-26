import { vi } from 'vitest';
import type { StarredContextValue } from '@/features/onedrive-layout/contexts/StarredContext/StarredContext-file/starredContextValue';

export const ROOT = 'https://alice.example/';
export const APP = `${ROOT}my-solid-app/`;
export const ALICE = `${ROOT}profile/card#me`;

/** A context value of a signed-in user with stars loaded; tests override what they need. */
export const starredValue = (overrides: Partial<StarredContextValue> = {}): StarredContextValue => ({
  enabled: true,
  loaded: true,
  readFailed: false,
  stars: [],
  storageRootUri: ROOT,
  catalogUri: `${APP}catalog.ttl`,
  webId: ALICE,
  solidFetch: vi.fn() as unknown as typeof fetch,
  reportError: vi.fn(),
  isStarred: () => false,
  canStar: () => true,
  setStarred: vi.fn().mockResolvedValue(true),
  ...overrides,
});
