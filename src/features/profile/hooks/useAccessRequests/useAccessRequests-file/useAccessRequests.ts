/**
 * @packageDocumentation
 * Handles incoming access requests from the user's inbox.
 */

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useSolidAuth } from "@ldo/solid-react";
import {
  discoverInboxUri,
  listAccessRequests,
  deleteAccessRequest,
  postRejectionNotification,
  postApprovalNotification,
} from "@/infrastructure/inbox/inboxAccess";
import type { AccessRequest } from "@/infrastructure/inbox/inboxAccess";
import {
  discoverAclUri,
  ensureDiscoveryAccess,
  grantContainerReadAccess,
  writeResourceAcl,
} from "@/infrastructure/wac/aclManager";
import {
  getAppContainerUri,
  getSharedCatalogUri,
} from "@/infrastructure/solid/sharedCatalog";
import { containerHoldsOnlyTheFile, resolveCatalogRowTarget, ROW_TARGET_REASONS } from "@/infrastructure/solid/catalogRowTarget";
import type { RowTargetContext } from "@/infrastructure/solid/catalogRowTarget";
import { buildEmptyCatalogTurtle, readCatalog } from "@/infrastructure/solid/catalog";
import {
  carryOverOldSharedCatalogs,
  catalogEntryToSharedEntry,
  syncSharedCatalog,
} from "@/features/sharing/services/sharedCatalogWriter";
import { isCatalogInStorage, reviewAccessRequest } from "@/features/profile/utils/reviewAccessRequest";
import type { AccessRequestReview, CatalogOwner } from "@/features/profile/utils/reviewAccessRequest";
import { CONTENT_TYPES } from "@/config";
import type { CatalogEntry, FetchFn, SharedEntry } from "@/types";

const dedupeKey = (request: AccessRequest): string =>
  `${request.requestType}|${request.requesterWebId}|${request.accessTo}|${request.forClass ?? ""}`;

const isOlder = (candidate: AccessRequest, existing: AccessRequest): boolean =>
  (candidate.timestamp ?? "") < (existing.timestamp ?? "");

function dedupeAccessRequests(requests: readonly AccessRequest[]): AccessRequest[] {
  const oldestByKey = new Map<string, AccessRequest>();
  for (const request of requests) {
    const key = dedupeKey(request);
    const existing = oldestByKey.get(key);
    if (!existing || isOlder(request, existing)) {
      oldestByKey.set(key, request);
    }
  }
  return Array.from(oldestByKey.values());
}

async function ensureEmptySharedCatalog(uri: string, fetch: FetchFn): Promise<void> {
  const check = await fetch(uri, { method: "HEAD" });
  if (check.ok) return;
  // If-None-Match: * so a catalog another client created (and maybe
  // already wrote rows to) since the HEAD is never replaced by an empty one.
  const response = await fetch(uri, {
    method: "PUT",
    headers: { "Content-Type": CONTENT_TYPES.TURTLE, "If-None-Match": "*" },
    body: buildEmptyCatalogTurtle(uri),
  });
  if (response.status === 412) return;
  if (!response.ok) {
    throw new Error(
      `Failed to create shared catalog at ${uri}: ${response.status} ${response.statusText}`,
    );
  }
}

async function grantCatalogAccess(
  request: AccessRequest,
  appContainerUri: string,
  ownerWebId: string,
  fetch: FetchFn,
): Promise<void> {
  await carryOverOldSharedCatalogs({ appContainerUri, contactWebId: request.requesterWebId, ownerWebId, fetch });
  const sharedCatalogUri = getSharedCatalogUri(appContainerUri, request.requesterWebId);
  await ensureEmptySharedCatalog(sharedCatalogUri, fetch);
  const sharedCatalogAclUri = await discoverAclUri(sharedCatalogUri, fetch);
  await writeResourceAcl(
    sharedCatalogAclUri,
    sharedCatalogUri,
    ownerWebId,
    [request.requesterWebId],
    fetch,
  );
}

// Read like the file list reads it; a catalog that is missing, or that
// cannot be read completely, approves nothing.
async function readCatalogEntries(catalogUri: string, fetch: FetchFn): Promise<CatalogEntry[]> {
  const read = await readCatalog(catalogUri, fetch);
  if (read.error) throw new Error(`Failed to read catalog at ${catalogUri}: ${read.error.message}`, { cause: read.error });
  if (!read.exists) throw new Error(`Failed to read catalog at ${catalogUri}: it does not exist`);
  return read.entries;
}

/**
 * Grants the requester read access to the given file rows, each through
 * the file's own container, and lists the granted rows in the requester's
 * shared catalog.
 *
 * @remarks
 * `entries` come from {@link reviewAccessRequest}, never from the request
 * itself: the request only selects among the owner's own file rows. A row
 * is data, though, and a row `private/index.ttl` names the whole folder
 * `private/`. So each row's container is listed first, and access is
 * granted only to a container that holds that one file (see
 * `containerHoldsOnlyTheFile`); any other row fails with the reason
 * `ROW_TARGET_REASONS.notOneFile`, and nothing is granted for it.
 */
async function grantFileRows(
  entries: readonly CatalogEntry[],
  requesterWebId: string,
  appContainerUri: string,
  ownerWebId: string,
  context: RowTargetContext,
  fetch: FetchFn,
): Promise<void> {
  const granted: SharedEntry[] = [];
  const failures: unknown[] = [];
  for (const entry of entries) {
    try {
      const result = resolveCatalogRowTarget(entry.uri, context);
      if (!result.ok) throw new Error(ROW_TARGET_REASONS[result.problem]);
      if (result.target.kind !== "file") throw new Error(ROW_TARGET_REASONS.notInLayout);
      if (!(await containerHoldsOnlyTheFile(result.target, fetch))) {
        throw new Error(ROW_TARGET_REASONS.notOneFile);
      }
      await grantContainerReadAccess(
        result.target.containerUri,
        ownerWebId,
        requesterWebId,
        fetch,
      );
      granted.push(catalogEntryToSharedEntry(entry, result.target));
    } catch (err) {
      failures.push(err);
    }
  }
  await syncSharedCatalog({
    appContainerUri,
    contactWebId: requesterWebId,
    ownerWebId,
    entries: granted,
    fetch,
  });
  if (entries.length > 0 && granted.length === 0) {
    const first = failures[0];
    throw first instanceof Error ? first : new Error(String(first));
  }
}

/** A catalog request names no file; every other request is checked against the catalog. */
const needsCatalog = (request: AccessRequest): boolean => request.requestType !== "catalog";

/**
 * {@link reviewAccessRequest}, with a review that fails counted as a
 * request that does not name one file. A request is somebody else's
 * document: whatever its values make the review do, the request is not
 * approved, and the list that runs the review during render stays up.
 */
function reviewOrRefuse(
  request: AccessRequest,
  entries: readonly CatalogEntry[],
  storageRoot: string,
  owner: CatalogOwner,
): AccessRequestReview {
  try {
    return reviewAccessRequest(request, entries, storageRoot, owner);
  } catch {
    return { approvable: false, reason: "target" };
  }
}

/**
 * Marks a request that must not be approved. Every request is marked
 * while the catalog's address lies outside the owner's storage. Otherwise
 * a request that needs the catalog stays unmarked until the catalog has
 * been read; `approve` checks it again in any case.
 */
function markIfInvalid(
  request: AccessRequest,
  catalogEntries: readonly CatalogEntry[] | null,
  storageRoot: string,
  owner: { webId: string; catalogUri: string },
): AccessRequest {
  if (owner.catalogUri && !isCatalogInStorage(owner.catalogUri, storageRoot)) {
    return { ...request, invalidReason: "catalog" };
  }
  const entries = needsCatalog(request) ? catalogEntries : [];
  if (entries === null) return request;
  const review = reviewOrRefuse(request, entries, storageRoot, owner);
  return review.approvable ? request : { ...request, invalidReason: review.reason };
}

const toErrorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

interface UseAccessRequestsReturn {
  requests: AccessRequest[];
  loading: boolean;
  error: string | null;
  busyMessageUri: string | null;
  loadRequests: () => Promise<void>;
  approve: (request: AccessRequest) => Promise<void>;
  deny: (request: AccessRequest) => Promise<void>;
}

/**
 * Lists, approves, and denies access requests from the user's inbox.
 *
 * @param ownerWebId - WebID of the resource owner
 * @param storageRoot - Root URI of the user's Pod storage
 * @param catalogUri - URI of the user's file catalog
 *
 * @public
 */
export function useAccessRequests(
  ownerWebId: string,
  storageRoot: string,
  catalogUri: string,
): UseAccessRequestsReturn {
  const { fetch: solidFetch } = useSolidAuth();
  const [allRequests, setAllRequests] = useState<AccessRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyMessageUri, setBusyMessageUri] = useState<string | null>(null);
  // The owner's own catalog as last read, or null while it has not been read.
  const [catalogEntries, setCatalogEntries] = useState<CatalogEntry[] | null>(null);

  const allRequestsRef = useRef<AccessRequest[]>([]);
  useEffect(() => {
    allRequestsRef.current = allRequests;
  }, [allRequests]);

  const hasRequestNeedingCatalog = allRequests.some(needsCatalog);
  // A document outside the owner's storage is not the owner's catalog and is not read.
  const hasOwnCatalog = Boolean(catalogUri) && isCatalogInStorage(catalogUri, storageRoot);
  useEffect(() => {
    if (!hasRequestNeedingCatalog || !hasOwnCatalog) return;
    let cancelled = false;
    readCatalogEntries(catalogUri, solidFetch).then(
      (entries) => {
        if (!cancelled) setCatalogEntries(entries);
      },
      () => {
        if (!cancelled) setCatalogEntries(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [allRequests, hasRequestNeedingCatalog, hasOwnCatalog, catalogUri, solidFetch]);

  const requests = useMemo(
    () =>
      dedupeAccessRequests(allRequests).map((request) =>
        markIfInvalid(request, catalogEntries, storageRoot, { webId: ownerWebId, catalogUri }),
      ),
    [allRequests, catalogEntries, storageRoot, ownerWebId, catalogUri],
  );

  const findDuplicateMessageUris = useCallback((request: AccessRequest): string[] => {
    const key = dedupeKey(request);
    return allRequestsRef.current
      .filter((candidate) => dedupeKey(candidate) === key)
      .map((candidate) => candidate.messageUri);
  }, []);

  const deleteAndPrune = useCallback(
    async (request: AccessRequest): Promise<void> => {
      const uris = findDuplicateMessageUris(request);
      await Promise.all(uris.map((uri) => deleteAccessRequest(uri, solidFetch)));
      const deleted = new Set(uris);
      setAllRequests((prev) =>
        prev.filter((existing) => !deleted.has(existing.messageUri)),
      );
    },
    [findDuplicateMessageUris, solidFetch],
  );

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const inboxUri = await discoverInboxUri(ownerWebId, solidFetch);
      setAllRequests(await listAccessRequests(inboxUri, solidFetch));
    } catch (err) {
      setError(toErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [ownerWebId, solidFetch]);

  useEffect(() => {
    void Promise.resolve().then(() => loadRequests());
  }, [loadRequests]);

  const approve = useCallback(
    async (request: AccessRequest) => {
      setBusyMessageUri(request.messageUri);
      setError(null);
      try {
        // Until the storage and its catalog are known there is nothing to
        // check the request against, and no address to write to.
        if (!storageRoot || !catalogUri) return;
        // The rows of a document outside the owner's storage say nothing
        // about the owner's files: nothing is read from it or approved on
        // it. The list shows every request as invalid meanwhile.
        if (!isCatalogInStorage(catalogUri, storageRoot)) return;
        const appContainerUri = getAppContainerUri(storageRoot);

        // Nothing is written before the request has been resolved against
        // the owner's own catalog, read now: the request only selects among
        // the owner's file rows, it never names what gets opened.
        const entries = needsCatalog(request)
          ? await readCatalogEntries(catalogUri, solidFetch)
          : [];
        const review = reviewOrRefuse(request, entries, storageRoot, { webId: ownerWebId, catalogUri });
        if (!review.approvable) {
          // Publishing the catalog just read makes the list show the
          // request as invalid; it stays in the inbox and can be denied.
          if (needsCatalog(request)) setCatalogEntries(entries);
          return;
        }

        if (request.requestType === "catalog") {
          await grantCatalogAccess(request, appContainerUri, ownerWebId, solidFetch);
        } else {
          await grantFileRows(
            review.entries,
            request.requesterWebId,
            appContainerUri,
            ownerWebId,
            { storageRootUri: storageRoot, webId: ownerWebId, catalogUri },
            solidFetch,
          );
        }

        await ensureDiscoveryAccess(
          catalogUri,
          appContainerUri,
          ownerWebId,
          request.requesterWebId,
          solidFetch,
        );

        try {
          const requesterInboxUri = await discoverInboxUri(request.requesterWebId, solidFetch);
          await postApprovalNotification(requesterInboxUri, request.accessTo, solidFetch);
        } catch {
          /* best-effort: requester inbox may not be reachable */
        }

        await deleteAndPrune(request);
      } catch (err) {
        setError(toErrorMessage(err));
      } finally {
        setBusyMessageUri(null);
      }
    },
    [ownerWebId, storageRoot, catalogUri, solidFetch, deleteAndPrune],
  );

  const deny = useCallback(
    async (request: AccessRequest) => {
      setBusyMessageUri(request.messageUri);
      setError(null);
      try {
        try {
          const requesterInboxUri = await discoverInboxUri(
            request.requesterWebId,
            solidFetch,
          );
          await postRejectionNotification(requesterInboxUri, request.accessTo, solidFetch);
        } catch {
          /* best-effort: requester inbox may not be reachable */
        }
        await deleteAndPrune(request);
      } catch (err) {
        setError(toErrorMessage(err));
      } finally {
        setBusyMessageUri(null);
      }
    },
    [solidFetch, deleteAndPrune],
  );

  return { requests, loading, error, busyMessageUri, loadRequests, approve, deny };
}
