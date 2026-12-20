/**
 * @packageDocumentation
 * Resolves a user's catalog and the current folder's breadcrumb trail
 * together, since every consumer needs both and builds them the same way.
 */

import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { resolveCatalogUri } from "@/infrastructure/solid/catalog";
import { resolveCatalogRowTarget } from "@/infrastructure/solid/catalogRowTarget";
import { useCatalog } from "@/features/file-explorer/hooks/useCatalog";
import { useCatalogRootEntry } from "@/features/file-explorer/hooks/useCatalogRootEntry";
import { useFolderBreadcrumbs } from "@/features/file-explorer/hooks/useFolderBreadcrumbs";
import { useNotifications } from "@/shared/contexts/NotificationContext";
import type { ProfileFacts } from "@/infrastructure/solid/profileFacts";
import type { CatalogReadFailure } from "@/infrastructure/solid/catalog";
import type { Breadcrumb } from "@/features/file-explorer/hooks/useNavigation";
import type { CatalogEntry } from "@/types";

interface UseCatalogBreadcrumbsParams {
  /** Facts from the user's own profile document (`useProfileFacts`), used to resolve the catalog address. */
  profile: ProfileFacts | undefined | null;
  /** The pod's storage root, where every breadcrumb trail ends. */
  storageRootUri: string | undefined;
  /** Container the breadcrumb trail is built for. */
  currentUri: string | undefined;
  /** Label for the root breadcrumb when the root's own catalog entry has no title. */
  rootLabel: string;
}

interface UseCatalogBreadcrumbsReturn {
  catalogUri: string | undefined;
  /** True once the profile links directly to a catalog, so a caller knows whether to link one after its own writes. */
  profileHasCatalog: boolean;
  catalogEntries: CatalogEntry[];
  /**
   * The containers that hold a file of the app: the own container of each
   * file row that the rule for catalog rows accepts (see
   * `catalogRowTarget`). A listing shows these as files, everything else
   * as folders.
   */
  catalogContainerUris: Set<string>;
  /**
   * The file rows behind {@link UseCatalogBreadcrumbsReturn.catalogContainerUris},
   * keyed by their container. A file's card hands its row to the delete
   * and the share, which check what the container holds before acting.
   */
  catalogFileRows: Map<string, CatalogEntry>;
  /** Every folder's catalog title, keyed by container URI. */
  folderTitles: Map<string, string>;
  /** Fully-labeled breadcrumb trail for `currentUri`, root-first. */
  breadcrumbs: Breadcrumb[];
  /** Why the catalog cannot be used as it is (see `useCatalog`), for the view to say so; null when it can. */
  catalogProblem: CatalogReadFailure | null;
}

/**
 * True when `link` names `address` once both are written in normal form
 * (host in lower case, no default port), as {@link resolveCatalogUri}
 * returns the catalog address. A link that is not a URL matches only as
 * written.
 *
 * @internal
 */
function isSameAddress(link: string, address: string | undefined): boolean {
  if (!address) return false;
  try {
    return new URL(link).href === new URL(address).href;
  } catch {
    return link === address;
  }
}

/**
 * Resolves the catalog for `profile`/`storageRootUri`, registers the
 * storage root's own catalog entry, and builds `currentUri`'s breadcrumb
 * trail from the result.
 *
 * @remarks
 * Bundles {@link resolveCatalogUri}, {@link useCatalogRootEntry},
 * {@link useCatalog}, and {@link useFolderBreadcrumbs} because every
 * catalog-backed view needs all four together, in this order, with no
 * view-specific variation between them. It also owns the toast shown when
 * a folder has a catalog entry but a broken hasParent chain, so that
 * doesn't have to be duplicated at each call site either.
 *
 * The storage root's row is registered only once the catalog has been
 * read and has no problem: a catalog that could not be loaded, that is
 * damaged, or that is not a catalog is not written to at startup. (The
 * write itself refuses such a document as well; waiting keeps it from
 * being attempted and reported as a failure.) The startup write also runs
 * when the catalog lists the root but lacks the Solid.Drive marker, which
 * a catalog of an earlier version does: the write adds the marker. It
 * does not when such a catalog holds comments: a write lets the server
 * re-serialize the document and drop them, so the marker waits for the
 * next write the owner starts (an upload, a new folder, a delete).
 *
 * @public
 */
export function useCatalogBreadcrumbs({
  profile,
  storageRootUri,
  currentUri,
  rootLabel,
}: UseCatalogBreadcrumbsParams): UseCatalogBreadcrumbsReturn {
  const [translate] = useTranslation();
  const { showError } = useNotifications();

  const catalogUri = resolveCatalogUri(profile, storageRootUri);
  // A link on the WebID counts wherever it points: writing one more would
  // give the WebID two. The old link on the profile document counts only
  // when it names the catalog in use; one outside the storage, which is
  // not used, must not keep the WebID link from being written. The link is
  // compared in normal form, as resolveCatalogUri returns the address.
  const profileHasCatalog = !!profile?.catalog && (profile.catalogOnWebId || isSameAddress(profile.catalog, catalogUri));

  const { entries, folderTitles, folderIndex, loading, problem, marked, hasComments } = useCatalog(catalogUri);

  // A row that another app wrote for `private/diary.txt` would otherwise
  // make `private/` look like the container of one file.
  const webId = profile?.webId;
  const catalogFileRows = useMemo(() => {
    const rows = new Map<string, CatalogEntry>();
    for (const entry of entries) {
      const result = resolveCatalogRowTarget(entry.uri, { storageRootUri, webId, catalogUri });
      if (result.ok && result.target.kind === "file") rows.set(result.target.containerUri, entry);
    }
    return rows;
  }, [entries, storageRootUri, webId, catalogUri]);
  const catalogContainerUris = useMemo(() => new Set(catalogFileRows.keys()), [catalogFileRows]);

  // A catalog that an earlier version wrote lists the root but lacks the
  // marker; the startup write then still runs, and adds the marker, unless
  // the catalog holds comments that the write would cost.
  const rootAlreadyPresent = !loading && !!storageRootUri && folderIndex.has(storageRootUri) && (marked || hasComments);
  // The catalog whose first read has settled. A reload of the same catalog
  // after a write keeps it, so the root registration is neither attempted
  // again nor reported as pending on every reload.
  // https://react.dev/reference/react/useState#storing-information-from-previous-renders
  const [settledCatalogUri, setSettledCatalogUri] = useState<string | undefined>(undefined);
  if (!loading && settledCatalogUri !== catalogUri) setSettledCatalogUri(catalogUri);
  const catalogReadCleanly = settledCatalogUri === catalogUri && !problem;
  const rootEntryStatus = useCatalogRootEntry(catalogReadCleanly ? catalogUri : undefined, storageRootUri, rootAlreadyPresent);

  const { breadcrumbs, error: breadcrumbError } = useFolderBreadcrumbs({
    currentUri,
    storageRootUri,
    rootLabel,
    folderIndex,
    rootEntryFailed: rootEntryStatus === "failed",
  });

  // A folder that has a catalog entry but a broken sd:hasParent chain is a
  // data defect, not something to fail silently on: surface it so the user
  // knows the breadcrumb trail shown is incomplete.
  useEffect(() => {
    if (!breadcrumbError) return;
    showError(translate("fileExplorer.brokenFolderPath", { folder: breadcrumbError.atUri }));
  }, [breadcrumbError, showError, translate]);

  return {
    catalogUri,
    profileHasCatalog,
    catalogEntries: entries,
    catalogContainerUris,
    catalogFileRows,
    folderTitles,
    breadcrumbs,
    catalogProblem: problem ?? null,
  };
}
