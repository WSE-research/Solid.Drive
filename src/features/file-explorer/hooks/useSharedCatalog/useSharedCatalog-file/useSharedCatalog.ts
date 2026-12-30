/**
 * @packageDocumentation
 * Fetches shared catalog entries from a contact's Pod.
 */

import { useState, useEffect, useMemo } from "react";
import { useSolidAuth } from "@ldo/solid-react";
import { useProfileFacts } from "@/shared/hooks/useProfileFacts";
import { useProfileDocument } from "@/shared/hooks/useProfileDocument";
import { profileStorageRoot } from "@/infrastructure/solid/profileFacts";
import { isFolderEntry, readCatalog } from "@/infrastructure/solid/catalog";
import { isVisibleResourceUri } from "@/features/file-explorer/services/fileFilter";
import { getAppContainerUri, getCandidateSharedCatalogUris, hasAccess } from "@/infrastructure/solid/sharedCatalog";
import { useSharedCatalogVersion } from "@/shared/hooks/useSharedCatalogVersion";
import { DEFAULT_FILE_TYPE_URI, DEFAULT_CATALOG_FILENAME } from "@/config";
import type { CatalogEntry } from "@/types";

interface UseSharedCatalogReturn {
  sharedEntries: CatalogEntry[];
  grantedEntries: CatalogEntry[];
  typeGroups: Map<string, CatalogEntry[]>;
  resolvedCatalogUri: string | null;
  catalogAccessible: boolean;
  isProfileLoading: boolean;
  /** True once the contact's catalogs have been read for the current address and version. */
  loaded: boolean;
  /** True when no catalog of the contact could be read because their Pod could not be reached. */
  unreachable: boolean;
}

interface ResolvedSharedCatalog {
  sharedEntries: CatalogEntry[];
  grantedEntries: CatalogEntry[];
  typeGroups: Map<string, CatalogEntry[]>;
  resolvedCatalogUri: string | null;
  catalogAccessible: boolean;
  unreachable: boolean;
}

const EMPTY_RESOLVED: ResolvedSharedCatalog = {
  sharedEntries: [],
  grantedEntries: [],
  typeGroups: new Map(),
  resolvedCatalogUri: null,
  catalogAccessible: false,
  unreachable: false,
};

// Module-level cache. `SharedFilesTable` calls `useSharedCatalog` once
// per contact, and `ContactSharedFiles` may render the same contact
// alongside it in the People view, so two consumers can hit the same
// (host, target) pair simultaneously. Without the cache, each consumer
// re-runs the full fetch chain (per-viewer probe → main catalog fetch →
// N hasAccess checks) from scratch.
const sharedCatalogCache = new Map<string, ResolvedSharedCatalog>();
const sharedCatalogInflight = new Map<string, Promise<ResolvedSharedCatalog>>();

type SolidFetch = typeof fetch;

function cacheKey(
  catalogUris: string[],
  mainCatalogUri: string | null,
  version: number,
): string {
  return `${catalogUris.join("|")}::${mainCatalogUri ?? ""}#v${version}`;
}

// Whether a read found the contact's Pod out of reach (see `readCatalog`).
interface Reach {
  unreachable: boolean;
}

// True when both name the same resource once written in normal form (host
// in lower case, no default port), the way the contact's app writes the
// root's row (`ensureCatalogRootEntry`). A URI that is not a URL matches
// only as written.
function isSameAddress(uri: string, address: string): boolean {
  try {
    return new URL(uri).href === new URL(address).href;
  } catch {
    return uri === address;
  }
}

// True for the row of the contact's storage root or of the app's own folder
// in it. Neither is something the contact shares: the root stands for the
// whole Pod, and the app's folder is readable to every contact only so that
// the shared catalogs in it can be found (`ensureDiscoveryAccess`); the
// share dialog refuses to share either.
function isPodFrame(uri: string, storageRoot: string): boolean {
  return isSameAddress(uri, storageRoot) || (!!storageRoot && isSameAddress(uri, getAppContainerUri(storageRoot)));
}

// Read like the file list reads a catalog (`readCatalog`). Null when there
// is no catalog to read: none at the address, or not readable for this user.
// A read that could not reach the Pod is noted in `reach`.
//
// The rows of the contact's storage root and of the app's folder are left
// out (`isPodFrame`). The contact's app writes the root's row so that every
// folder path ends there; it stands for the whole Pod, and a Pod that lets
// the user read its root would otherwise list the whole Pod as a shared
// item. The app's folder is readable to every contact, so a row of it would
// be listed as a shared folder, holding every file directly in it.
async function readVisibleCatalog(catalogUri: string, storageRoot: string, solidFetch: SolidFetch, reach: Reach): Promise<CatalogEntry[] | null> {
  const read = await readCatalog(catalogUri, solidFetch);
  if (read.unreachable) reach.unreachable = true;
  if (!read.exists || read.failure === "unreadable") return null;
  return read.entries.filter((entry) => isVisibleResourceUri(entry.uri) && !isPodFrame(entry.uri, storageRoot));
}

// Groups the entries a viewer can ask access to. Folders are left out: an
// owner can approve a request for one file or for a file type, never for
// a folder, so offering one would only produce a request that is refused.
function bucketByClass(entries: CatalogEntry[]): Map<string, CatalogEntry[]> {
  const groups = new Map<string, CatalogEntry[]>();
  for (const entry of entries) {
    if (isFolderEntry(entry)) continue;
    const key = entry.conformsTo || DEFAULT_FILE_TYPE_URI;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  return groups;
}

// `catalogUris` holds the per-viewer catalog under its current name first,
// then under the names earlier versions used (see
// `getCandidateSharedCatalogUris`). The current one is used as soon as it
// exists, even empty: the owner's app carried the old rows over when it
// wrote it, and a share revoked since must not come back from an old one.
// An old one is read only before that, and only for the files the viewer
// can open, since an old name may also stand for another agent described
// in the same profile document (#273).
async function loadSharedCatalog(
  catalogUris: string[],
  mainCatalogUri: string | null,
  storageRoot: string,
  solidFetch: SolidFetch,
): Promise<ResolvedSharedCatalog> {
  let foundShared: CatalogEntry[] = [];
  let foundCatalogUri: string | null = null;
  let foundUnderOldName = false;
  let perContactAccessible = false;
  const reach: Reach = { unreachable: false };

  for (const [index, catalogUri] of catalogUris.entries()) {
    try {
      const parsed = await readVisibleCatalog(catalogUri, storageRoot, solidFetch, reach);
      if (!parsed) continue;
      perContactAccessible = true;
      if (parsed.length > 0 || index === 0) {
        if (parsed.length > 0) {
          foundShared = parsed;
          foundCatalogUri = catalogUri;
        }
        foundUnderOldName = index > 0;
        break;
      }
    } catch {
      // try next
    }
  }

  if (perContactAccessible) {
    const perViewerChecks = await Promise.all(
      foundShared.map(async (entry) => ({
        entry,
        accessible: await hasAccess(entry.uri, solidFetch),
      })),
    );
    const listedChecks = foundUnderOldName ? perViewerChecks.filter(({ accessible }) => accessible) : perViewerChecks;
    const listed = listedChecks.map(({ entry }) => entry);

    const accessibleShared: CatalogEntry[] = [];
    const browsable: CatalogEntry[] = [];
    for (const { entry, accessible } of listedChecks) {
      if (accessible) accessibleShared.push(entry);
      else browsable.push(entry);
    }

    const extraAccessible: CatalogEntry[] = [];
    if (mainCatalogUri) {
      try {
        const allMainEntries = await readVisibleCatalog(mainCatalogUri, storageRoot, solidFetch, reach);
        if (allMainEntries) {
          const sharedUris = new Set(listed.map((entry) => entry.uri));
          const notYetShared = allMainEntries.filter((entry) => !sharedUris.has(entry.uri));

          const accessChecks = await Promise.all(
            notYetShared.map(async (entry) => ({
              entry,
              accessible: await hasAccess(entry.uri, solidFetch),
            })),
          );

          for (const { entry, accessible } of accessChecks) {
            if (accessible) extraAccessible.push(entry);
            else browsable.push(entry);
          }
        }
      } catch {
        // silently ignore
      }
    }

    return {
      sharedEntries: [...accessibleShared, ...extraAccessible],
      grantedEntries: listed,
      typeGroups: bucketByClass(browsable),
      resolvedCatalogUri: foundCatalogUri,
      catalogAccessible: true,
      unreachable: false,
    };
  }

  if (mainCatalogUri) {
    try {
      const parsed = await readVisibleCatalog(mainCatalogUri, storageRoot, solidFetch, reach);
      if (parsed) {
        if (parsed.length > 0) {
          const accessChecks = await Promise.all(
            parsed.map(async (entry) => ({
              entry,
              accessible: await hasAccess(entry.uri, solidFetch),
            })),
          );

          const accessible = accessChecks.filter((c) => c.accessible).map((c) => c.entry);
          const browsable = accessChecks.filter((c) => !c.accessible).map((c) => c.entry);

          return {
            sharedEntries: accessible,
            grantedEntries: [],
            typeGroups: bucketByClass(browsable),
            resolvedCatalogUri: mainCatalogUri,
            catalogAccessible: true,
            unreachable: false,
          };
        }
      }
    } catch {
      // not accessible
    }
  }

  // Nothing could be read. Say so when that was because the Pod could not
  // be reached, not because the contact shares nothing with this user.
  return reach.unreachable ? { ...EMPTY_RESOLVED, unreachable: true } : EMPTY_RESOLVED;
}

/**
 * Resolves which files a contact has shared with the current user.
 *
 * @remarks
 * Tries the per-viewer shared catalog first, under its current name and
 * then under the names of earlier versions, then falls back to the
 * contact's main catalog and probes file accessibility. The rows of the
 * contact's storage root and of the app's folder are never listed: neither
 * is something the contact shares.
 *
 * Where the contact's storage and catalog are is read from the contact's
 * own profile document only, so a third party's document cannot point
 * this lookup at a catalog of its choosing.
 *
 * @param contactWebId - WebID of the contact whose files to view
 * @param viewerWebId - WebID of the current user
 *
 * @public
 */
export function useSharedCatalog(contactWebId: string, viewerWebId: string): UseSharedCatalogReturn {
  const { fetch: solidFetch } = useSolidAuth();
  const profileDocUri = contactWebId.split("#")[0];
  const profileResource = useProfileDocument(contactWebId);
  const profile = useProfileFacts(contactWebId);

  const isProfileLoading = !!(profileResource && "isLoading" in profileResource && (profileResource as { isLoading: () => boolean }).isLoading());

  const storageRoot =
    profileStorageRoot(profile) ??
    profileDocUri.replace(/\/profile\/card$/, "/");

  const catalogUris = useMemo(
    () => storageRoot ? getCandidateSharedCatalogUris(getAppContainerUri(storageRoot), viewerWebId) : [],
    [storageRoot, viewerWebId]
  );
  const mainCatalogUri = profile?.catalog ?? (storageRoot ? `${storageRoot}${DEFAULT_CATALOG_FILENAME}` : null);

  // Global invalidation signal. Bumped by `notifySharedCatalogsChanged`
  // (focus refresh, manual invalidation). Folded into the cache key so a
  // bump becomes a cache miss across every consumer in one shot.
  const sharedCatalogVersion = useSharedCatalogVersion();

  const key =
    catalogUris.length === 0 && !mainCatalogUri
      ? null
      : cacheKey(catalogUris, mainCatalogUri, sharedCatalogVersion);

  const [resolved, setResolved] = useState<ResolvedSharedCatalog>(EMPTY_RESOLVED);
  const [syncedKey, setSyncedKey] = useState<string | null>(null);

  if (key !== syncedKey) {
    const cached = key ? sharedCatalogCache.get(key) : undefined;
    if (cached) {
      setSyncedKey(key);
      setResolved(cached);
    }
  }

  useEffect(() => {
    if (key === null || sharedCatalogCache.has(key)) return;

    let cancelled = false;

    let promise = sharedCatalogInflight.get(key);
    if (!promise) {
      promise = (async () => {
        try {
          const result = await loadSharedCatalog(catalogUris, mainCatalogUri, storageRoot, solidFetch);
          sharedCatalogCache.set(key, result);
          return result;
        } finally {
          sharedCatalogInflight.delete(key);
        }
      })();
      sharedCatalogInflight.set(key, promise);
    }

    void promise.then((result) => {
      if (!cancelled) {
        setSyncedKey(key);
        setResolved(result);
      }
    });

    return () => { cancelled = true; };
  }, [key, catalogUris, mainCatalogUri, storageRoot, solidFetch]);

  return {
    sharedEntries: resolved.sharedEntries,
    grantedEntries: resolved.grantedEntries,
    typeGroups: resolved.typeGroups,
    resolvedCatalogUri: resolved.resolvedCatalogUri,
    catalogAccessible: resolved.catalogAccessible,
    isProfileLoading,
    loaded: key === null || syncedKey === key,
    unreachable: resolved.unreachable,
  };
}

/**
 * Test-only helper that wipes the module cache.
 *
 * @internal
 */
export function __resetSharedCatalogCacheForTests(): void {
  sharedCatalogCache.clear();
  sharedCatalogInflight.clear();
}
