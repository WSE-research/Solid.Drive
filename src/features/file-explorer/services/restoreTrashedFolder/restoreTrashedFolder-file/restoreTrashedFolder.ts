/**
 * @packageDocumentation
 * Restores a soft-deleted folder:
 * recreates its subtree, replays its
 * catalog snapshot, then removes the trash copy via {@link deleteResource}.
 *
 * When something already lives at that location, the restore stops and
 * describes both instead of guessing. A caller can then ask again with a
 * resolution: move the current folder to the Recycle Bin and take its
 * place, or keep both under a new name.
 *
 * The tombstone and the trash catalog row are data on the Pod, so what
 * they name is checked before it is used (see `resourceBoundaries`): the
 * entry must be a container directly below `trash/`, and the target must
 * lie below the storage root, outside the Recycle Bin, and must not be a
 * container the Pod or the app needs.
 */

import { findCatalogEntry } from "@/infrastructure/solid/catalogLookup";
import { copyContainerTree } from "@/infrastructure/solid/resourceCopy";
import { getAclSnapshotUri, getTombstoneUri, getTrashCatalogUri, getTrashFolderPayloadContainerUri } from "@/infrastructure/solid/trashPaths";
import { readTrashCatalogSnapshot, writeCatalogEntry } from "@/infrastructure/solid/catalogSnapshot";
import { readTombstone, type Tombstone } from "@/infrastructure/solid/tombstone";
import { restoreAclFromSnapshot } from "@/infrastructure/wac/aclSnapshot";
import { notifyCatalogChanged } from "@/shared/hooks/useCatalogVersion";
import { notifyAclChanged } from "@/shared/hooks/useAclVersion";
import { deleteResource, deleteResourceQuietly } from "@/features/file-explorer/services/deleteResource";
import { resolveKeepBothLocation } from "@/features/file-explorer/services/keepBothLocation";
import {
  NOT_A_TRASH_ENTRY,
  RESTORE_TARGET_PROBLEMS,
  findRestoreTargetProblem,
  isTrashEntryContainer,
} from "@/features/file-explorer/services/resourceBoundaries";
import { softDeleteFolder } from "@/features/file-explorer/services/softDeleteFolder";
import type { RestoreConflict, RestoreConflictVersion, RestoreResolution } from "@/features/file-explorer/services/restoreTrashedFile";
import type { CatalogEntry } from "@/types";
import type { FetchFn } from "@/types/solid";

/**
 * Arguments for {@link restoreTrashedFolder}.
 *
 * @public
 */
export interface RestoreTrashedFolderArgs {
  // Container holding the trashed folder.
  trashItemContainerUri: string;
  // Pod storage root containing the trash catalog.
  storageRootUri: string;
  // WebID of the current user. Needed to move a conflicting folder to the Recycle Bin when resolution is "replace", and to restore the saved ACL, which is only written if it leaves this user in control of the folder.
  ownerWebId?: string;
  /** Authenticated Solid fetch. */
  fetch: FetchFn;
  /** How to proceed if the original location turns out to be occupied. Omit to stop and report the conflict instead. */
  resolution?: RestoreResolution;
  /** The trashed folder's own modification time, shown in a conflict alongside whatever currently occupies its spot. */
  trashedModified?: string;
}

/**
 * Result envelope, mirroring `restoreTrashedFile`'s `RestoreTrashedFileResult`.
 *
 * @public
 */
export type RestoreTrashedFolderResult =
  | { ok: true; restoredContainerUri: string; aclRestored: boolean }
  | { ok: false; reason: "occupied"; conflict: RestoreConflict }
  | { ok: false; reason: "missing-tombstone" | "failed"; detail?: string; occupantMovedToTrash?: boolean };

/**
 * Removes a partially restored copy, leaving the trash item intact so the
 * restore can be retried.
 *
 * @remarks
 * `catalogUri`/`metadataUri` matter here: if the snapshot replay failed
 * partway through, some entries already landed in the main catalog.
 * `deleteResource` strips those as it deletes the subtree, the same
 * cleanup a normal folder delete does. Skip them and a failed restore
 * leaves ghost catalog rows behind.
 *
 * @internal
 */
function rollbackRestoredCopy(originalContainerUri: string, catalogUri: string, fetch: FetchFn): Promise<void> {
  return deleteResourceQuietly({
    containerUri: originalContainerUri,
    catalogUri,
    metadataUri: originalContainerUri,
    fetch,
  });
}

/**
 * Checks whether a folder's original location is free to restore to.
 *
 * @remarks
 * A file's restore check avoids HEAD-ing its container, since pods can
 * leave an empty container behind after deleting the file inside it. A
 * folder's container is fully gone once {@link deleteResource} hard-deletes
 * it, so HEAD-ing it directly works here.
 *
 * Only "not found" (404 or 410) means the location is free. After any
 * other failure (401, 403, 5xx) it is unknown: the restore would otherwise
 * write into a folder that is there, and its rollback would then delete it.
 *
 * @throws Error when the `HEAD` neither succeeds nor answers "not found".
 * @internal
 */
async function isContainerOccupied(containerUri: string, fetch: FetchFn): Promise<boolean> {
  const response = await fetch(containerUri, { method: "HEAD", cache: "no-store" });
  if (response.ok) return true;
  if (response.status === 404 || response.status === 410) return false;
  throw new Error(`Could not check whether ${containerUri} is free: ${response.status} ${response.statusText}`);
}

/**
 * Describes whatever folder currently occupies a restore's target
 * location, for the conflict a caller sees and for {@link replaceOccupant}
 * to act on.
 *
 * @internal
 */
async function describeOccupant(
  catalogUri: string,
  containerUri: string,
  fetch: FetchFn,
): Promise<RestoreConflictVersion> {
  const occupantEntry = await findCatalogEntry(catalogUri, containerUri, fetch);
  if (occupantEntry) return { modified: occupantEntry.modified || undefined, byteSize: occupantEntry.byteSize || undefined };

  const response = await fetch(containerUri, { method: "HEAD", cache: "no-store" });
  const lastModified = response.headers.get("Last-Modified");
  return { modified: lastModified ? new Date(lastModified).toISOString() : undefined };
}

/**
 * Moves whatever folder currently occupies the restore's target location
 * into the Recycle Bin, freeing it for the restore to proceed into.
 *
 * @internal
 */
async function replaceOccupant(
  tombstone: Tombstone,
  storageRootUri: string,
  ownerWebId: string,
  fetch: FetchFn,
): Promise<void> {
  const result = await softDeleteFolder({
    containerUri: tombstone.originalContainerUri,
    storageRootUri,
    catalogUri: tombstone.originalCatalogUri,
    ownerWebId,
    fetch,
  });
  if (!result.ok) throw new Error(`Could not move the folder in the way to the Recycle Bin: ${result.reason}`);
}

/**
 * Rewrites a URI that lives under `oldPrefix` to the same relative path
 * under `newPrefix`; any other URI is returned unchanged.
 *
 * @internal
 */
function rebase(uri: string, oldPrefix: string, newPrefix: string): string {
  return uri.startsWith(oldPrefix) ? `${newPrefix}${uri.slice(oldPrefix.length)}` : uri;
}

/**
 * Restores a soft-deleted folder, to its exact original location by
 * default.
 *
 * @public
 */
export async function restoreTrashedFolder(args: RestoreTrashedFolderArgs): Promise<RestoreTrashedFolderResult> {
  const { trashItemContainerUri, storageRootUri, ownerWebId, fetch, resolution, trashedModified } = args;
  const refused = (detail: string): RestoreTrashedFolderResult => ({ ok: false, reason: "failed", detail });

  // The entry comes from a row of the trash catalog: read and remove only a real trash entry.
  if (!isTrashEntryContainer(trashItemContainerUri, storageRootUri)) return refused(NOT_A_TRASH_ENTRY);

  let tombstone: Tombstone;
  try {
    const read = await readTombstone(getTombstoneUri(trashItemContainerUri), fetch);
    if (!read || read.kind !== "folder") return { ok: false, reason: "missing-tombstone" };
    tombstone = read;
  } catch (error) {
    return { ok: false, reason: "failed", detail: error instanceof Error ? error.message : "Unknown error" };
  }

  // The tombstone is data on the Pod, so where it sends the restore is
  // checked before any request goes there. A location outside the storage
  // or inside the Recycle Bin is refused at once. A container the Pod or
  // the app needs is refused as a target below, after "keep both" had its
  // chance to pick a location next to it; that keeps a folder restorable
  // that was moved to the Recycle Bin before such folders were protected.
  const targetContext = { storageRootUri, webId: ownerWebId, catalogUri: tombstone.originalCatalogUri };
  const originalProblem = findRestoreTargetProblem(tombstone.originalContainerUri, targetContext);
  if (originalProblem && originalProblem !== "protected") return refused(RESTORE_TARGET_PROBLEMS[originalProblem]);

  let targetContainerUri = tombstone.originalContainerUri;
  let occupantMovedToTrash = false;
  let snapshotEntries: CatalogEntry[];

  try {
    const isOccupied = await isContainerOccupied(tombstone.originalContainerUri, fetch);
    if (isOccupied && resolution === "keepBoth") {
      targetContainerUri = await resolveKeepBothLocation(
        tombstone.originalContainerUri,
        (candidate) => {
          // A copy next to the original can itself lie outside the storage; no request goes there.
          const candidateProblem = findRestoreTargetProblem(candidate, targetContext);
          if (candidateProblem) throw new Error(RESTORE_TARGET_PROBLEMS[candidateProblem]);
          return isContainerOccupied(candidate, fetch);
        },
      );
    }
    if (isOccupied && !resolution) {
      const current = await describeOccupant(tombstone.originalCatalogUri, tombstone.originalContainerUri, fetch);
      return { ok: false, reason: "occupied", conflict: { current, trashed: { modified: trashedModified || undefined } } };
    }

    // Before the first write: the place the restore is about to write to.
    const targetProblem = findRestoreTargetProblem(targetContainerUri, targetContext);
    if (targetProblem) return refused(RESTORE_TARGET_PROBLEMS[targetProblem]);

    // Also before the first write: the catalog rows the entry keeps. The
    // restore deletes the entry when it is done, so rows it could not read
    // would be lost; it stops instead.
    snapshotEntries = await readTrashCatalogSnapshot(trashItemContainerUri, fetch);

    if (isOccupied && resolution === "replace") {
      if (!ownerWebId) return refused("Not logged in");
      await replaceOccupant(tombstone, storageRootUri, ownerWebId, fetch);
      occupantMovedToTrash = true;
    }
  } catch (error) {
    return { ok: false, reason: "failed", detail: error instanceof Error ? error.message : "Unknown error" };
  }

  const { originalContainerUri, originalCatalogUri } = tombstone;
  let aclRestored = false;
  try {
    await copyContainerTree(getTrashFolderPayloadContainerUri(trashItemContainerUri), targetContainerUri, fetch);

    if (tombstone.hasAclSnapshot) {
      try {
        // False when the rule was skipped because it would leave the
        // owner without control over the target; the folder then keeps
        // the access it inherits.
        aclRestored = await restoreAclFromSnapshot({
          snapshotUri: getAclSnapshotUri(trashItemContainerUri),
          originalResourceUri: originalContainerUri,
          targetResourceUri: targetContainerUri,
          ownerWebId,
          fetch,
        });
      } catch {
        // Best-effort: the folder is back even if its sharing grants are not.
        aclRestored = false;
      }
    }

    for (const entry of snapshotEntries) {
      const target = targetContainerUri === originalContainerUri
        ? entry
        : {
            ...entry,
            uri: rebase(entry.uri, originalContainerUri, targetContainerUri),
            parentUri: entry.parentUri ? rebase(entry.parentUri, originalContainerUri, targetContainerUri) : entry.parentUri,
            accessURL: entry.accessURL ? rebase(entry.accessURL, originalContainerUri, targetContainerUri) : entry.accessURL,
          };
      await writeCatalogEntry(originalCatalogUri, target, fetch);
    }
  } catch (error) {
    await rollbackRestoredCopy(targetContainerUri, originalCatalogUri, fetch);
    return {
      ok: false,
      reason: "failed",
      detail: error instanceof Error ? error.message : "Unknown error",
      ...(occupantMovedToTrash && { occupantMovedToTrash: true }),
    };
  }

  // Best-effort: the original is already restored, so a failed cleanup here
  // just leaves a stale trash entry.
  await deleteResource({
    containerUri: trashItemContainerUri,
    fetch,
    catalogUri: getTrashCatalogUri(storageRootUri),
    metadataUri: trashItemContainerUri,
  });

  notifyCatalogChanged(originalCatalogUri);
  notifyAclChanged(targetContainerUri);

  return { ok: true, restoredContainerUri: targetContainerUri, aclRestored };
}
