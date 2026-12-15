/**
 * @packageDocumentation
 * Manages WAC permissions for sharing files with contacts.
 */

import { useState, useCallback, useMemo } from "react";
import { useSolidAuth } from "@ldo/solid-react";
import { CONTAINER_READ, discoverAclUri, ensureDiscoveryAccess, readReadGrantAgents, writeReadGrants } from "@/infrastructure/wac/aclManager";
import { removeFromCatalog } from "@/infrastructure/solid/catalog";
import { isTargetContainer, resolveCatalogRowTarget } from "@/infrastructure/solid/catalogRowTarget";
import type { RowTargetProblem } from "@/infrastructure/solid/catalogRowTarget";
import { getSharedCatalogUri } from "@/infrastructure/solid/sharedCatalog";
import { syncSharedCatalog } from "@/features/sharing/services/sharedCatalogWriter";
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
 * name (see `readReadGrantAgents`), retrying only on transient network
 * rejections.
 */
async function readGranteesWithRetry(
  containerUri: string,
  fetch: FetchFn,
): Promise<{ aclUri: string; grantees: string[] }> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= ACL_READ_ATTEMPTS; attempt += 1) {
    try {
      const aclUri = await discoverAclUri(containerUri, fetch);
      const grantees = await readReadGrantAgents(aclUri, containerUri, CONTAINER_READ, fetch);
      return { aclUri, grantees };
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
   * app's layout (see `catalogRowTarget`), or null when it is one. While
   * it is set, no access rule is read or written.
   */
  refusal: RowTargetProblem | null;
  aclUri: string | null;
  grantees: string[];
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
 * @param sharedEntry - Metadata for the shared file; its `metadataUri` is the item's catalog row
 * @param storageRootUri - The owner's storage root
 *
 * @remarks
 * Only an item whose catalog row (`sharedEntry.metadataUri`) stands for
 * exactly `containerUri`, as a file or folder of the owner's storage in
 * the app's layout, is shared (see `catalogRowTarget`). For any other
 * item, `refusal` says why, and nothing is read or written: neither the
 * access rule nor a contact's shared catalog.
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
): UseAclManagerReturn {
  const { fetch: solidFetch } = useSolidAuth();
  const refusal = useMemo((): RowTargetProblem | null => {
    const result = resolveCatalogRowTarget(sharedEntry.metadataUri, { storageRootUri, webId: ownerWebId, catalogUri });
    if (!result.ok) return result.problem;
    return isTargetContainer(result, containerUri) ? null : "notInLayout";
  }, [sharedEntry.metadataUri, storageRootUri, ownerWebId, catalogUri, containerUri]);
  const [aclUri, setAclUri] = useState<string | null>(null);
  const [grantees, setGrantees] = useState<string[]>([]);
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

  const loadAcl = useCallback(async () => {
    if (refusal) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { aclUri: discoveredAclUri, grantees: currentGrantees } =
        await readGranteesWithRetry(containerUri, solidFetch);
      setAclUri(discoveredAclUri);
      setGrantees(currentGrantees);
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
  }, [appContainerUri, catalogUri, containerUri, ownerWebId, refusal, solidFetch, writeSharedEntry]);

  const grant = useCallback(async (contactWebId: string) => {
    if (!aclUri || refusal) return;
    setIsSaving(true);
    setError(null);
    try {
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
  }, [aclUri, appContainerUri, catalogUri, containerUri, grantees, ownerWebId, refusal, solidFetch, writeSharedEntry]);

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

  return { refusal, aclUri, grantees, loading, error, isSaving, loadAcl, grant, revoke };
}
