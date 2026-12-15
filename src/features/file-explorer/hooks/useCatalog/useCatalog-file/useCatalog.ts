/**
 * Fetches and parses the user's DCAT catalog into typed entries.
 *
 * @packageDocumentation
 */

import { useEffect, useMemo, useState } from "react";
import { useSolidAuth } from "@ldo/solid-react";
import { isFolderEntry, readCatalog } from "@/infrastructure/solid/catalog";
import type { CatalogReadFailure } from "@/infrastructure/solid/catalog";
import { toContainerUri } from "@/infrastructure/solid/sharedCatalog";
import { useCatalogVersion } from "@/shared/hooks/useCatalogVersion";
import type { CatalogEntry, FolderIndex, FolderNode } from "@/types";

interface UseCatalogReturn {
  entries: CatalogEntry[];
  // The same folders as folderIndex, but as full CatalogEntry rows rather
  // than the trimmed FolderNode shape, for a caller like useTrashEntries
  // that needs every field (not just uri/title/parentUri) and has no use
  // for the files/folders split, since the trash catalog is flat.
  folderEntries: CatalogEntry[];
  containerUris: Set<string>;
  // Container URI -> folder title.
  folderTitles: Map<string, string>;
  // Every folder in the catalog, keyed by container URI.
  folderIndex: FolderIndex;
  loading: boolean;
  error: Error | null;
  /**
   * Why the catalog cannot be used as it is: it could not be loaded, part
   * of it is not valid RDF, or the document at its address is not a
   * catalog. Null when it was read completely or does not exist yet.
   */
  problem: CatalogReadFailure | null;
  /**
   * Whether the catalog carries the Solid.Drive marker. False while it
   * loads, when it does not exist yet, when an earlier version wrote it
   * (the next write adds the marker), and when it cannot be used.
   */
  marked: boolean;
  /**
   * Whether a catalog without the marker holds comments, which a write
   * lets the server drop; then only a write the owner starts adds the
   * marker. False otherwise.
   */
  hasComments: boolean;
}

interface CatalogCacheEntry {
  signal: unknown;
  entries: CatalogEntry[];
  folderEntries: CatalogEntry[];
  containerUris: Set<string>;
  folderIndex: FolderIndex;
  // Set when the catalog could not be loaded, or could be read only in
  // part or not at all. `entries` still holds whatever was recovered.
  parseError: Error | null;
  problem: CatalogReadFailure | null;
  marked: boolean;
  hasComments: boolean;
}

const EMPTY_RESULT: Omit<CatalogCacheEntry, "signal"> = {
  entries: [],
  folderEntries: [],
  containerUris: new Set(),
  folderIndex: new Map(),
  parseError: null,
  problem: null,
  marked: false,
  hasComments: false,
};

// Splits parsed entries into files and folders.
function partitionEntries(parsed: CatalogEntry[]): { fileEntries: CatalogEntry[]; folderEntries: CatalogEntry[] } {
  const fileEntries: CatalogEntry[] = [];
  const folderEntries: CatalogEntry[] = [];
  for (const entry of parsed) {
    (isFolderEntry(entry) ? folderEntries : fileEntries).push(entry);
  }
  return { fileEntries, folderEntries };
}

// Indexes folders by container URI, so walking a hasParent chain needs no extra fetches.
function buildFolderIndex(folderEntries: CatalogEntry[]): FolderIndex {
  const index = new Map<string, FolderNode>();
  for (const entry of folderEntries) {
    const uri = toContainerUri(entry.uri);
    index.set(uri, { uri, title: entry.title, parentUri: entry.parentUri ?? "", conformsTo: entry.conformsTo });
  }
  return index;
}

// Derives the title map from the folder index, so there's one source of truth.
function folderTitlesFrom(folderIndex: FolderIndex): Map<string, string> {
  return new Map([...folderIndex].map(([uri, node]) => [uri, node.title]));
}

// Shared across hook instances, so two views reading the same catalog fetch
// and parse it once instead of twice. Keyed on (uri, catalogVersion), so a
// confirmed write still invalidates it.
const catalogCache = new Map<string, CatalogCacheEntry>();
const catalogInflight = new Map<string, Promise<CatalogCacheEntry>>();

/**
 * Loads the catalog at `catalogUri`, parses its entries, and builds the
 * container URI set used to decide how folders are shown.
 *
 * @remarks
 * Runs again when `catalogUri` changes. Reads with `readCatalog`: Turtle
 * preferred, JSON-LD accepted. A missing catalog (404 or 410) is empty. A
 * catalog that could not be loaded is empty too, but with `problem`
 * `unreadable`; one that is damaged returns the entries read before the
 * damaged part, with `problem` `damaged`; a document that is not a
 * Solid.Drive catalog is empty, with `problem` `not-a-catalog`. `error`
 * carries the details in each of these cases. `marked` says whether the
 * catalog carries the Solid.Drive marker, and `hasComments` whether one
 * without it holds comments.
 *
 * @param catalogUri - URI of the DCAT catalog Turtle document
 *
 * @public
 */
export function useCatalog(catalogUri: string | undefined): UseCatalogReturn {
  const { fetch: solidFetch } = useSolidAuth();
  const [entries, setEntries] = useState<CatalogEntry[]>([]);
  const [folderEntries, setFolderEntries] = useState<CatalogEntry[]>([]);
  const [folderIndex, setFolderIndex] = useState<FolderIndex>(new Map());
  const [error, setError] = useState<Error | null>(null);
  const [problem, setProblem] = useState<CatalogReadFailure | null>(null);
  const [marked, setMarked] = useState(false);
  const [hasComments, setHasComments] = useState(false);
  const [settledAttemptKey, setSettledAttemptKey] = useState<string | undefined>(undefined);
  // Which catalogUri the current entries/folderIndex belong to, so a
  // same-catalog refetch can keep serving them instead of going empty.
  const [entriesCatalogUri, setEntriesCatalogUri] = useState<string | undefined>(undefined);

  // Only catalogVersion triggers a refetch: writers call notifyCatalogChanged
  // after a confirmed write, a plain re-render never does. We used to also
  // key off the catalog resource's own live subscription, but @ldo/react
  // rewraps that resource on every pod notification, so it looked "changed"
  // almost constantly and caused near-continuous refetching.
  const catalogVersion = useCatalogVersion(catalogUri);

  const signalKey = catalogUri ? `${catalogVersion}` : undefined;
  // Includes the catalog URI so two catalogs with the same version aren't mixed up.
  const attemptKey = catalogUri ? `${catalogUri}#${signalKey}` : undefined;
  const cached = catalogUri ? catalogCache.get(catalogUri) : undefined;
  const hasFreshCache = !!cached && cached.signal === signalKey;
  const isSettled = hasFreshCache || (!!attemptKey && settledAttemptKey === attemptKey);
  const loading = !!catalogUri && !isSettled;

  useEffect(() => {
    if (!catalogUri || hasFreshCache || !attemptKey) return;

    let cancelled = false;

    let promise = catalogInflight.get(attemptKey);
    if (!promise) {
      promise = (async () => {
        try {
          const read = await readCatalog(catalogUri, solidFetch);
          const { fileEntries, folderEntries } = partitionEntries(read.entries);
          const entry: CatalogCacheEntry = {
            signal: signalKey,
            entries: fileEntries,
            folderEntries,
            containerUris: new Set(fileEntries.map((e) => toContainerUri(e.uri))),
            folderIndex: buildFolderIndex(folderEntries),
            parseError: read.error,
            problem: read.failure,
            marked: read.marked,
            hasComments: read.hasComments,
          };
          catalogCache.set(catalogUri, entry);
          return entry;
        } finally {
          catalogInflight.delete(attemptKey);
        }
      })();
      catalogInflight.set(attemptKey, promise);
    }

    void promise.then(
      (result) => {
        if (cancelled) return;
        setSettledAttemptKey(attemptKey);
        setEntries(result.entries);
        setFolderEntries(result.folderEntries);
        setFolderIndex(result.folderIndex);
        setEntriesCatalogUri(catalogUri);
        setError(result.parseError);
        setProblem(result.problem);
        setMarked(result.marked);
        setHasComments(result.hasComments);
      },
      (err: unknown) => {
        if (cancelled) return;
        setSettledAttemptKey(attemptKey);
        setEntries(EMPTY_RESULT.entries);
        setFolderEntries(EMPTY_RESULT.folderEntries);
        setFolderIndex(EMPTY_RESULT.folderIndex);
        setEntriesCatalogUri(catalogUri);
        setError(err instanceof Error ? err : new Error(String(err)));
        setProblem("unreadable");
        setMarked(false);
        setHasComments(false);
      },
    );

    return () => { cancelled = true; };
  }, [catalogUri, solidFetch, catalogVersion, hasFreshCache, attemptKey, signalKey]);

  // Computed once here so the branches below don't repeat the same check.
  const effectiveFolderIndex = hasFreshCache && cached ? cached.folderIndex : folderIndex;
  const folderTitles = useMemo(() => folderTitlesFrom(effectiveFolderIndex), [effectiveFolderIndex]);
  const containerUris = useMemo(
    () => (hasFreshCache && cached ? cached.containerUris : new Set(entries.map((entry) => toContainerUri(entry.uri)))),
    [hasFreshCache, cached, entries]
  );

  if (!catalogUri) {
    return { ...EMPTY_RESULT, folderTitles: new Map(), loading: false, error: null };
  }

  if (hasFreshCache && cached) {
    return {
      entries: cached.entries,
      folderEntries: cached.folderEntries,
      containerUris,
      folderTitles,
      folderIndex: effectiveFolderIndex,
      loading,
      error: cached.parseError,
      problem: cached.problem,
      marked: cached.marked,
      hasComments: cached.hasComments,
    };
  }

  // Still fetching. If catalogUri itself changed we have no data for it yet,
  // so serve empty. Otherwise it's a refetch of the same catalog, so keep
  // serving its last-known entries instead of flashing empty.
  if (!isSettled) {
    if (entriesCatalogUri === catalogUri) {
      return { entries, folderEntries, containerUris, folderTitles, folderIndex, loading, error, problem, marked, hasComments };
    }
    return { ...EMPTY_RESULT, folderTitles: new Map(), loading, error: null };
  }

  return { entries, folderEntries, containerUris, folderTitles, folderIndex, loading, error, problem, marked, hasComments };
}

/**
 * Test-only helper that wipes the module cache.
 *
 * @internal
 */
export function __resetCatalogCacheForTests(): void {
  catalogCache.clear();
  catalogInflight.clear();
}
