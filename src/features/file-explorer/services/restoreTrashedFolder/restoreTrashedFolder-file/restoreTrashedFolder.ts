/**
 * @packageDocumentation
 * Restores a soft-deleted folder:
 * recreates its subtree, writes back the access rules of the folder and of
 * everything in it, replays its catalog snapshot, then removes the trash
 * copy via {@link deleteResource}.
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
 * container the Pod or the app needs. The catalog a tombstone names is
 * not used at all: the restored rows go to the signed-in user's own
 * catalog, which the caller passes in.
 *
 * The restore never writes over or into what another client wrote: every
 * container and document of the folder is created with `If-None-Match: *`,
 * the folder itself included. If something took the place after the
 * check, the restore stops with "occupied" and describes what is there
 * now. A failed restore removes only what it wrote itself, and of that
 * only what still holds the bytes it wrote.
 */

import { findCatalogEntry } from "@/infrastructure/solid/catalogLookup";
import { listContainerChildren } from "@/infrastructure/solid/containerListing";
import { ResourceExistsError, type ResourceVersion } from "@/infrastructure/solid/preconditions";
import { copyContainerTree, versionOfOwnCopy } from "@/infrastructure/solid/resourceCopy";
import {
  getAclSnapshotUri,
  getNestedAclSnapshotRelativePath,
  getTombstoneUri,
  getTrashCatalogUri,
  getTrashFolderPayloadContainerUri,
  getTrashNestedAclSnapshotUri,
  getTrashNestedAclSnapshotsContainerUri,
  isNestedAclSnapshotsSubcontainer,
} from "@/infrastructure/solid/trashPaths";
import { readTrashCatalogSnapshot, writeCatalogEntry, type TrashCatalogSnapshot } from "@/infrastructure/solid/catalogSnapshot";
import { readTombstone, type Tombstone } from "@/infrastructure/solid/tombstone";
import { discoverAclUri } from "@/infrastructure/wac/aclManager";
import { restoreAclOrKeepPrivate, writeOwnerOnlyAcl } from "@/infrastructure/wac/aclSnapshot";
import { notifyCatalogChanged } from "@/shared/hooks/useCatalogVersion";
import { notifyAclChanged } from "@/shared/hooks/useAclVersion";
import { CATALOG_ENTRY_NOT_REMOVED, deleteResource } from "@/features/file-explorer/services/deleteResource";
import { resolveKeepBothLocation } from "@/features/file-explorer/services/keepBothLocation";
import {
  NOT_A_TRASH_ENTRY,
  RESTORE_TARGET_PROBLEMS,
  findRestoreTargetProblem,
  isTrashEntryContainer,
} from "@/features/file-explorer/services/resourceBoundaries";
import type { RestoreTargetProblem } from "@/features/file-explorer/services/resourceBoundaries";
import { softDeleteFolder } from "@/features/file-explorer/services/softDeleteFolder";
import type {
  RestoreConflict,
  RestoreConflictVersion,
  RestoreFailureNotes,
  RestoreResolution,
} from "@/features/file-explorer/services/restoreTrashedFile";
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
  /** The signed-in user's catalog: the restored rows go there, and its folder counts as protected. The catalog a tombstone names is not used. */
  catalogUri: string;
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
 * On success, `aclRestored` is true when the trash entry kept at least one
 * access rule (of the folder or of anything in it) and every one of them
 * was written back. `accessRulesNotRestored` is present when some were
 * not: it names, at the restored location, the folder and the items
 * inside it that are now under the access they inherit instead of their
 * own rule. `catalogSnapshotDamaged` is present when part of the saved
 * catalog rows could not be read: the folder is back with the rows that
 * could, and the files of the others are back without their titles and
 * descriptions. `catalogSnapshotNotACatalog` is present instead when the
 * saved rows are not a catalog at all: every file is back without them.
 * `restoredBesideReservedPlace` is present when the folder came back next
 * to its old place, because that place belongs to the Pod and was free.
 *
 * @public
 */
export type RestoreTrashedFolderResult =
  | {
      ok: true;
      restoredContainerUri: string;
      aclRestored: boolean;
      accessRulesNotRestored?: string[];
      catalogSnapshotDamaged?: true;
      catalogSnapshotNotACatalog?: true;
      restoredBesideReservedPlace?: true;
    }
  | ({ ok: false; reason: "occupied"; conflict: RestoreConflict } & RestoreFailureNotes)
  | ({ ok: false; reason: "missing-tombstone" | "failed"; detail?: string; targetProblem?: RestoreTargetProblem } & RestoreFailureNotes);

/**
 * A resource that a restore wrote, with the trash resource it is a copy of.
 *
 * @internal
 */
interface RestoreWrite {
  uri: string;
  sourceUri: string;
}

/**
 * Removes what a failed restore wrote, and nothing else, leaving the
 * trash item intact so the restore can be retried.
 *
 * @remarks
 * Nothing is removed unless the restore created the folder itself. Then
 * `deleteResource` with `onlyCopied` removes what the restore wrote: each
 * document only while it still holds the bytes the restore wrote, and
 * only as that version, and nothing more of a container that holds
 * something else. Another client's writes stay, and so does what holds
 * them. An access rule goes only with its resource, so what stays keeps
 * the rule the restore wrote for it, or the owner-only rule of the
 * folder.
 *
 * @returns Whether everything the restore wrote is gone.
 *
 * `catalogUri`/`metadataUri` matter here: if the snapshot replay failed
 * partway through, some entries already landed in the main catalog.
 * `deleteResource` strips those as it deletes the subtree, the same
 * cleanup a normal folder delete does. Skip them and a failed restore
 * leaves ghost catalog rows behind.
 *
 * @internal
 */
async function rollbackRestoredCopy(
  targetContainerUri: string,
  writes: readonly RestoreWrite[],
  catalogUri: string,
  fetch: FetchFn,
): Promise<boolean> {
  if (writes[0]?.uri !== targetContainerUri) return true;
  const versions = new Map<string, ResourceVersion>();
  for (const { uri, sourceUri } of writes) {
    if (uri.endsWith("/")) continue;
    const version = await versionOfOwnCopy(sourceUri, uri, fetch);
    if (version) versions.set(uri, version);
  }
  const uris = new Set(writes.map(({ uri }) => uri).filter((uri) => uri.endsWith("/") || versions.has(uri)));
  return deleteResource({
    containerUri: targetContainerUri,
    catalogUri,
    metadataUri: targetContainerUri,
    fetch,
    onlyCopied: { uris, versions },
  }).then(
    // A catalog row left behind names a folder that is gone: nothing of the restore is left there.
    (result) => result.ok || result.reason === CATALOG_ENTRY_NOT_REMOVED,
    () => false,
  );
}

/**
 * Removes the owner-only rule that a folder got while it was restored
 * from a folder that had no rule of its own, so that it is again under
 * the rule of the folder above, as before it was deleted.
 *
 * @returns Whether the rule is gone.
 * @internal
 */
async function removeRestoringRule(containerUri: string, fetch: FetchFn): Promise<boolean> {
  try {
    const response = await fetch(await discoverAclUri(containerUri, fetch), { method: "DELETE" });
    return response.ok || response.status === 404 || response.status === 410;
  } catch {
    return false;
  }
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
 * @returns Null when the folder was moved; otherwise the failed result,
 * which says whether all or part of the folder is in the Recycle Bin
 * already.
 * @internal
 */
async function replaceOccupant(
  tombstone: Tombstone,
  catalogUri: string,
  storageRootUri: string,
  ownerWebId: string,
  fetch: FetchFn,
): Promise<RestoreTrashedFolderResult | null> {
  const result = await softDeleteFolder({
    containerUri: tombstone.originalContainerUri,
    storageRootUri,
    catalogUri,
    ownerWebId,
    fetch,
  });
  if (result.ok) return null;
  const moved: RestoreFailureNotes =
    result.reason === CATALOG_ENTRY_NOT_REMOVED
      ? { occupantMovedToTrash: true }
      : result.partlyMoved
        ? { occupantPartlyMovedToTrash: true }
        : {};
  return { ok: false, reason: "failed", detail: `Could not move the folder in the way to the Recycle Bin: ${result.reason}`, ...moved };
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
 * Lists the paths, relative to the trashed folder, of every resource
 * inside it whose own access rule the trash entry keeps under
 * `acl-snapshots/` (see `getTrashNestedAclSnapshotUri`).
 *
 * @remarks
 * An entry without that container keeps none: it was written before such
 * rules were kept, or by another client. Every other failed listing
 * throws, and so does a listing that names a child outside its container:
 * a restore that went on without a rule would leave the resource under
 * the folder's rule, which may admit people the resource did not. A
 * document that is not a snapshot is ignored, and so is a container whose
 * path has a `.` or `..` segment, which a request would resolve to
 * another place.
 *
 * @internal
 */
async function listSavedNestedRules(trashItemContainerUri: string, fetch: FetchFn): Promise<string[]> {
  const rootUri = getTrashNestedAclSnapshotsContainerUri(trashItemContainerUri);
  const relativePaths: string[] = [];
  const visited = new Set([rootUri]);
  const pending = [rootUri];
  for (let containerUri = pending.shift(); containerUri !== undefined; containerUri = pending.shift()) {
    const children = await listContainerChildren(containerUri, fetch, { missingAsEmpty: containerUri === rootUri });
    for (const childUri of children) {
      if (!childUri.startsWith(containerUri) || childUri === containerUri) {
        throw new Error(`${containerUri} lists a child (${childUri}) that isn't nested under it`);
      }
      if (!childUri.endsWith("/")) {
        const relativePath = getNestedAclSnapshotRelativePath(trashItemContainerUri, childUri);
        if (relativePath !== null) relativePaths.push(relativePath);
      } else if (isNestedAclSnapshotsSubcontainer(trashItemContainerUri, childUri) && !visited.has(childUri)) {
        visited.add(childUri);
        pending.push(childUri);
      }
    }
  }
  return relativePaths;
}

/**
 * Writes the saved access rule of every resource in `relativePaths` back
 * to the same resource below `targetContainerUri`, each as
 * `restoreAclOrKeepPrivate` decides: the saved rule, or a rule that admits
 * only the owner.
 *
 * The deepest resources go first, so that no resource is ever under the
 * rule of a folder in it before its own rule is in place.
 *
 * @returns The target URIs whose saved rule was not written, so that only
 * the owner has access to them now, in the order of `relativePaths`. The
 * restore names them in its result.
 * @throws When a rule cannot be read or written: the restore rolls back,
 * so that its trash entry keeps the saved rules.
 *
 * @internal
 */
async function restoreNestedRules(
  trashItemContainerUri: string,
  relativePaths: readonly string[],
  locations: { originalContainerUri: string; targetContainerUri: string },
  ownerWebId: string | undefined,
  fetch: FetchFn,
): Promise<string[]> {
  const notRestored = new Set<string>();
  const deepestFirst = [...relativePaths].sort((a, b) => b.length - a.length);
  for (const relativePath of deepestFirst) {
    const targetResourceUri = `${locations.targetContainerUri}${relativePath}`;
    const restored = await restoreAclOrKeepPrivate({
      snapshotUri: getTrashNestedAclSnapshotUri(trashItemContainerUri, relativePath),
      originalResourceUri: `${locations.originalContainerUri}${relativePath}`,
      targetResourceUri,
      ownerWebId,
      fetch,
    });
    notifyAclChanged(targetResourceUri);
    if (!restored) notRestored.add(targetResourceUri);
  }
  return relativePaths.map((path) => `${locations.targetContainerUri}${path}`).filter((uri) => notRestored.has(uri));
}

/**
 * Restores a soft-deleted folder, to its exact original location by
 * default.
 *
 * @public
 */
export async function restoreTrashedFolder(args: RestoreTrashedFolderArgs): Promise<RestoreTrashedFolderResult> {
  const { trashItemContainerUri, storageRootUri, catalogUri, ownerWebId, fetch, resolution, trashedModified } = args;
  const refused = (detail: string): RestoreTrashedFolderResult => ({ ok: false, reason: "failed", detail });
  const refusedTarget = (targetProblem: RestoreTargetProblem): RestoreTrashedFolderResult =>
    ({ ok: false, reason: "failed", detail: RESTORE_TARGET_PROBLEMS[targetProblem], targetProblem });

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
  // or inside the Recycle Bin is refused at once. For a container the Pod
  // or the app needs, the restore picks a location next to it: always when
  // the place is free, and through "keep both" when it is occupied. That
  // keeps a folder restorable that was moved to the Recycle Bin before
  // such folders were protected.
  const targetContext = { storageRootUri, webId: ownerWebId, catalogUri };
  const originalProblem = findRestoreTargetProblem(tombstone.originalContainerUri, targetContext);
  if (originalProblem && originalProblem !== "protected") return refusedTarget(originalProblem);

  let targetContainerUri = tombstone.originalContainerUri;
  let occupantMovedToTrash = false;
  let besideReservedPlace: boolean;
  let snapshot: TrashCatalogSnapshot;
  let savedNestedRules: string[];

  try {
    const isOccupied = await isContainerOccupied(tombstone.originalContainerUri, fetch);
    besideReservedPlace = originalProblem === "protected" && !isOccupied;
    if ((isOccupied && resolution === "keepBoth") || besideReservedPlace) {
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
      const current = await describeOccupant(catalogUri, tombstone.originalContainerUri, fetch);
      return { ok: false, reason: "occupied", conflict: { current, trashed: { modified: trashedModified || undefined } } };
    }

    // Before the first write: the place the restore is about to write to.
    const targetProblem = findRestoreTargetProblem(targetContainerUri, targetContext);
    if (targetProblem) return refusedTarget(targetProblem);

    // Also before the first write: what the entry keeps besides the
    // payload. The restore deletes the entry when it is done, so rows or
    // rules it could not read would be lost; it stops instead. A snapshot
    // of which part is not valid Turtle will never read better, so its
    // readable rows are restored and the result says that the rest are not.
    snapshot = await readTrashCatalogSnapshot(trashItemContainerUri, fetch);
    savedNestedRules = await listSavedNestedRules(trashItemContainerUri, fetch);

    if (isOccupied && resolution === "replace") {
      if (!ownerWebId) return refused("Not logged in");
      const notMoved = await replaceOccupant(tombstone, catalogUri, storageRootUri, ownerWebId, fetch);
      if (notMoved) return notMoved;
      occupantMovedToTrash = true;
    }
  } catch (error) {
    return { ok: false, reason: "failed", detail: error instanceof Error ? error.message : "Unknown error" };
  }

  const { originalContainerUri } = tombstone;
  const accessRulesNotRestored: string[] = [];
  // Recorded before each write, since a write that failed half-way may
  // still have created the resource; not when the server said that
  // something is there, which is not this restore's.
  const writes: RestoreWrite[] = [];
  const hadSavedRules = tombstone.hasAclSnapshot || savedNestedRules.length > 0;
  try {
    await copyContainerTree(getTrashFolderPayloadContainerUri(trashItemContainerUri), targetContainerUri, fetch, {
      createOnly: true,
      onWrite: (uri, sourceUri) => writes.push({ uri, sourceUri }),
      // A folder with saved rules is private to its owner until they are
      // back, so that nothing in it is under the rule of the folder above.
      // The rules saved in the trash entry are written after the copy, and
      // the folder's own one last. A server that announces no rule for the
      // folder stops the restore here, before anything is copied into it:
      // the saved rules could not be written back either.
      onContainer: async (uri) => {
        if (uri === targetContainerUri && hadSavedRules) await writeOwnerOnlyAcl(uri, ownerWebId, fetch);
      },
    }).catch((error: unknown) => {
      if (error instanceof ResourceExistsError) writes.pop();
      throw error;
    });

    // The rules inside the folder go first, deepest first, and the
    // folder's own rule last: a resource with a rule of its own is never
    // under the rule of a folder around it.
    const nestedNotRestored = await restoreNestedRules(
      trashItemContainerUri,
      savedNestedRules,
      { originalContainerUri, targetContainerUri },
      ownerWebId,
      fetch,
    );

    if (tombstone.hasAclSnapshot) {
      // The saved rule, or a rule that admits only the owner: the folder's
      // parent may admit more people. A failure rolls the restore back.
      const folderRuleRestored = await restoreAclOrKeepPrivate({
        snapshotUri: getAclSnapshotUri(trashItemContainerUri),
        originalResourceUri: originalContainerUri,
        targetResourceUri: targetContainerUri,
        ownerWebId,
        fetch,
      });
      if (!folderRuleRestored) accessRulesNotRestored.push(targetContainerUri);
    } else if (hadSavedRules && !(await removeRestoringRule(targetContainerUri, fetch))) {
      // The folder had no rule of its own; it stays private to its owner instead.
      accessRulesNotRestored.push(targetContainerUri);
    }
    accessRulesNotRestored.push(...nestedNotRestored);

    for (const entry of snapshot.entries) {
      const target = targetContainerUri === originalContainerUri
        ? entry
        : {
            ...entry,
            uri: rebase(entry.uri, originalContainerUri, targetContainerUri),
            parentUri: entry.parentUri ? rebase(entry.parentUri, originalContainerUri, targetContainerUri) : entry.parentUri,
            accessURL: entry.accessURL ? rebase(entry.accessURL, originalContainerUri, targetContainerUri) : entry.accessURL,
          };
      await writeCatalogEntry(catalogUri, target, fetch);
    }
  } catch (error) {
    const allRemoved = await rollbackRestoredCopy(targetContainerUri, writes, catalogUri, fetch);
    const notes: RestoreFailureNotes = {
      ...(occupantMovedToTrash && { occupantMovedToTrash: true }),
      ...(!allRemoved && { restoredCopiesLeft: true as const }),
    };
    const current = error instanceof ResourceExistsError
      ? await describeOccupant(catalogUri, targetContainerUri, fetch).catch(() => null)
      : null;
    if (current) {
      // Another client wrote to the place after the check: ask again, with what is there now.
      return { ok: false, reason: "occupied", conflict: { current, trashed: { modified: trashedModified || undefined } }, ...notes };
    }
    return { ok: false, reason: "failed", detail: error instanceof Error ? error.message : "Unknown error", ...notes };
  }

  // Best-effort: the original is already restored, so a failed cleanup here
  // just leaves a stale trash entry.
  await deleteResource({
    containerUri: trashItemContainerUri,
    fetch,
    catalogUri: getTrashCatalogUri(storageRootUri),
    metadataUri: trashItemContainerUri,
  });

  notifyCatalogChanged(catalogUri);
  notifyAclChanged(targetContainerUri);

  return {
    ok: true,
    restoredContainerUri: targetContainerUri,
    aclRestored: hadSavedRules && accessRulesNotRestored.length === 0,
    ...(accessRulesNotRestored.length > 0 && { accessRulesNotRestored }),
    ...(snapshot.damaged && { catalogSnapshotDamaged: true as const }),
    ...(snapshot.notACatalog && { catalogSnapshotNotACatalog: true as const }),
    ...(besideReservedPlace && { restoredBesideReservedPlace: true as const }),
  };
}
