/**
 * Provider of the user's starred items for the OneDrive-inspired layout.
 *
 * @remarks
 * Reads the private starred document (`my-solid-app/starred.ttl`) when it
 * mounts, whenever something changed it (`notifyStarsChanged`), and when
 * the tab gets the focus back, so a star set in another tab shows up. A
 * read that fails keeps the stars of the read before: a failed read never
 * makes stars disappear, and it never writes anything.
 *
 * A star or unstar shows at once. It is undone, with a message, when the
 * write fails.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FunctionComponent, ReactNode } from 'react';
import { useSolidAuth } from '@ldo/solid-react';
import {
  canBeStarred,
  getStarredDocumentUri,
  readStars,
  starItem,
  starKey,
  unstarItem,
  type StarRecord,
} from '@/infrastructure/solid/starredItems';
import { notifyStarsChanged, useStarredVersion } from '@/shared/hooks/useStarredVersion';
import { useNotifications } from '@/shared/contexts/NotificationContext';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import { StarredContext, type StarredContextValue } from './starredContextValue';

/** A change this tab is still writing. */
interface PendingChange {
  starred: boolean;
  created: string;
}

/** The stars with one change applied. */
function applyChange(stars: readonly StarRecord[], key: string, change: PendingChange): StarRecord[] {
  const others = stars.filter((star) => star.itemUri !== key);
  if (!change.starred) return others;
  const known = stars.find((star) => star.itemUri === key);
  return [...others, known ?? { itemUri: key, created: change.created }];
}

/**
 * Props of {@link StarredProvider}.
 *
 * @public
 */
export interface StarredProviderProps {
  /** The signed-in user's storage root; stars are off while it is unknown. */
  storageRootUri: string | undefined;
  /** The signed-in user's catalog, passed on to the views that resolve stars. */
  catalogUri: string | undefined;
  children: ReactNode;
}

/**
 * Provides {@link useStarred} to the layout.
 *
 * @public
 */
export const StarredProvider: FunctionComponent<StarredProviderProps> = ({ storageRootUri, catalogUri, children }) => {
  const translate = useStyleLabel();
  const { session, fetch: solidFetch } = useSolidAuth();
  const { showError } = useNotifications();
  const webId = session.webId;
  const documentUri = storageRootUri ? getStarredDocumentUri(storageRootUri) : undefined;
  const enabled = Boolean(documentUri && webId);
  const version = useStarredVersion();

  const [read, setRead] = useState<{ documentUri: string; stars: readonly StarRecord[] } | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [pending, setPending] = useState<ReadonlyMap<string, PendingChange>>(new Map());

  useEffect(() => {
    if (!documentUri || !webId) return;
    let cancelled = false;
    readStars(documentUri, solidFetch).then(
      (stars) => {
        if (cancelled) return;
        setRead({ documentUri, stars });
        setReadFailed(false);
      },
      () => {
        if (cancelled) return;
        // Keep what was read before; only say that this read failed.
        setRead((current) => (current && current.documentUri === documentUri ? current : { documentUri, stars: [] }));
        setReadFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [documentUri, webId, solidFetch, version]);

  // Another tab or device may have changed the stars.
  useEffect(() => {
    if (!enabled) return;
    const refresh = (): void => notifyStarsChanged();
    const handleVisibility = (): void => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [enabled]);

  // Stars of another user's document (after a sign-out and in) never show.
  const readStarsOfDocument = read && read.documentUri === documentUri ? read.stars : null;

  const stars = useMemo(() => {
    let result: readonly StarRecord[] = readStarsOfDocument ?? [];
    for (const [key, change] of pending) result = applyChange(result, key, change);
    return result;
  }, [readStarsOfDocument, pending]);

  const starredKeys = useMemo(() => new Set(stars.map((star) => star.itemUri)), [stars]);
  const isStarred = useCallback((itemUri: string) => starredKeys.has(starKey(itemUri)), [starredKeys]);
  const canStar = useCallback((itemUri: string) => enabled && canBeStarred(itemUri), [enabled]);

  const setStarred = useCallback(
    async (itemUri: string, starred: boolean, name: string): Promise<boolean> => {
      if (!documentUri || !webId || !canBeStarred(itemUri)) return false;
      const key = starKey(itemUri);
      const change: PendingChange = { starred, created: new Date().toISOString() };
      setPending((current) => new Map(current).set(key, change));
      let written = false;
      try {
        if (starred) {
          await starItem({ documentUri, itemUri, ownerWebId: webId, fetch: solidFetch, now: new Date(change.created) });
        } else {
          await unstarItem({ documentUri, itemUri, fetch: solidFetch });
        }
        written = true;
        // Keep the change until the next read confirms it.
        setRead((current) =>
          current && current.documentUri === documentUri
            ? { documentUri, stars: applyChange(current.stars, key, change) }
            : current,
        );
      } catch {
        showError(
          starred
            ? translate('oneDriveLayout.toast.starFail', { name, defaultValue: 'Could not add "{{name}}" to Starred' })
            : translate('oneDriveLayout.toast.unstarFail', { name, defaultValue: 'Could not remove "{{name}}" from Starred' }),
        );
      } finally {
        setPending((current) => {
          if (current.get(key) !== change) return current;
          const next = new Map(current);
          next.delete(key);
          return next;
        });
        notifyStarsChanged();
      }
      return written;
    },
    [documentUri, webId, solidFetch, showError, translate],
  );

  const value = useMemo<StarredContextValue>(
    () => ({
      enabled,
      loaded: readStarsOfDocument !== null,
      readFailed,
      stars,
      storageRootUri,
      catalogUri,
      webId,
      solidFetch,
      reportError: showError,
      isStarred,
      canStar,
      setStarred,
    }),
    [enabled, readStarsOfDocument, readFailed, stars, storageRootUri, catalogUri, webId, solidFetch, showError, isStarred, canStar, setStarred],
  );

  return <StarredContext.Provider value={value}>{children}</StarredContext.Provider>;
};
