/**
 * @packageDocumentation
 * Moves a whole folder to the Recycle Bin instead of deleting it
 * immediately. The folder's subtree, preserving its relative structure,
 * a snapshot of its catalog entries, and the access rules of the folder
 * and of everything in it are copied to trash before the original is
 * removed.
 *
 * If the catalog cannot be read completely, nothing is moved. If
 * preparation fails, the partial trash copy is rolled back and the
 * original folder remains untouched.
 *
 * Nothing is deleted that was not copied, and no document is deleted
 * unless it is still the version that was copied. Once the trash entry is
 * complete, the original is checked first: every container must list
 * only what was copied, and every document must still be the copied
 * version. If another client changed or added something since the copy,
 * or a listing left something out, nothing is deleted, the trash entry is
 * removed again, and the result is {@link FOLDER_CHANGED_DURING_DELETE}.
 * Then the copied resources are deleted, each document with
 * `deleteIfUnchanged`. A change that lands after the check stops the
 * delete there: what is not deleted yet stays in place, the trash entry
 * stays with its complete copy, and the result is
 * {@link FOLDER_CHANGED_WHILE_MOVED}.
 *
 * A folder the Pod or the app needs (see `deleteProtection`), and a
 * container that is no folder of the owner's storage in the app's layout
 * (see `catalogRowTarget`: the inbox, the settings, anything in the
 * Recycle Bin), is refused before anything is read or written.
 */

import { FOLDER_CLASS_URI, appendFolderToCatalog, removeFromCatalog, resourceFileName } from "@/infrastructure/solid/catalog";
import { resolveCatalogRowTarget, ROW_TARGET_REASONS } from "@/infrastructure/solid/catalogRowTarget";
import { collectSubtreeCatalogEntries } from "@/infrastructure/solid/catalogSubtree";
import { listContainerChildren } from "@/infrastructure/solid/containerListing";
import { versionStateSince } from "@/infrastructure/solid/preconditions";
import { copyContainerTree, ensureContainer, type CopiedTree } from "@/infrastructure/solid/resourceCopy";
import { RECYCLE_BIN_REFUSALS, ensureRecycleBin } from "@/features/file-explorer/services/resourceBoundaries";
import { readWholeCatalog, writeCatalogEntry } from "@/infrastructure/solid/catalogSnapshot";
import {
  getAclSnapshotUri,
  getTombstoneUri,
  getTrashCatalogUri,
  getTrashFolderPayloadContainerUri,
  getTrashItemContainerUri,
  getTrashCatalogSnapshotUri,
  getTrashNestedAclSnapshotUri,
} from "@/infrastructure/solid/trashPaths";
import { computeExpiry, writeTombstone } from "@/infrastructure/solid/tombstone";
import { snapshotAcl } from "@/infrastructure/wac/aclSnapshot";
import { checkHasPermission } from "@/infrastructure/wac/wacAllow";
import { TRASH_RETENTION_DAYS } from "@/config";
import { notifyCatalogChanged } from "@/shared/hooks/useCatalogVersion";
import {
  RESOURCE_CHANGED_DURING_DELETE,
  deleteResource,
  deleteResourceQuietly,
  type CopiedResources,
} from "@/features/file-explorer/services/deleteResource";
import { DELETE_PROTECTION_REASONS, findDeleteProtection } from "@/features/file-explorer/services/deleteProtection";
import { catalogNotReadReason } from "@/features/file-explorer/services/catalogReadFailure";
import type { CatalogEntry } from "@/types";
import type { FetchFn } from "@/types/solid";

/**
 * Arguments for {@link softDeleteFolder}.
 *
 * @public
 */
export interface SoftDeleteFolderArgs {
  // Folder being deleted.
  containerUri: string;
  // Pod storage root containing the Recycle Bin.
  storageRootUri: string;
  // The owner's main catalog.
  catalogUri: string;
  // WebID of the folder's owner, used as the trash catalog entry's publisher.
  ownerWebId: string;
  // Authenticated Solid fetch.
  fetch: FetchFn;
  /** Days until the trashed folder is eligible for purge. Defaults to {@link TRASH_RETENTION_DAYS}. */
  retentionDays?: number;
  // Injectable clock for deterministic tests. Defaults to `new Date()`.
  now?: Date;
  // Injectable trash item ID for deterministic tests. Defaults to `crypto.randomUUID()`.
  uniqueSuffix?: string;
  /**
   * Name for the Recycle Bin when the folder has no catalog row of its
   * own. Without it the last segment of the folder's URI is shown.
   */
  title?: string;
}

/**
 * Result envelope, mirroring `softDeleteFile`'s `SoftDeleteFileResult`.
 *
 * @public
 */
export type SoftDeleteFolderResult =
  | { ok: true; trashItemContainerUri: string }
  | {
      ok: false;
      reason: string;
      /**
       * Set when the failure came after the trash entry was complete and
       * something of the original was deleted, or may have been: the
       * Recycle Bin holds the folder, and part or all of the original is
       * gone. What was not deleted yet is still in place.
       */
      partlyMoved?: true;
    };

/**
 * Failure reason when another client changed or added something in the
 * folder after it was copied, found before anything was deleted. The
 * folder is kept as it is, and the Recycle Bin holds no copy of it.
 *
 * @public
 */
export const FOLDER_CHANGED_DURING_DELETE =
  "Someone else changed the folder while it was being moved to the Recycle Bin, so it was kept. Check its current content.";

/**
 * Failure reason when another client changed or added something in the
 * folder while its originals were being deleted. The delete stopped:
 * what was not deleted yet, the other client's changes included, is still
 * in the folder, and the Recycle Bin holds a copy of the whole folder as
 * it was copied.
 *
 * @public
 */
export const FOLDER_CHANGED_WHILE_MOVED =
  "Someone else changed the folder while it was being moved to the Recycle Bin, so the move stopped. What was not moved yet, their changes included, is still in the folder, and the Recycle Bin holds a copy of the whole folder as it was.";

/**
 * Derives a container's parent container URI lexically, so permission
 * checking works even for a folder with no catalog entry of its own.
 *
 * @internal
 */
function parentContainerUriOf(containerUri: string): string {
  const trimmed = containerUri.replace(/\/$/, "");
  return `${trimmed.slice(0, trimmed.lastIndexOf("/"))}/`;
}

/**
 * Removes a partially written trash item while leaving the original intact.
 *
 * @internal
 */
function rollbackTrashCopy(trashItemContainerUri: string, fetch: FetchFn): Promise<void> {
  return deleteResourceQuietly({ containerUri: trashItemContainerUri, fetch });
}

/**
 * Undoes the trash side of a move whose original stayed in place: the
 * trash catalog row, then the trash copy. If the row cannot be removed,
 * the copy stays too, so that the Recycle Bin never lists an entry
 * without its content: it then holds a complete copy of a folder that is
 * still in place, which the user can delete.
 *
 * @internal
 */
async function undoTrashEntry(trashCatalogUri: string, trashItemContainerUri: string, fetch: FetchFn): Promise<void> {
  try {
    await removeFromCatalog(trashCatalogUri, trashItemContainerUri, fetch);
  } catch {
    notifyCatalogChanged(trashCatalogUri);
    return;
  }
  await rollbackTrashCopy(trashItemContainerUri, fetch);
}

/**
 * Wraps `fetch` to note whether a `DELETE` may have removed something:
 * one that succeeded, or whose outcome is unknown (a 5xx answer or no
 * answer). A refused one (4xx, "not found" included) removed nothing.
 *
 * @internal
 */
function noticingDeletes(fetch: FetchFn): { fetch: FetchFn; deletedAny: () => boolean } {
  let deletedAny = false;
  const noticing: FetchFn = async (input, init) => {
    const isDelete = init?.method === "DELETE";
    try {
      const response = await fetch(input, init);
      if (isDelete && (response.ok || response.status >= 500)) deletedAny = true;
      return response;
    } catch (error) {
      if (isDelete) deletedAny = true;
      throw error;
    }
  };
  return { fetch: noticing, deletedAny: () => deletedAny };
}

/**
 * The copied resources of the folder, by their URIs in the folder.
 *
 * @internal
 */
function copiedResourcesIn(containerUri: string, copied: CopiedTree): CopiedResources {
  return {
    uris: new Set(copied.paths.map((path) => `${containerUri}${path}`)),
    versions: new Map([...copied.versions].map(([path, version]) => [`${containerUri}${path}`, version])),
  };
}

/**
 * Tells whether the folder still holds exactly what was copied: every
 * copied container lists only copied children, and every copied document
 * is still the copied version. A resource that is gone counts as
 * unchanged, since the trash entry holds its copy.
 *
 * @throws Error when a listing or a check fails: the state is unknown.
 * @internal
 */
async function isStillAsCopied(containerUri: string, copied: CopiedTree, fetch: FetchFn): Promise<boolean> {
  const { uris, versions } = copiedResourcesIn(containerUri, copied);
  const containers = [containerUri, ...[...uris].filter((uri) => uri.endsWith("/"))];
  for (const container of containers) {
    const children = await listContainerChildren(container, fetch, { missingAsEmpty: true });
    if (children.some((child) => !uris.has(child))) return false;
  }
  for (const [uri, version] of versions) {
    if ((await versionStateSince(uri, version, fetch)) === "changed") return false;
  }
  return true;
}

/**
 * Soft-deletes a folder by moving a restorable copy of its subtree to
 * the Recycle Bin before removing the original.
 *
 * @param args - Folder, owner, storage, and retention information for the deletion.
 * @returns The soft-delete result and trash item URI when successful.
 *
 * @public
 */
export async function softDeleteFolder(args: SoftDeleteFolderArgs): Promise<SoftDeleteFolderResult> {
  const { containerUri, storageRootUri, catalogUri, ownerWebId, fetch } = args;
  const now = args.now ?? new Date();
  const retentionDays = args.retentionDays ?? TRASH_RETENTION_DAYS;
  const trashItemId = args.uniqueSuffix ?? crypto.randomUUID();

  // Refused before any request: the storage root, the Recycle Bin, and the
  // containers of the WebID document, the catalog, and the app's own data.
  const protection = findDeleteProtection(containerUri, { storageRootUri, webId: ownerWebId, catalogUri });
  if (protection) return { ok: false, reason: DELETE_PROTECTION_REASONS[protection] };
  // Only a folder of the owner's storage, in the app's layout, is moved:
  // not the inbox, the settings, or anything in the Recycle Bin.
  const folderTarget = resolveCatalogRowTarget(containerUri, { storageRootUri, webId: ownerWebId, catalogUri });
  if (!folderTarget.ok) return { ok: false, reason: ROW_TARGET_REASONS[folderTarget.problem] };

  const parentContainerUri = parentContainerUriOf(containerUri);
  if (!(await checkHasPermission(containerUri, parentContainerUri, fetch))) {
    return { ok: false, reason: "Missing permission to delete this folder" };
  }

  // The folder's rows are kept in the trash entry and then removed from the
  // catalog with the folder. A catalog read that failed, or that left rows
  // out, would lose them for good, so nothing is moved then. Only a Pod
  // without a catalog (404 or 410) has no rows to keep.
  let catalogEntries: CatalogEntry[];
  try {
    catalogEntries = await readWholeCatalog(catalogUri, fetch);
  } catch (error) {
    return { ok: false, reason: catalogNotReadReason(error) };
  }
  const subtreeEntries = collectSubtreeCatalogEntries(catalogEntries, containerUri);
  const rootEntry = subtreeEntries.find((entry) => entry.uri === containerUri);

  const title = rootEntry?.title || args.title || resourceFileName(containerUri.replace(/\/$/, ""));
  const modified = rootEntry?.modified || now.toISOString();
  const originalParentUri = rootEntry?.parentUri ?? parentContainerUri;

  const trashItemContainerUri = getTrashItemContainerUri(storageRootUri, trashItemId);
  const trashCatalogUri = getTrashCatalogUri(storageRootUri);
  const trashPayloadContainerUri = getTrashFolderPayloadContainerUri(trashItemContainerUri);
  const catalogSnapshotUri = getTrashCatalogSnapshotUri(trashItemContainerUri);
  let copied: CopiedTree;

  try {
    const recycleBin = await ensureRecycleBin(storageRootUri, fetch);
    if (recycleBin !== "ready") return { ok: false, reason: RECYCLE_BIN_REFUSALS[recycleBin] };
    await ensureContainer(trashItemContainerUri, fetch);

    // The trash entry keeps the only copy of the folder's own access rule.
    // A rule that cannot be read stops the move: restored without it, the
    // folder would fall under its parent's rule, which can admit more
    // people. A server that announces no rule has none to lose.
    const hasAclSnapshot = await snapshotAcl(containerUri, getAclSnapshotUri(trashItemContainerUri), fetch, {
      noAclLinkMeansNoAcl: true,
    });

    copied = await copyContainerTree(containerUri, trashPayloadContainerUri, fetch);

    // The delete below removes the access rules of everything in the
    // folder with it. A resource restored without its own rule falls under
    // the folder's, which may admit people the resource never admitted, so
    // as for the folder's own rule above, a rule that cannot be read stops
    // the move. A server that announces no rule for a resource has none
    // to lose.
    for (const relativePath of copied.paths) {
      await snapshotAcl(
        `${containerUri}${relativePath}`,
        getTrashNestedAclSnapshotUri(trashItemContainerUri, relativePath),
        fetch,
        { noAclLinkMeansNoAcl: true },
      );
    }

    for (const entry of subtreeEntries) {
      await writeCatalogEntry(catalogSnapshotUri, entry, fetch);
    }

    await writeTombstone(
      getTombstoneUri(trashItemContainerUri),
      {
        kind: "folder",
        originalContainerUri: containerUri,
        originalParentUri,
        originalCatalogUri: catalogUri,
        originalInstanceUri: containerUri,
        originalBinaryName: "",
        originalClassUri: FOLDER_CLASS_URI,
        hasAclSnapshot,
        deletedAt: now.toISOString(),
        expiresAt: computeExpiry(now, retentionDays),
      },
      fetch,
    );

    await appendFolderToCatalog({
      catalogUri: trashCatalogUri,
      folderUri: trashItemContainerUri,
      parentUri: "",
      title,
      modified,
      publisherWebId: ownerWebId,
      fetch,
    });
  } catch (error) {
    await rollbackTrashCopy(trashItemContainerUri, fetch);
    return { ok: false, reason: error instanceof Error ? error.message : "Unknown error" };
  }

  // The entry is complete. Before anything of the original is deleted:
  // is it still what was copied? If not, or if that cannot be told, the
  // original stays as it is and the trash entry goes again.
  let unchanged: boolean;
  try {
    unchanged = await isStillAsCopied(containerUri, copied, fetch);
  } catch (error) {
    await undoTrashEntry(trashCatalogUri, trashItemContainerUri, fetch);
    return { ok: false, reason: error instanceof Error ? error.message : "Unknown error" };
  }
  if (!unchanged) {
    await undoTrashEntry(trashCatalogUri, trashItemContainerUri, fetch);
    return { ok: false, reason: FOLDER_CHANGED_DURING_DELETE };
  }

  const deletes = noticingDeletes(fetch);
  const deleteResult = await deleteResource({
    containerUri,
    metadataUri: containerUri,
    catalogUri,
    fetch: deletes.fetch,
    onlyCopied: copiedResourcesIn(containerUri, copied),
  });
  // The entry is in the Recycle Bin from here on, whatever the delete reports.
  notifyCatalogChanged(trashCatalogUri);
  // Only once something of the original is gone, or may be, is the folder partly moved.
  const moved = deletes.deletedAny() ? { partlyMoved: true as const } : {};
  if (!deleteResult.ok && deleteResult.reason === RESOURCE_CHANGED_DURING_DELETE) {
    return { ok: false, reason: FOLDER_CHANGED_WHILE_MOVED, ...moved };
  }
  if (!deleteResult.ok) return { ok: false, reason: deleteResult.reason, ...moved };

  return { ok: true, trashItemContainerUri };
}
