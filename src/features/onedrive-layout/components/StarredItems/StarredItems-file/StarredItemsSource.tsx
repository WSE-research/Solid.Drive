/**
 * Resolves the user's stars into the items a starred list shows, and
 * hands them to its child function.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FunctionComponent, ReactNode } from 'react';
import { useSolidAuth } from '@ldo/solid-react';
import { useCatalog } from '@/features/file-explorer/hooks/useCatalog';
import { useContacts } from '@/features/file-explorer/hooks/useContacts';
import { useSharedCatalog } from '@/features/file-explorer/hooks/useSharedCatalog';
import { isInsideStorage } from '@/infrastructure/solid/storageScope';
import { useStarredVersion } from '@/shared/hooks/useStarredVersion';
import { useStarred } from '@/features/onedrive-layout/contexts/StarredContext';
import type { FetchFn } from '@/types';
import type { CatalogEntry } from '@/types';
import { resolveStarredItems, type StarProbe, type StarredItem } from './resolveStarredItems';

const NO_ROWS: CatalogEntry[] = [];

/** Statuses that say the item is not there for this user. */
const NOT_THERE = new Set([401, 403, 404, 410]);

/**
 * Checks an own item that is not in the catalog. Undefined when the check
 * says nothing (a server error, or no answer): the item keeps what an
 * earlier check found, or is left out for now.
 */
async function probe(uri: string, fetch: FetchFn): Promise<StarProbe | undefined> {
  try {
    const response = await fetch(uri, { method: 'HEAD', cache: 'no-store' });
    if (response.ok) {
      const lastModified = response.headers.get('Last-Modified');
      const time = lastModified ? Date.parse(lastModified) : Number.NaN;
      return { found: true, modified: Number.isNaN(time) ? undefined : new Date(time).toISOString() };
    }
    return NOT_THERE.has(response.status) ? { found: false } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reports the items one contact shares with the user and the user can
 * open. Renders nothing.
 */
const SharedStarSource: FunctionComponent<{
  contactWebId: string;
  viewerWebId: string;
  onEntries: (contactWebId: string, entries: readonly CatalogEntry[]) => void;
}> = ({ contactWebId, viewerWebId, onEntries }) => {
  const { sharedEntries } = useSharedCatalog(contactWebId, viewerWebId);
  useEffect(() => {
    onEntries(contactWebId, sharedEntries);
  }, [contactWebId, sharedEntries, onEntries]);
  return null;
};

/**
 * What a starred list gets.
 *
 * @public
 */
export interface StarredItemsState {
  items: readonly StarredItem[];
  /** True until the stars and the catalog have been read once. */
  loading: boolean;
}

/**
 * Props of {@link StarredItemsSource}.
 *
 * @public
 */
export interface StarredItemsSourceProps {
  children: (state: StarredItemsState) => ReactNode;
}

const NO_ITEMS: StarredItemsState = { items: [], loading: false };

/**
 * Resolves the stars of `useStarred()` into items (see
 * `resolveStarredItems`): reads the user's catalog, checks own items that
 * are not in it, and reads what each contact shares when an item of
 * someone else is starred. Outside a `StarredProvider` there are none, and
 * nothing is read.
 *
 * @public
 */
export const StarredItemsSource: FunctionComponent<StarredItemsSourceProps> = ({ children }) => {
  const { enabled } = useStarred();
  if (!enabled) return <>{children(NO_ITEMS)}</>;
  return <ResolvedStarredItems>{children}</ResolvedStarredItems>;
};

const ResolvedStarredItems: FunctionComponent<StarredItemsSourceProps> = ({ children }) => {
  const { fetch: solidFetch } = useSolidAuth();
  const { stars, loaded, storageRootUri, catalogUri, webId } = useStarred();
  const { entries, folderEntries, loading: catalogLoading } = useCatalog(catalogUri);
  const contacts = useContacts();
  const version = useStarredVersion();

  const ownRows = useMemo(() => [...(entries ?? NO_ROWS), ...(folderEntries ?? NO_ROWS)], [entries, folderEntries]);
  const [probes, setProbes] = useState<ReadonlyMap<string, StarProbe>>(new Map());
  const [shared, setShared] = useState<ReadonlyMap<string, readonly CatalogEntry[]>>(new Map());

  const handleSharedEntries = useCallback((contactWebId: string, sharedEntries: readonly CatalogEntry[]) => {
    setShared((current) => (current.get(contactWebId) === sharedEntries ? current : new Map(current).set(contactWebId, sharedEntries)));
  }, []);

  const { items, unchecked } = useMemo(
    () => resolveStarredItems({ stars, storageRootUri, ownRows, probes, shared }),
    [stars, storageRootUri, ownRows, probes, shared],
  );

  // Own stars outside the catalog: checked once the catalog has been read,
  // and again whenever the stars are read again (focus, a change).
  const catalogSettled = !catalogUri || !catalogLoading;
  const toCheck = useMemo(() => {
    if (!storageRootUri || !catalogSettled) return [];
    const inCatalog = new Set(items.filter((item) => item.row && !item.sharedBy).map((item) => item.uri));
    return stars
      .map((star) => star.itemUri)
      .filter((uri) => isInsideStorage(uri, storageRootUri) && !inCatalog.has(uri));
  }, [stars, items, storageRootUri, catalogSettled]);
  const toCheckKey = toCheck.join('\n');

  useEffect(() => {
    if (!toCheckKey) return;
    let cancelled = false;
    const uris = toCheckKey.split('\n');
    void Promise.all(uris.map(async (uri) => [uri, await probe(uri, solidFetch)] as const)).then((results) => {
      if (cancelled) return;
      setProbes((current) => {
        const next = new Map(current);
        // A check that said nothing keeps what an earlier one found, or
        // leaves the item out for now; it never touches the star.
        for (const [uri, result] of results) next.set(uri, result ?? current.get(uri) ?? { found: false });
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [toCheckKey, solidFetch, version]);

  const hasSharedStars = !!storageRootUri && stars.some((star) => !isInsideStorage(star.itemUri, storageRootUri));
  const otherContacts = webId ? contacts.filter((contact) => contact !== webId) : [];

  // Loading until the stars and the catalog have been read once, and the
  // own items outside the catalog have been checked once.
  const loading = !loaded || (!!catalogUri && catalogLoading && ownRows.length === 0) || unchecked.length > 0;

  return (
    <>
      {hasSharedStars && webId &&
        otherContacts.map((contact) => (
          <SharedStarSource key={contact} contactWebId={contact} viewerWebId={webId} onEntries={handleSharedEntries} />
        ))}
      {children({ items, loading })}
    </>
  );
};
