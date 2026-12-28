/**
 * @packageDocumentation
 * Manages WAC permissions for sharing files with contacts.
 */

import { useState, useCallback, useMemo } from "react";
import { useSolidAuth } from "@ldo/solid-react";
import { CONTAINER_READ, discoverAclUri, ensureDiscoveryAccess, hasOtherAccessRules, readReadGrantAgents, writeReadGrants } from "@/infrastructure/wac/aclManager";
import { removeFromCatalog } from "@/infrastructure/solid/catalog";
import { checkItemRow, containerHoldsOnlyTheFile, isTargetContainer, resolveCatalogRowTarget } from "@/infrastructure/solid/catalogRowTarget";
import type { RowTarget, RowTargetProblem } from "@/infrastructure/solid/catalogRowTarget";
import { getSharedCatalogUri } from "@/infrastructure/solid/sharedCatalog";
import { carryOverOldSharedCatalogs, syncSharedCatalog } from "@/features/sharing/services/sharedCatalogWriter";
import { notifyAclChanged } from "@/shared/hooks/useAclVersion";
import { notifySharedCatalogsChanged } from "@/shared/hooks/useSharedCatalogVersion";
import type { FetchFn, SharedEntry } from "@/types";

const toErrorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

/**
 * Number of times the initial ACL read is attempted. The first
 * authenticated request to a pod can reject with a network error while
 * the DPoP/token handshake warms up; retrying clears that transient.
 */
const ACL_READ_ATTEMPTS = 3;
const ACL_READ_RETRY_DELAY_MS = 300;

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A rejected `fetch` surfaces as a `TypeError` ("NetworkError when
 * attempting to fetch resource."). HTTP error responses throw a plain
 * `Error`, which is meaningful (403/404) and must not be retried.
 */
const isTransientFetchError = (err: unknown): boolean => err instanceof TypeError;

/**
 * Discovers the container's ACL and reads whom Solid.drive's read grants
 * name (see `readReadGrantAgents`) and whether it holds other rules (see
 * `hasOtherAccessRules`), retrying only on transient network
 * rejections.
 */
async function readGranteesWithRetry(
  containerUri: string,
  ownerWebId: string,
  fetch: FetchFn,
): Promise<{ aclUri: string; grantees: string[]; hasOtherRules: boolean }> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= ACL_READ_ATTEMPTS; attempt += 1) {
    try {
      const aclUri = await discoverAclUri(containerUri, fetch);
      const grantees = await readReadGrantAgents(aclUri, containerUri, CONTAINER_READ, fetch);
      const hasOtherRules = await hasOtherAccessRules(aclUri, containerUri, ownerWebId, CONTAINER_READ, fetch);
      return { aclUri, grantees, hasOtherRules };
    } catch (err) {
      lastError = err;
      if (!isTransientFetchError(err) || attempt === ACL_READ_ATTEMPTS) throw err;
      await wait(ACL_READ_RETRY_DELAY_MS * attempt);
    }
  }
  throw lastError;
}

interface UseAclManagerReturn {
  /**
   * Why the shared item is no file or folder of the owner's storage in the
   * app's layout (see `catalogRowTarget`); null when it is one. While it
   * is set, no access rule is read or written.
   */
  refusal: RowTargetProblem | null;
  /**
   * Why the item may not be shared with anyone more: `refusal`, or, for an
   * item listed with a file row whose container holds more than that file,
   * `notOneFile`, or, for an item listed without a catalog row, `notInLayout`.
   * Null when it may be shared. Only `grant` is refused for
   * `notOneFile`: the access list is still read, and access given before
   * can still be revoked.
   */
  shareRefusal: RowTargetProblem | null;
  aclUri: string | null;
  grantees: string[];
  /**
   * Whether the access rule holds rules besides Solid.drive's read grants
   * and the owner's own: someone may read through them without being in
   * `grantees`, and Solid.drive neither lists nor revokes that access.
   */
  hasOtherRules: boolean;
  loading: boolean;
  error: string | null;
  isSaving: boolean;
  loadAcl: () => Promise<void>;
  grant: (contactWebId: string) => Promise<void>;
  revoke: (contactWebId: string) => Promise<void>;
}

/**
 * Grants and revokes file access via WAC ACLs and shared catalogs.
 *
 * @param containerUri - URI of the file's container
 * @param catalogUri - URI of the owner's main catalog
 * @param appContainerUri - URI of the app's container
 * @param ownerWebId - WebID of the file owner
 * @param sharedEntry - Metadata for the shared file
 * @param storageRootUri - The owner's storage root
 * @param catalogRow - The catalog row the item is listed with, if any
 * @param isFolder - True when the item is presented as a folder, so that sharing the whole container is what the owner asks for
 *
 * @remarks
 * Only a file or folder of the owner's storage in the app's layout is
 * shared (see `catalogRowTarget`). With a catalog row, the row has to
 * stand for exactly `containerUri`; without one, `sharedEntry.metadataUri`
 * (`<container>index.ttl`) is checked, which keeps the profile, the
 * inbox, the settings, the app's own folder, and the storage root out.
 * For any other item, `refusal` says why, and nothing is read or written:
 * neither the access rule nor a contact's shared catalog.
 *
 * For an item listed with a file row, the container is listed when the
 * access list is read and again before each grant: a row
 * `private/index.ttl` names the folder `private/`, and only a container
 * that holds that one file is opened to anyone more. When it holds more,
 * `shareRefusal` is `notOneFile` and `grant` writes nothing, but the
 * access list is still read and `revoke` still works: a file shared
 * before another app added files to its container must not stay open
 * because of them.
 *
 * An item presented as a file with no catalog row is not shared either: the row is
 * what says that its container is one Solid.drive wrote, and a folder of
 * another app with an `index.ttl` and other documents looks the same.
 * `shareRefusal` is then `notInLayout`, with the same effect as
 * `notOneFile`.
 *
 * Only the read grants that Solid.drive writes are listed and rewritten
 * (see `mergeReadGrantsTurtle`); every other rule of the access rule
 * stays as it is. `hasOtherRules` tells whether there are such rules, so
 * that the panel can say that people may read through them.
 *
 * @public
 */
export function useAclManager(
  containerUri: string,
  catalogUri: string,
  appContainerUri: string,
  ownerWebId: string,
  sharedEntry: SharedEntry,
  storageRootUri: string | null | undefined,
  catalogRow?: { uri: string; accessURL?: string },
  isFolder = false,
): UseAclManagerReturn {
  const { fetch: solidFetch } = useSolidAuth();
  const rowUri = catalogRow?.uri;
  const rowCheck = useMemo((): { refusal: RowTargetProblem | null; fileTarget: RowTarget | null; isUnlistedFile: boolean } => {
    const context = { storageRootUri, webId: ownerWebId, catalogUri };
    if (rowUri !== undefined) {
      const check = checkItemRow(containerUri, { uri: rowUri }, context);
      return { refusal: check.refusal, fileTarget: check.target?.kind === "file" ? check.target : null, isUnlistedFile: false };
    }
    const result = resolveCatalogRowTarget(sharedEntry.metadataUri, context);
    if (!result.ok) return { refusal: result.problem, fileTarget: null, isUnlistedFile: false };
    // Without a row, nothing says which resource of the container is the
    // file, or that the container is a file's at all: a folder of another
    // app can hold an index.ttl and any documents. Such an item is not
    // shared as a file (see `shareRefusal`).
    return { refusal: isTargetContainer(result, containerUri) ? null : "notInLayout", fileTarget: null, isUnlistedFile: !isFolder && result.target.kind === "file" };
  }, [rowUri, isFolder, sharedEntry.metadataUri, storageRootUri, ownerWebId, catalogUri, containerUri]);
  const { fileTarget, isUnlistedFile } = rowCheck;
  const [contentRefusal, setContentRefusal] = useState<RowTargetProblem | null>(null);
  const refusal = rowCheck.refusal;
  const shareRefusal = refusal ?? contentRefusal;
  const [aclUri, setAclUri] = useState<string | null>(null);
  const [grantees, setGrantees] = useState<string[]>([]);
  const [hasOtherRules, setHasOtherRules] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const writeSharedEntry = useCallback(
    (contactWebId: string) =>
      syncSharedCatalog({
        appContainerUri,
        contactWebId,
        ownerWebId,
        entries: [sharedEntry],
        fetch: solidFetch,
      }),
    [appContainerUri, ownerWebId, sharedEntry, solidFetch],
  );

  /**
   * For an item listed with a file row: whether its container holds that
   * one file. Sets the refusal when it does not.
   */
  const holdsOneFile = useCallback(async (): Promise<boolean> => {
    if (isUnlistedFile) {
      setContentRefusal("notInLayout");
      return false;
    }
    if (!fileTarget) {
      setContentRefusal(null);
      return true;
    }
    const holds = await containerHoldsOnlyTheFile(fileTarget, solidFetch);
    setContentRefusal(holds ? null : "notOneFile");
    return holds;
  }, [fileTarget, isUnlistedFile, solidFetch]);

  const loadAcl = useCallback(async () => {
    if (refusal) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { aclUri: discoveredAclUri, grantees: currentGrantees, hasOtherRules: otherRules } =
        await readGranteesWithRetry(containerUri, ownerWebId, solidFetch);
      setAclUri(discoveredAclUri);
      setGrantees(currentGrantees);
      setHasOtherRules(otherRules);
      // Who can read is shown, and can be revoked, whatever the container
      // holds. Only a container that holds that one file is kept in the
      // grantees' shared catalogs and discovery access.
      if (!(await holdsOneFile())) return;
      for (const contactWebId of currentGrantees) {
        try {
          await writeSharedEntry(contactWebId);
          await ensureDiscoveryAccess(catalogUri, appContainerUri, ownerWebId, contactWebId, solidFetch);
        } catch {
          // Best-effort: keeping one grantee's convenience catalog in sync
          // must not hide the access list already read above, or block the
          // resync of the other grantees.
        }
      }
    } catch (err) {
      setError(toErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [appContainerUri, catalogUri, containerUri, holdsOneFile, ownerWebId, refusal, solidFetch, writeSharedEntry]);

  const grant = useCallback(async (contactWebId: string) => {
    if (!aclUri || shareRefusal) return;
    setIsSaving(true);
    setError(null);
    try {
      // What the container holds can have changed since it was listed.
      if (!(await holdsOneFile())) return;
      const newGrantees = [...grantees, contactWebId];
      await writeReadGrants(aclUri, containerUri, ownerWebId, newGrantees, CONTAINER_READ, solidFetch);
      setGrantees(newGrantees);
      notifyAclChanged(containerUri);
      try {
        await writeSharedEntry(contactWebId);
        await ensureDiscoveryAccess(catalogUri, appContainerUri, ownerWebId, contactWebId, solidFetch);
        notifySharedCatalogsChanged();
      } catch (catalogErr) {
        setError(toErrorMessage(catalogErr));
      }
    } catch (err) {
      setError(toErrorMessage(err));
    } finally {
      setIsSaving(false);
    }
  }, [aclUri, appContainerUri, catalogUri, containerUri, grantees, holdsOneFile, ownerWebId, shareRefusal, solidFetch, writeSharedEntry]);

  // Revoking only narrows access, so what the container holds does not
  // stop it.
  const revoke = useCallback(async (contactWebId: string) => {
    if (!aclUri || refusal) return;
    setIsSaving(true);
    setError(null);
    try {
      const newGrantees = grantees.filter((granteeWebId) => granteeWebId !== contactWebId);
      await writeReadGrants(aclUri, containerUri, ownerWebId, newGrantees, CONTAINER_READ, solidFetch);
      setGrantees(newGrantees);
      notifyAclChanged(containerUri);
      try {
        // Carried over after the access rule changed, so an old catalog
        // cannot bring the revoked file back into the new one (#273).
        await carryOverOldSharedCatalogs({ appContainerUri, contactWebId, ownerWebId, fetch: solidFetch });
        const sharedCatalogUri = getSharedCatalogUri(appContainerUri, contactWebId);
        await removeFromCatalog(sharedCatalogUri, sharedEntry.metadataUri, solidFetch);
        notifySharedCatalogsChanged();
      } catch (catalogErr) {
        setError(toErrorMessage(catalogErr));
      }
    } catch (err) {
      setError(toErrorMessage(err));
    } finally {
      setIsSaving(false);
    }
  }, [aclUri, appContainerUri, containerUri, grantees, ownerWebId, refusal, sharedEntry, solidFetch]);

  return { refusal, shareRefusal, aclUri, grantees, hasOtherRules, loading, error, isSaving, loadAcl, grant, revoke };
}
