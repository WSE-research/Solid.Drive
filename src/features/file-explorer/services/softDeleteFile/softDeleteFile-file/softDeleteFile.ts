/**
 * @packageDocumentation
 * Moves catalog-backed files to the Recycle Bin instead of deleting them immediately.
 * The file, metadata, and best-effort ACL snapshot are copied
 * to trash before the original resource is removed.
 *
 * A file is exactly two resources in a container of its own: the binary
 * and `index.ttl`. The container is listed before anything is copied. If
 * it holds anything else (a second file, a subfolder), it is not a file
 * but a folder that happens to hold an `index.ttl`, for example one that
 * another Solid app wrote; the whole container then goes to the Recycle
 * Bin through `softDeleteFolder`, which copies everything in it. A file
 * delete never removes more than the two resources it copied.
 *
 * If preparation fails, the partial trash copy is rolled back and the
 * original remains untouched.
 *
 * The original binary is only deleted if it is still the version that was
 * copied. With a strong entity tag, the `DELETE` carries `If-Match`, so the
 * server refuses it (412) when another client wrote the file in between.
 * A 412 is followed by a `HEAD`: if the binary is gone (another client
 * deleted it), the trash copy is the only copy left and is kept.
 * RFC 9110 compares `If-Match` strongly, so a weak or missing tag cannot
 * guard the delete; then the binary is re-checked with `HEAD` (tag by weak
 * comparison, `Last-Modified`, and `Content-Length` against the copy's
 * `GET`) right before the `DELETE`, which also carries
 * `If-Unmodified-Since`. That fallback leaves a residual window: a write
 * landing between the re-check and the `DELETE`, within the same second as
 * the copied `Last-Modified` (or with no `Last-Modified` at all), with the
 * same length and weak tag, is still lost. Either way, a detected change
 * keeps the original, removes the trash copy and its trash catalog row,
 * and reports {@link FILE_CHANGED_DURING_DELETE}.
 *
 * After the binary is deleted, the container is listed once more. If the
 * binary is listed again (another client re-created it), nothing more is
 * deleted. Otherwise `index.ttl` is deleted, and then the container with
 * one non-recursive `DELETE`: a container that holds something that
 * appeared since the copy is refused by the server and stays, with that
 * content. A re-creation of the binary after the listing survives the
 * same way, though its `index.ttl` is already gone.
 *
 * Last, the file's row is removed from the catalog. If that fails, the
 * result is {@link CATALOG_ENTRY_NOT_REMOVED}, not success: the file is
 * in the Recycle Bin, but still listed.
 *
 * A delete that stopped half-way (the row could not be removed, or the
 * connection dropped after the binary was deleted) can be repeated. When
 * the binary is gone, the Recycle Bin is searched for the entry that the
 * earlier delete wrote, by the tombstone's original location (the item's
 * container, or a folder that held it). If there is
 * one, the rest is finished as above (`index.ttl`, the container, the
 * row) and no second entry is written; if there is none, nothing is
 * removed, because nothing would keep a copy of what is left.
 */

import { CONTENT_TYPES, DEFAULT_FILE_TYPE_URI, INDEX_FILE, SYSTEM_FILES, TRASH_RETENTION_DAYS } from "@/config";
import { appendToCatalog, parseCatalogRecovering, removeFromCatalog, resourceFileName } from "@/infrastructure/solid/catalog";
import { listContainerChildren } from "@/infrastructure/solid/containerListing";
import { copyResource, ensureContainer } from "@/infrastructure/solid/resourceCopy";
import type { CopiedRepresentation } from "@/infrastructure/solid/resourceCopy";
import { getAclSnapshotUri, getTombstoneUri, getTrashCatalogUri, getTrashContainerUri, getTrashItemContainerUri, getTrashPayloadUri } from "@/infrastructure/solid/trashPaths";
import { computeExpiry, readTombstone, writeTombstone } from "@/infrastructure/solid/tombstone";
import type { Tombstone } from "@/infrastructure/solid/tombstone";
import { snapshotAcl } from "@/infrastructure/wac/aclSnapshot";
import { checkHasPermission } from "@/infrastructure/wac/wacAllow";
import { isSharedCatalogFile } from "@/infrastructure/solid/sharedCatalog";
import { notifyCatalogChanged } from "@/shared/hooks/useCatalogVersion";
import { CATALOG_ENTRY_NOT_REMOVED, deleteResourceQuietly } from "@/features/file-explorer/services/deleteResource";
import { DELETE_PROTECTION_REASONS, findDeleteProtection, toComparableUri } from "@/features/file-explorer/services/deleteProtection";
import { isDirectChildOf, isSameResource, isTrashEntryContainer } from "@/features/file-explorer/services/resourceBoundaries";
import { softDeleteFolder } from "@/features/file-explorer/services/softDeleteFolder";
import type { FetchFn } from "@/types/solid";
import type { SharedEntry } from "@/types/sharing";

/**
 * Arguments for {@link softDeleteFile}.
 *
 * @public
 */
export interface SoftDeleteFileArgs {
  // Container holding the file being deleted. 
  containerUri: string;
  // Pod storage root containing the Recycle Bin.
  storageRootUri: string;
  // The owner's main catalog.
  catalogUri: string;
  // The file's catalog row payload. 
  entry: SharedEntry;
  // WebID of the file's owner, used as the trash catalog entry's publisher.
  ownerWebId: string;
  // Authenticated Solid fetch.
  fetch: FetchFn;
  /** Days until the trashed item is eligible for purge. Defaults to {@link TRASH_RETENTION_DAYS}. */
  retentionDays?: number;
  // Injectable clock for deterministic tests. Defaults to `new Date()`.
  now?: Date;
  // Injectable trash item ID for deterministic tests. Defaults to `crypto.randomUUID()`.
  uniqueSuffix?: string;
}

/**
 * Result envelope, mirroring {@link deleteResource}.
 *
 * @public
 */
export type SoftDeleteFileResult =
  | { ok: true; trashItemContainerUri: string }
  | { ok: false; reason: string };

/**
 * Failure reason when the original was written by someone else between
 * the copy into the trash and the delete. The original is kept.
 *
 * @public
 */
export const FILE_CHANGED_DURING_DELETE =
  "Someone else changed the file while it was being moved to the Recycle Bin, so it was kept. Check the current version.";

/** Failure reason when the container holds no binary and no earlier delete of it is in the Recycle Bin. */
const BINARY_NOT_LOCATED = "Could not locate the file's binary payload";

/** Failure reason when the binary is gone and no earlier delete of it is in the Recycle Bin. */
const BINARY_NOT_PRESENT = "File is not present in the active area";

/**
 * Checks whether a container child can represent the file's binary payload.
 *
 * @remarks
 * Excludes nested containers, `index.ttl`, system files, and shared catalog files.
 * 
 * @param childUri - The child resource URI to check
 * @returns True if the child is a plausible binary payload
 *
 * @internal
 */
function isBinaryCandidate(childUri: string): boolean {
  if (childUri.endsWith("/")) return false;
  const fileName = resourceFileName(childUri);
  return fileName !== INDEX_FILE && !SYSTEM_FILES.has(fileName) && !isSharedCatalogFile(fileName);
}

/**
 * Picks the binary resource of the file being deleted.
 *
 * @remarks
 * Prefers the catalog entry's `binaryUri`, but only when it lies directly
 * in the file's own container: the row is data on the Pod, and a row that
 * names a resource elsewhere must not make a file delete copy and remove
 * that resource. Otherwise the first plausible child of the container.
 *
 * @internal
 */
function pickSourceBinaryUri(containerUri: string, entry: SharedEntry, children: string[]): string | null {
  const named = entry.binaryUri;
  const isOwnBinary =
    !!named &&
    !named.endsWith("/") &&
    named !== entry.metadataUri &&
    !isSameResource(named, `${containerUri}${INDEX_FILE}`) &&
    isDirectChildOf(named, containerUri);
  return isOwnBinary ? named : children.find(isBinaryCandidate) ?? null;
}

/**
 * Tells whether the file's binary is still there. Only "not found" (404
 * or 410) means that it is gone.
 *
 * @throws Error when the `HEAD` answers anything else: the state is unknown.
 * @internal
 */
async function isBinaryPresent(binaryUri: string, fetch: FetchFn): Promise<boolean> {
  const response = await fetch(binaryUri, { method: "HEAD" });
  if (response.ok) return true;
  if (response.status === 404 || response.status === 410) return false;
  throw new Error(`${binaryUri}: ${response.status} ${response.statusText}`);
}

/**
 * Removes a partially written trash item while leaving the original intact.
 *
 * @remarks
 * Cleanup is best-effort because a leftover trash copy is safe and can
 * be purged later.
 *
 * @internal
 */
function rollbackTrashCopy(trashItemContainerUri: string, fetch: FetchFn): Promise<void> {
  return deleteResourceQuietly({ containerUri: trashItemContainerUri, fetch });
}

/** Opaque part of an entity tag, for weak comparison (RFC 9110, 8.8.3.2). */
function opaqueTag(etag: string): string {
  return etag.startsWith("W/") ? etag.slice(2) : etag;
}

/** A weak or missing tag cannot be used with `If-Match` (strong comparison). */
function isStrongEtag(etag: string | null): etag is string {
  return !!etag && !etag.startsWith("W/");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error";
}

/** The binary right now, compared with the copied version. */
type BinaryState = "unchanged" | "changed" | "gone";

/**
 * Reads the binary's current validators with `HEAD` and compares them
 * with the copied version: tag by weak comparison, `Last-Modified`, and
 * `Content-Length` (both as sent on the wire, so content coding does not
 * matter).
 *
 * @throws Error when the `HEAD` fails with anything but 404 or 410.
 * @internal
 */
async function binaryStateSinceCopy(binaryUri: string, copied: CopiedRepresentation, fetch: FetchFn): Promise<BinaryState> {
  const response = await fetch(binaryUri, { method: "HEAD", cache: "no-store" });
  if (response.status === 404 || response.status === 410) return "gone";
  if (!response.ok) throw new Error(`${binaryUri}: ${response.status} ${response.statusText}`);
  const etag = response.headers.get("ETag");
  if (copied.etag && etag && opaqueTag(copied.etag) !== opaqueTag(etag)) return "changed";
  const lastModified = response.headers.get("Last-Modified");
  if (copied.lastModified && lastModified && copied.lastModified !== lastModified) return "changed";
  const contentLength = response.headers.get("Content-Length");
  if (copied.contentLength !== null && contentLength !== null && copied.contentLength !== contentLength) return "changed";
  return "unchanged";
}

/**
 * Outcome of the conditional delete of the binary:
 * - `deleted`: the binary is gone, deleted here or already by someone else.
 * - `changed`: someone else wrote it since the copy; it was kept.
 * - `kept`: it was not deleted for another reason (a refusal, a failed
 *   re-check), so it is certainly still in place.
 * - `uncertain`: the `DELETE` failed in a way that leaves its effect
 *   unknown (5xx, network error).
 */
type BinaryDeleteOutcome =
  | { kind: "deleted" }
  | { kind: "changed" }
  | { kind: "kept"; reason: string }
  | { kind: "uncertain"; reason: string };

/**
 * Deletes the original binary only if it is still the copied version.
 * See the file docs for the strong-tag path and the weak-tag fallback.
 * Never throws.
 *
 * @internal
 */
async function deleteBinaryIfUnchanged(binaryUri: string, copied: CopiedRepresentation, fetch: FetchFn): Promise<BinaryDeleteOutcome> {
  const headers: Record<string, string> = {};
  if (isStrongEtag(copied.etag)) {
    headers["If-Match"] = copied.etag;
  } else {
    let state: BinaryState;
    try {
      state = await binaryStateSinceCopy(binaryUri, copied, fetch);
    } catch (error) {
      return { kind: "kept", reason: errorMessage(error) };
    }
    if (state === "gone") return { kind: "deleted" };
    if (state === "changed") return { kind: "changed" };
    if (copied.lastModified) headers["If-Unmodified-Since"] = copied.lastModified;
  }

  let response: Response;
  try {
    response = await fetch(binaryUri, { method: "DELETE", headers });
  } catch (error) {
    return { kind: "uncertain", reason: errorMessage(error) };
  }
  if (response.status === 412) {
    // Some servers answer 412 rather than 404 when the resource is gone.
    try {
      const state = await binaryStateSinceCopy(binaryUri, copied, fetch);
      return state === "gone" ? { kind: "deleted" } : { kind: "changed" };
    } catch (error) {
      return { kind: "uncertain", reason: errorMessage(error) };
    }
  }
  if (response.ok || response.status === 404 || response.status === 410) {
    await fetch(`${binaryUri}.acl`, { method: "DELETE" }).catch(() => {});
    return { kind: "deleted" };
  }
  const reason = `${binaryUri}: ${response.status} ${response.statusText}`;
  return response.status < 500 ? { kind: "kept", reason } : { kind: "uncertain", reason };
}

/**
 * Deletes an access rule that may or may not exist. A failure is ignored:
 * most resources have none, and a leftover rule of a resource that is
 * gone grants nothing.
 *
 * @internal
 */
async function dropAccessRule(resourceUri: string, fetch: FetchFn): Promise<void> {
  try {
    await fetch(`${resourceUri}.acl`, { method: "DELETE" });
  } catch {
    // Ignored on purpose, see above.
  }
}

/**
 * Outcome of removing what is left of the file's container once the
 * binary is gone:
 * - `removed`: `index.ttl` is gone, and so is the container, unless it
 *   holds something else, in which case it was left in place.
 * - `recreated`: the binary is listed again; nothing was deleted.
 * - `failed`: a step failed; the reason says which.
 */
type RemainderOutcome = { kind: "removed" } | { kind: "recreated" } | { kind: "failed"; reason: string };

/**
 * Removes the rest of a file whose binary has just been deleted:
 * `index.ttl`, then the container itself with one non-recursive `DELETE`.
 * `binaryUri` is null when the binary's name is not known; then any
 * plausible binary in the listing counts as a re-created one.
 *
 * @remarks
 * Nothing but these two requests removes anything, so a resource that
 * appeared in the container since the copy survives: the server refuses
 * to delete a container that is not empty, and the container then stays
 * with that resource and with its access rule. The access rule is removed
 * only once nothing is left that it protects: after the container is
 * gone, for servers that do not remove it themselves, or before a second
 * try when a server refuses to delete an empty container that still has
 * one. Never throws.
 *
 * @internal
 */
async function removeRestOfFileContainer(containerUri: string, binaryUri: string | null, fetch: FetchFn): Promise<RemainderOutcome> {
  try {
    const listed = await listContainerChildren(containerUri, fetch, { missingAsEmpty: true });
    if (listed.some((child) => (binaryUri ? isSameResource(child, binaryUri) : isBinaryCandidate(child)))) return { kind: "recreated" };

    const indexUri = `${containerUri}${INDEX_FILE}`;
    const indexResponse = await fetch(indexUri, { method: "DELETE" });
    if (!indexResponse.ok && indexResponse.status !== 404) {
      return { kind: "failed", reason: `${indexUri}: ${indexResponse.status} ${indexResponse.statusText}` };
    }
    await dropAccessRule(indexUri, fetch);

    const containerResponse = await fetch(containerUri, { method: "DELETE" });
    if (containerResponse.ok || containerResponse.status === 404) {
      await dropAccessRule(containerUri, fetch);
      return { kind: "removed" };
    }
    // The file is gone. A container that still holds something is not this delete's to remove.
    const remaining = await listContainerChildren(containerUri, fetch, { missingAsEmpty: true });
    if (remaining.length > 0) return { kind: "removed" };
    // Empty, yet refused: try once more without its access rule, which protects nothing any more.
    await dropAccessRule(containerUri, fetch);
    const retryResponse = await fetch(containerUri, { method: "DELETE" });
    if (retryResponse.ok || retryResponse.status === 404) return { kind: "removed" };
    return { kind: "failed", reason: `${containerUri}: ${retryResponse.status} ${retryResponse.statusText}` };
  } catch (error) {
    return { kind: "failed", reason: errorMessage(error) };
  }
}

/**
 * Moves a container that is not a single file to the Recycle Bin as the
 * folder it is, so that everything in it is kept.
 *
 * @remarks
 * `softDeleteFolder` copies the whole subtree, snapshots the catalog rows
 * of everything below the container (the row keyed by this container's
 * `index.ttl` included, so a restore brings it back), and removes those
 * rows except that one: it only knows a folder row keyed by the container
 * itself. The row of the item is therefore removed here.
 *
 * @internal
 */
async function softDeleteAsFolder(args: SoftDeleteFileArgs): Promise<SoftDeleteFileResult> {
  const { containerUri, storageRootUri, catalogUri, entry, ownerWebId, fetch } = args;
  const result = await softDeleteFolder({
    containerUri,
    storageRootUri,
    catalogUri,
    ownerWebId,
    fetch,
    retentionDays: args.retentionDays,
    now: args.now,
    uniqueSuffix: args.uniqueSuffix,
    title: entry.title,
  });
  // A folder that was moved no longer needs this row, even if a row of its own is still listed.
  if (!result.ok && result.reason !== CATALOG_ENTRY_NOT_REMOVED) return result;
  const rowRemoved = await removeOwnRow(catalogUri, entry.metadataUri, fetch);
  notifyCatalogChanged(catalogUri);
  return result.ok && rowRemoved ? result : { ok: false, reason: CATALOG_ENTRY_NOT_REMOVED };
}

/**
 * Removes the item's own row from the main catalog.
 *
 * @returns False when it could not be removed, so the item is still listed.
 * @internal
 */
function removeOwnRow(catalogUri: string, metadataUri: string, fetch: FetchFn): Promise<boolean> {
  return removeFromCatalog(catalogUri, metadataUri, fetch).then(
    () => true,
    () => false,
  );
}

/** The title under which a file is listed in the Recycle Bin. */
function trashTitleOf(entry: SharedEntry, containerUri: string): string {
  return entry.title || resourceFileName(containerUri.replace(/\/$/, ""));
}

/**
 * True when a Recycle Bin entry holds a copy of the container: an entry
 * of the container itself (a file, or a folder from
 * {@link softDeleteAsFolder}), or a folder entry of a folder that held it.
 *
 * @internal
 */
function entryHoldsCopyOf(tombstone: Tombstone, containerUri: string): boolean {
  if (isSameResource(tombstone.originalContainerUri, containerUri)) return true;
  if (tombstone.kind !== "folder") return false;
  const folder = toComparableUri(tombstone.originalContainerUri.replace(/\/?$/, "/"));
  const item = toComparableUri(containerUri);
  return folder !== null && item !== null && item.startsWith(folder);
}

/**
 * Finds the Recycle Bin entry that an earlier delete of this item wrote,
 * by the original location its tombstone names (see
 * {@link entryHoldsCopyOf}). Only rows that can hold the item are read
 * further: a file entry, keyed by its `index.ttl`, under the item's
 * title, and any folder entry, keyed by the entry itself, since the item
 * may have been moved there with a folder that held it.
 *
 * @returns The entry's container, or null when there is none.
 * @throws Error when the trash catalog or a tombstone cannot be read.
 * @internal
 */
async function findEarlierTrashEntry(args: SoftDeleteFileArgs): Promise<string | null> {
  const { containerUri, storageRootUri, entry, fetch } = args;
  const trashCatalogUri = getTrashCatalogUri(storageRootUri);
  const response = await fetch(trashCatalogUri, { cache: "no-store" });
  if (response.status === 404 || response.status === 410) return null;
  if (!response.ok) throw new Error(`Failed to read ${trashCatalogUri}: ${response.status} ${response.statusText}`);
  const { entries } = parseCatalogRecovering(await response.text(), trashCatalogUri);
  const title = trashTitleOf(entry, containerUri);
  for (const row of entries) {
    const isFolderEntryRow = row.uri.endsWith("/");
    if (!isFolderEntryRow && row.title !== title) continue;
    const itemUri = isFolderEntryRow ? row.uri : row.uri.slice(0, row.uri.lastIndexOf("/") + 1);
    if (!isTrashEntryContainer(itemUri, storageRootUri)) continue;
    const tombstone = await readTombstone(getTombstoneUri(itemUri), fetch);
    if (tombstone && entryHoldsCopyOf(tombstone, containerUri)) return itemUri;
  }
  return null;
}

/**
 * Finishes an earlier delete of a file whose binary is already gone:
 * removes `index.ttl`, the container, and the row, exactly as the delete
 * would have, but only when the Recycle Bin holds the entry that delete
 * wrote. No second entry is written.
 *
 * @remarks
 * Without such an entry nothing is removed and the result is `refusal`:
 * `index.ttl` may be all that is left of the item, and nothing would
 * keep a copy of it. The same holds when the Recycle Bin cannot be read.
 *
 * @internal
 */
async function finishEarlierDelete(args: SoftDeleteFileArgs, binaryUri: string | null, refusal: string): Promise<SoftDeleteFileResult> {
  const { containerUri, catalogUri, entry, fetch } = args;
  let trashItemContainerUri: string | null;
  try {
    trashItemContainerUri = await findEarlierTrashEntry(args);
  } catch (error) {
    return { ok: false, reason: errorMessage(error) };
  }
  if (!trashItemContainerUri) return { ok: false, reason: refusal };

  const remainder = await removeRestOfFileContainer(containerUri, binaryUri, fetch);
  if (remainder.kind === "recreated") return { ok: false, reason: FILE_CHANGED_DURING_DELETE };
  if (remainder.kind === "failed") return { ok: false, reason: remainder.reason };

  const rowRemoved = await removeOwnRow(catalogUri, entry.metadataUri, fetch);
  notifyCatalogChanged(catalogUri);
  return rowRemoved ? { ok: true, trashItemContainerUri } : { ok: false, reason: CATALOG_ENTRY_NOT_REMOVED };
}

/**
 * Undoes the trash side of a soft delete whose original stayed in place:
 * the trash catalog row and the trash copy. Best-effort.
 *
 * @internal
 */
async function undoTrashEntry(trashCatalogUri: string, trashIndexUri: string, trashItemContainerUri: string, fetch: FetchFn): Promise<void> {
  await removeFromCatalog(trashCatalogUri, trashIndexUri, fetch).catch(() => {});
  await rollbackTrashCopy(trashItemContainerUri, fetch);
  notifyCatalogChanged(trashCatalogUri);
}

/**
 * Soft-deletes a file by moving a restorable copy to the Recycle Bin
 * before removing the original resource.
 *
 * @param args - File, owner, storage, and retention information for the deletion.
 * @returns The soft-delete result and trash item URI when successful.
 *
 * @public
 */
export async function softDeleteFile(args: SoftDeleteFileArgs): Promise<SoftDeleteFileResult> {
  const { containerUri, storageRootUri, catalogUri, entry, ownerWebId, fetch } = args;
  const now = args.now ?? new Date();
  const retentionDays = args.retentionDays ?? TRASH_RETENTION_DAYS;
  const trashItemId = args.uniqueSuffix ?? crypto.randomUUID();

  // Refused before any request: the storage root, the Recycle Bin, and the
  // WebID document, the catalog, and the app's own data, or what holds them.
  const protection = findDeleteProtection(containerUri, { storageRootUri, webId: ownerWebId, catalogUri });
  if (protection) return { ok: false, reason: DELETE_PROTECTION_REASONS[protection] };

  // What the container holds decides whether this is a file at all. A
  // container that is gone holds nothing; what is left of it, if anything,
  // is the row of an earlier delete that did not finish.
  let children: string[];
  try {
    children = containerUri.endsWith("/") ? await listContainerChildren(containerUri, fetch, { missingAsEmpty: true }) : [];
  } catch (error) {
    // The container could not be listed, which says nothing about its content.
    return { ok: false, reason: errorMessage(error) };
  }
  const sourceBinaryUri = pickSourceBinaryUri(containerUri, entry, children);
  const holdsMoreThanTheFile = children.some(
    (child) =>
      !isSameResource(child, `${containerUri}${INDEX_FILE}`) &&
      !(sourceBinaryUri !== null && isSameResource(child, sourceBinaryUri)),
  );
  // A folder that holds an `index.ttl` is shown as a file. Copying two of
  // its resources and deleting the container would destroy the rest, so
  // it goes to the Recycle Bin as the folder it is.
  if (holdsMoreThanTheFile) return softDeleteAsFolder(args);
  if (!sourceBinaryUri) {
    // A plain file has no container of its own, so there is nothing to finish either.
    return containerUri.endsWith("/")
      ? finishEarlierDelete(args, null, BINARY_NOT_LOCATED)
      : { ok: false, reason: BINARY_NOT_LOCATED };
  }

  let binaryPresent: boolean;
  try {
    binaryPresent = await isBinaryPresent(sourceBinaryUri, fetch);
  } catch (error) {
    return { ok: false, reason: errorMessage(error) };
  }
  if (!binaryPresent) return finishEarlierDelete(args, sourceBinaryUri, BINARY_NOT_PRESENT);
  if (!(await checkHasPermission(sourceBinaryUri, containerUri, fetch))) {
    return { ok: false, reason: "Missing permission to delete this file" };
  }

  const originalBinaryName = resourceFileName(sourceBinaryUri);
  const trashContainerUri = getTrashContainerUri(storageRootUri);
  const trashItemContainerUri = getTrashItemContainerUri(storageRootUri, trashItemId);
  const trashCatalogUri = getTrashCatalogUri(storageRootUri);
  const trashPayloadUri = getTrashPayloadUri(trashItemContainerUri);
  const trashIndexUri = `${trashItemContainerUri}${INDEX_FILE}`;
  let copied: CopiedRepresentation;

  try {
    await ensureContainer(trashContainerUri, fetch);
    await ensureContainer(trashItemContainerUri, fetch);

    let hasAclSnapshot = false;
    try {
      hasAclSnapshot = await snapshotAcl(containerUri, getAclSnapshotUri(trashItemContainerUri), fetch);
    } catch {
      // ACL preservation is best-effort and must not block the requested delete.
      hasAclSnapshot = false;
    }

    copied = await copyResource(sourceBinaryUri, trashPayloadUri, fetch, entry.mediaType);
    await copyResource(`${containerUri}${INDEX_FILE}`, trashIndexUri, fetch, CONTENT_TYPES.TURTLE);

    await writeTombstone(
      getTombstoneUri(trashItemContainerUri),
      {
        kind: "file",
        originalContainerUri: containerUri,
        originalParentUri: entry.parentUri ?? "",
        originalCatalogUri: catalogUri,
        originalInstanceUri: entry.metadataUri,
        originalBinaryName,
        originalClassUri: entry.classUri || DEFAULT_FILE_TYPE_URI,
        hasAclSnapshot,
        deletedAt: now.toISOString(),
        expiresAt: computeExpiry(now, retentionDays),
      },
      fetch,
    );

    await appendToCatalog({
      catalogUri: trashCatalogUri,
      instanceUri: trashIndexUri,
      binaryUri: trashPayloadUri,
      classUri: entry.classUri || DEFAULT_FILE_TYPE_URI,
      parentUri: "",
      mediaType: entry.mediaType || CONTENT_TYPES.OCTET_STREAM,
      byteSize: entry.byteSize,
      title: trashTitleOf(entry, containerUri),
      description: entry.description,
      modified: entry.modified || now.toISOString(),
      publisherWebId: ownerWebId,
      fetch,
    });
  } catch (error) {
    await rollbackTrashCopy(trashItemContainerUri, fetch);
    return { ok: false, reason: error instanceof Error ? error.message : "Unknown error" };
  }

  // The pivot: delete the binary first, and only if nobody wrote it since
  // the copy. The rest of the container (index.ttl) goes afterwards.
  const binaryDelete = await deleteBinaryIfUnchanged(sourceBinaryUri, copied, fetch);
  if (binaryDelete.kind === "changed") {
    await undoTrashEntry(trashCatalogUri, trashIndexUri, trashItemContainerUri, fetch);
    return { ok: false, reason: FILE_CHANGED_DURING_DELETE };
  }
  if (binaryDelete.kind === "kept") {
    await undoTrashEntry(trashCatalogUri, trashIndexUri, trashItemContainerUri, fetch);
    return { ok: false, reason: binaryDelete.reason };
  }
  // The delete may have happened, so the trash copy stays: a stale trash
  // copy is a safe failure, a lost file is not.
  if (binaryDelete.kind === "uncertain") return { ok: false, reason: binaryDelete.reason };

  // Exactly what was copied is removed: the binary above, now `index.ttl`,
  // and the container only if the server finds it empty.
  const remainder = await removeRestOfFileContainer(containerUri, sourceBinaryUri, fetch);
  // The copied version was deleted, so its trash copy stays either way.
  if (remainder.kind === "recreated") {
    notifyCatalogChanged(trashCatalogUri);
    return { ok: false, reason: FILE_CHANGED_DURING_DELETE };
  }
  if (remainder.kind === "failed") return { ok: false, reason: remainder.reason };

  // A row that could not be removed does not undo the delete, but it is
  // reported: the file is in the Recycle Bin and still listed, until a
  // second delete finishes the job (see finishEarlierDelete).
  const rowRemoved = await removeOwnRow(catalogUri, entry.metadataUri, fetch);
  notifyCatalogChanged(catalogUri);
  notifyCatalogChanged(trashCatalogUri);
  return rowRemoved ? { ok: true, trashItemContainerUri } : { ok: false, reason: CATALOG_ENTRY_NOT_REMOVED };
}
