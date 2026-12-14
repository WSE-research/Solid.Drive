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
 * A folder the Pod or the app needs (see `deleteProtection`) is refused
 * before anything is read or written.
 */

import { FOLDER_CLASS_URI, appendFolderToCatalog, resourceFileName } from "@/infrastructure/solid/catalog";
import { collectSubtreeCatalogEntries } from "@/infrastructure/solid/catalogSubtree";
import { copyContainerTree, ensureContainer } from "@/infrastructure/solid/resourceCopy";
import { readWholeCatalog, writeCatalogEntry } from "@/infrastructure/solid/catalogSnapshot";
import {
  getAclSnapshotUri,
  getTombstoneUri,
  getTrashCatalogUri,
  getTrashContainerUri,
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
import { deleteResource, deleteResourceQuietly } from "@/features/file-explorer/services/deleteResource";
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
  | { ok: false; reason: string };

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

  const trashContainerUri = getTrashContainerUri(storageRootUri);
  const trashItemContainerUri = getTrashItemContainerUri(storageRootUri, trashItemId);
  const trashCatalogUri = getTrashCatalogUri(storageRootUri);
  const trashPayloadContainerUri = getTrashFolderPayloadContainerUri(trashItemContainerUri);
  const catalogSnapshotUri = getTrashCatalogSnapshotUri(trashItemContainerUri);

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

    const copiedPaths = await copyContainerTree(containerUri, trashPayloadContainerUri, fetch);

    // The delete below removes the access rules of everything in the
    // folder with it. A resource restored without its own rule falls under
    // the folder's, which may admit people the resource never admitted, so
    // unlike the folder's own rule above, a rule that cannot be read stops
    // the move. A server that announces no rule for a resource has none
    // to lose.
    for (const relativePath of copiedPaths) {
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

  const deleteResult = await deleteResource({ containerUri, metadataUri: containerUri, catalogUri, fetch });
  // The entry is in the Recycle Bin from here on, whatever the delete reports.
  notifyCatalogChanged(trashCatalogUri);
  if (!deleteResult.ok) return deleteResult;

  return { ok: true, trashItemContainerUri };
}
