/**
 * @packageDocumentation
 * Restores a soft-deleted file to its original location by recreating
 * its payload, metadata, catalog entry, and saved access rule.
 * The trash copy is removed through {@link deleteResource} after a
 * successful restore.
 *
 * When something already lives at that location, the restore stops and
 * describes both versions instead of guessing. A caller can then ask
 * again with a resolution: move the current file to the Recycle Bin and
 * take its place, or keep both under a new name.
 *
 * The tombstone and the trash catalog row are data on the Pod, so what
 * they name is checked before it is used (see `resourceBoundaries`), and
 * the catalog a tombstone names is not used at all: the restored row goes
 * to the signed-in user's own catalog, which the caller passes in. The
 * entry must be a container directly below `trash/`, the target must lie
 * below the storage root, outside the Recycle Bin, and must not be a
 * container the Pod or the app needs, and the binary must lie directly in
 * the target container. A container that already holds something counts
 * as occupied.
 *
 * The restore never writes over what another client wrote: the binary and
 * `index.ttl` are created with `If-None-Match: *`. If something took the
 * place after the check, the restore stops with "occupied" and describes
 * what is there now. A failed restore removes only what it wrote itself,
 * and of that only what still holds the bytes it wrote.
 */

import { CONTENT_TYPES, DEFAULT_FILE_TYPE_URI, INDEX_FILE } from "@/config";
import { appendToCatalog, resourceFileName } from "@/infrastructure/solid/catalog";
import { findCatalogEntry } from "@/infrastructure/solid/catalogLookup";
import { listContainerChildren } from "@/infrastructure/solid/containerListing";
import { ResourceExistsError, deleteIfUnchanged, type ResourceVersion } from "@/infrastructure/solid/preconditions";
import { copyResource, createContainerIfAbsent, ownCopyState } from "@/infrastructure/solid/resourceCopy";
import { childResourceUri, whyNameCannotBeStored } from "@/infrastructure/solid/resourceName";
import { getAclSnapshotUri, getTombstoneUri, getTrashCatalogUri, getTrashPayloadUri } from "@/infrastructure/solid/trashPaths";
import { readTombstone, type Tombstone } from "@/infrastructure/solid/tombstone";
import { discoverAclUri, readAclDocument, writeAclDocument } from "@/infrastructure/wac/aclManager";
import { restoreAclOrKeepPrivate } from "@/infrastructure/wac/aclSnapshot";
import { notifyCatalogChanged } from "@/shared/hooks/useCatalogVersion";
import { notifyAclChanged } from "@/shared/hooks/useAclVersion";
import { CATALOG_ENTRY_NOT_REMOVED, deleteResource } from "@/features/file-explorer/services/deleteResource";
import { resolveKeepBothLocation } from "@/features/file-explorer/services/keepBothLocation";
import {
  NOT_A_TRASH_ENTRY,
  RESTORE_TARGET_PROBLEMS,
  findRestoreTargetProblem,
  isDirectChildOf,
  isTrashEntryContainer,
} from "@/features/file-explorer/services/resourceBoundaries";
import type { RestoreTargetProblem } from "@/features/file-explorer/services/resourceBoundaries";
import { softDeleteFile } from "@/features/file-explorer/services/softDeleteFile";
import type { CatalogEntry } from "@/types/catalog";
import type { FetchFn } from "@/types/solid";
import type { SharedEntry } from "@/types/sharing";

/**
 * How to proceed when a restore finds its original location already
 * occupied.
 *
 * @public
 */
export type RestoreResolution = "replace" | "keepBoth";

/**
 * One version's size and modification time, for comparing the file being
 * restored against whatever currently occupies its spot. Either field is
 * missing when that detail couldn't be read.
 *
 * @public
 */
export interface RestoreConflictVersion {
  modified?: string;
  byteSize?: number;
}

/**
 * Both sides of a restore conflict, for a caller to show the person
 * choosing between them.
 *
 * @public
 */
export interface RestoreConflict {
  current: RestoreConflictVersion;
  trashed: RestoreConflictVersion;
}

/**
 * Arguments for {@link restoreTrashedFile}.
 *
 * @public
 */
export interface RestoreTrashedFileArgs {
  // Container holding the trashed item.
  trashItemContainerUri: string;
  // Pod storage root containing the trash catalog.
  storageRootUri: string;
  // Catalog entry for the trashed item.
  entry: SharedEntry;
  // WebID of the signed-in user: the publisher of the restored catalog row, and the agent who must keep control when the saved ACL is restored.
  ownerWebId: string;
  /** The signed-in user's catalog: the restored row goes there, and its folder counts as protected. The catalog a tombstone names is not used. */
  catalogUri: string;
  /** Authenticated Solid fetch. */
  fetch: FetchFn;
  /** How to proceed if the original location turns out to be occupied. Omit to stop and report the conflict instead. */
  resolution?: RestoreResolution;
}

/**
 * What a failed restore also changed, for the caller to tell the user.
 *
 * @public
 */
export interface RestoreFailureNotes {
  /** A "replace" moved the item that was in the way to the Recycle Bin, and that move is not undone. */
  occupantMovedToTrash?: boolean;
  /**
   * A "replace" moved only part of the item that was in the way to the
   * Recycle Bin: another client changed it meanwhile, or a step failed.
   * The Recycle Bin holds a copy of the whole item; what was not moved is
   * still in place.
   */
  occupantPartlyMovedToTrash?: true;
  /**
   * A copy of the restore's own is, or may be, still at the place: the
   * rollback could not remove it, because another client wrote to the
   * same place or a step failed. It keeps the rule the restore wrote for
   * it, and the trash entry is intact.
   */
  restoredCopiesLeft?: true;
}

/**
 * Result envelope. A failure carries {@link RestoreFailureNotes}: for
 * example `occupantMovedToTrash` when a "replace" already moved the file
 * that was in the way; that move isn't undone, so the failure leaves it
 * sitting in the Recycle Bin rather than back where it was. "occupied"
 * can carry them too: another client then wrote to the place after the
 * check. `restoredBesideReservedPlace` says the item came back next to its
 * old place, because that place belongs to the Pod and was free.
 *
 * @public
 */
export type RestoreTrashedFileResult =
  | { ok: true; restoredContainerUri: string; aclRestored: boolean; restoredBesideReservedPlace?: true }
  | ({ ok: false; reason: "occupied"; conflict: RestoreConflict } & RestoreFailureNotes)
  | ({ ok: false; reason: "missing-tombstone" | "failed"; detail?: string; targetProblem?: RestoreTargetProblem } & RestoreFailureNotes);

/**
 * What one restore has written so far, so that a rollback can remove
 * exactly that.
 *
 * @internal
 */
interface RestoreWrites {
  /** The target container, when this restore created it. Null when it existed before. */
  createdContainerUri: string | null;
  /** The resources this restore wrote into the container, with the trash resource each is a copy of, in the order written. */
  resources: Array<{ uri: string; sourceUri: string }>;
  /** The container whose access rule this restore wrote, or null. */
  aclOfContainerUri: string | null;
  /** The rule the container had before this restore wrote its own, to put back; null when it had none or this restore created it. */
  priorRule: string | null;
}

/**
 * Removes what a failed restore wrote, and nothing else, leaving the
 * trash item intact so that the restore can be retried.
 *
 * @remarks
 * A copy the restore wrote is deleted only while it still holds the bytes
 * the restore wrote, and only as that version (`deleteIfUnchanged`):
 * another client may have written over it since. The binary goes before
 * `index.ttl`. A container the restore created is deleted only if it is
 * empty then (`deleteResource` with nothing copied: anything in it stops
 * the delete); another client's data keeps it.
 *
 * A rule goes only with what it guards. While a copy of the restore's own
 * may be left (its delete was refused or its outcome is unknown, or the
 * copy cannot be read), the container keeps the rule the restore wrote,
 * which is the file's own. Once none is left, the rule goes as if the
 * restore had written nothing: a container that existed before gets its
 * own rule back, or loses the restore's rule if it had none, and so does
 * a container the restore created that another client's data keeps.
 * Otherwise that data would be under the file's rule, which may admit
 * people the data's writer did not mean to. Best-effort: a failed step is
 * skipped.
 *
 * @returns False when a copy of the restore's own may be left; true when
 * none is, whatever another client left in the container.
 * @internal
 */
async function rollbackRestoredCopy(writes: RestoreWrites, fetch: FetchFn): Promise<boolean> {
  const aclUri = writes.aclOfContainerUri ? await discoverAclUri(writes.aclOfContainerUri, fetch).catch(() => null) : null;
  let ownCopyLeft = false;
  for (const { uri, sourceUri } of writes.resources) {
    const copy = await ownCopyState(sourceUri, uri, fetch);
    if (copy.kind === "unknown") ownCopyLeft = true;
    if (copy.kind !== "own") continue;
    const outcome = await deleteIfUnchanged(uri, copy.version, fetch);
    if (outcome.kind === "kept" || outcome.kind === "uncertain") ownCopyLeft = true;
  }
  if (ownCopyLeft) return false;
  if (writes.createdContainerUri) {
    await deleteResource({ containerUri: writes.createdContainerUri, fetch, onlyCopied: NOTHING_COPIED }).catch(() => undefined);
  }
  if (!aclUri) return true;
  if (writes.priorRule !== null) await writeAclDocument(aclUri, writes.priorRule, fetch).catch(() => undefined);
  else await fetch(aclUri, { method: "DELETE" }).catch(() => undefined);
  return true;
}

/** For a delete that must remove a container only while it is empty. */
const NOTHING_COPIED = { uris: new Set<string>(), versions: new Map<string, ResourceVersion>() };

/**
 * Reads whether a resource exists. Only "not found" (404 or 410) means it
 * does not: after any other failure (401, 403, 5xx) the answer is unknown.
 *
 * @throws Error when the `HEAD` neither succeeds nor answers "not found".
 * @internal
 */
async function resourceExists(uri: string, fetch: FetchFn): Promise<boolean> {
  const response = await fetch(uri, { method: "HEAD", cache: "no-store" });
  if (response.ok) return true;
  if (response.status === 404 || response.status === 410) return false;
  throw new Error(`Could not check whether ${uri} is free: ${response.status} ${response.statusText}`);
}

/**
 * The failure details for a file name from a tombstone that cannot be restored.
 *
 * @internal
 */
const BINARY_NAME_REFUSALS = {
  leavesItsFolder: (name: string) =>
    `The Recycle Bin entry names a file ("${name}") that does not lie directly in its folder, so nothing is restored.`,
  cannotBeStored: (name: string) =>
    `The Recycle Bin entry names a file ("${name}") that cannot be stored under that name, so nothing is restored.`,
} as const;

/**
 * Returns why the file name a tombstone holds cannot be restored, or null
 * if it can. A name with a path or dot segments would leave its folder.
 *
 * @internal
 */
function binaryNameRefusal(name: string): string | null {
  const problem = whyNameCannotBeStored(name);
  if (!problem) return null;
  const leavesFolder = problem === "path-separator" || problem === "dot-segment";
  return leavesFolder ? BINARY_NAME_REFUSALS.leavesItsFolder(name) : BINARY_NAME_REFUSALS.cannotBeStored(name);
}

/**
 * What a restore finds at a location it wants to write to.
 *
 * @internal
 */
interface LocationState {
  /** Something is there that the restore must not write over or next to. */
  occupied: boolean;
  /** The container itself exists. */
  containerExists: boolean;
}

/**
 * Looks at a file's restore target. It is taken when its `index.ttl` or
 * its binary exists, or when the container holds anything at all.
 *
 * @remarks
 * Only an empty container, which a server can leave behind after a
 * delete, is still a free location. A container that holds something is
 * someone's folder: restoring into it would mix the file with that
 * content and could put the saved access rule onto the folder.
 *
 * A location that could not be checked is neither free nor occupied. The
 * restore would otherwise write over a file that is there.
 *
 * @throws Error when a check fails with anything but "not found".
 * @internal
 */
async function inspectLocation(containerUri: string, binaryName: string, fetch: FetchFn): Promise<LocationState> {
  const [indexExists, binaryExists, containerExists] = await Promise.all([
    resourceExists(`${containerUri}${INDEX_FILE}`, fetch),
    resourceExists(childResourceUri(containerUri, binaryName), fetch),
    resourceExists(containerUri, fetch),
  ]);
  if (indexExists || binaryExists) return { occupied: true, containerExists };
  if (!containerExists) return { occupied: false, containerExists };
  const children = await listContainerChildren(containerUri, fetch, { missingAsEmpty: true });
  return { occupied: children.length > 0, containerExists };
}

/**
 * Describes whatever currently occupies a restore's target location,
 * for the conflict a caller sees and for {@link replaceOccupant} to act
 * on. Prefers its catalog row; falls back to the binary's own headers
 * for something with no catalog entry at all.
 *
 * @internal
 */
async function describeOccupant(
  catalogUri: string,
  instanceUri: string,
  binaryUri: string,
  fetch: FetchFn,
): Promise<{ version: RestoreConflictVersion; occupantEntry: CatalogEntry | null }> {
  const occupantEntry = await findCatalogEntry(catalogUri, instanceUri, fetch);
  if (occupantEntry) {
    return {
      version: { modified: occupantEntry.modified || undefined, byteSize: occupantEntry.byteSize || undefined },
      occupantEntry,
    };
  }

  const binaryHead = await fetch(binaryUri, { method: "HEAD", cache: "no-store" });
  const lastModified = binaryHead.headers.get("Last-Modified");
  const contentLength = binaryHead.headers.get("Content-Length");
  return {
    version: {
      modified: lastModified ? new Date(lastModified).toISOString() : undefined,
      byteSize: contentLength ? parseInt(contentLength, 10) : undefined,
    },
    occupantEntry: null,
  };
}

/**
 * Moves whatever currently occupies the restore's target location into
 * the Recycle Bin, freeing it for the restore to proceed into.
 *
 * @returns Null when it was moved; otherwise the failed result, which
 * says whether all or part of it is in the Recycle Bin already.
 * @internal
 */
async function replaceOccupant(
  tombstone: Tombstone,
  catalogUri: string,
  occupantIndexUri: string,
  occupantBinaryUri: string,
  occupantEntry: CatalogEntry | null,
  storageRootUri: string,
  ownerWebId: string,
  fetch: FetchFn,
): Promise<RestoreTrashedFileResult | null> {
  const occupantAsSharedEntry: SharedEntry = occupantEntry
    ? {
        metadataUri: occupantEntry.uri,
        binaryUri: occupantEntry.accessURL || occupantBinaryUri,
        classUri: occupantEntry.conformsTo,
        mediaType: occupantEntry.mediaType,
        byteSize: occupantEntry.byteSize,
        title: occupantEntry.title,
        description: occupantEntry.description,
        modified: occupantEntry.modified,
        parentUri: occupantEntry.parentUri,
      }
    : {
        metadataUri: occupantIndexUri,
        binaryUri: occupantBinaryUri,
        classUri: "",
        mediaType: "",
        byteSize: 0,
        title: "",
        description: "",
        modified: "",
      };

  const result = await softDeleteFile({
    containerUri: tombstone.originalContainerUri,
    storageRootUri,
    catalogUri,
    entry: occupantAsSharedEntry,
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
  return { ok: false, reason: "failed", detail: `Could not move the file in the way to the Recycle Bin: ${result.reason}`, ...moved };
}

/**
 * Restores a soft-deleted file, to its exact original location by
 * default.
 *
 * @public
 */
export async function restoreTrashedFile(args: RestoreTrashedFileArgs): Promise<RestoreTrashedFileResult> {
  const { trashItemContainerUri, storageRootUri, entry, ownerWebId, catalogUri, fetch, resolution } = args;
  const refused = (detail: string): RestoreTrashedFileResult => ({ ok: false, reason: "failed", detail });
  const refusedTarget = (targetProblem: RestoreTargetProblem): RestoreTrashedFileResult =>
    ({ ok: false, reason: "failed", detail: RESTORE_TARGET_PROBLEMS[targetProblem], targetProblem });

  // The entry comes from a row of the trash catalog: read and remove only a real trash entry.
  if (!isTrashEntryContainer(trashItemContainerUri, storageRootUri)) return refused(NOT_A_TRASH_ENTRY);

  let tombstone: Tombstone;
  try {
    const read = await readTombstone(getTombstoneUri(trashItemContainerUri), fetch);
    if (!read || read.kind !== "file") return { ok: false, reason: "missing-tombstone" };
    tombstone = read;
  } catch (error) {
    return { ok: false, reason: "failed", detail: error instanceof Error ? error.message : "Unknown error" };
  }

  // The tombstone is data on the Pod, so where it sends the restore is
  // checked before any request goes there. A location outside the storage
  // or inside the Recycle Bin is refused at once. For a container the Pod
  // or the app needs, the restore picks a location next to it: always when
  // the place is free, and through "keep both" when it is occupied.
  const targetContext = { storageRootUri, webId: ownerWebId, catalogUri };
  const originalProblem = findRestoreTargetProblem(tombstone.originalContainerUri, targetContext);
  if (originalProblem && originalProblem !== "protected") return refusedTarget(originalProblem);
  // The tombstone keeps the readable name; every URL below encodes it the same way.
  const binaryName = tombstone.originalBinaryName;
  const nameRefusal = binaryNameRefusal(binaryName);
  if (nameRefusal) return refused(nameRefusal);
  const originalBinaryUri = childResourceUri(tombstone.originalContainerUri, binaryName);
  if (!isDirectChildOf(originalBinaryUri, tombstone.originalContainerUri)) {
    return refused(BINARY_NAME_REFUSALS.leavesItsFolder(binaryName));
  }

  let targetContainerUri = tombstone.originalContainerUri;
  let targetInstanceUri = tombstone.originalInstanceUri;
  let occupantMovedToTrash = false;
  let besideReservedPlace: boolean;

  try {
    const original = await inspectLocation(tombstone.originalContainerUri, binaryName, fetch);
    besideReservedPlace = originalProblem === "protected" && !original.occupied;

    if ((original.occupied && resolution === "keepBoth") || besideReservedPlace) {
      targetContainerUri = await resolveKeepBothLocation(
        tombstone.originalContainerUri,
        async (candidate) => {
          // A copy next to the original can itself lie outside the storage; no request goes there.
          const candidateProblem = findRestoreTargetProblem(candidate, targetContext);
          if (candidateProblem) throw new Error(RESTORE_TARGET_PROBLEMS[candidateProblem]);
          const state = await inspectLocation(candidate, binaryName, fetch);
          return state.occupied;
        },
      );
      targetInstanceUri = `${targetContainerUri}${INDEX_FILE}`;
    }

    const occupant = original.occupied && resolution !== "keepBoth"
      ? await describeOccupant(
          catalogUri,
          tombstone.originalInstanceUri,
          originalBinaryUri,
          fetch,
        )
      : null;
    if (occupant && resolution !== "replace") {
      return {
        ok: false,
        reason: "occupied",
        conflict: {
          current: occupant.version,
          trashed: { modified: entry.modified || undefined, byteSize: entry.byteSize || undefined },
        },
      };
    }

    // Before the first write: the place the restore is about to write to.
    const targetProblem = findRestoreTargetProblem(targetContainerUri, targetContext);
    if (targetProblem) return refusedTarget(targetProblem);

    if (occupant) {
      const notMoved = await replaceOccupant(
        tombstone,
        catalogUri,
        `${tombstone.originalContainerUri}${INDEX_FILE}`,
        originalBinaryUri,
        occupant.occupantEntry,
        storageRootUri,
        ownerWebId,
        fetch,
      );
      if (notMoved) return notMoved;
      occupantMovedToTrash = true;
    }
  } catch (error) {
    return {
      ok: false,
      reason: "failed",
      detail: error instanceof Error ? error.message : "Unknown error",
      ...(occupantMovedToTrash && { occupantMovedToTrash: true }),
    };
  }

  const targetIndexUri = `${targetContainerUri}${INDEX_FILE}`;
  const targetBinaryUri = childResourceUri(targetContainerUri, binaryName);
  const writes: RestoreWrites = { createdContainerUri: null, resources: [], aclOfContainerUri: null, priorRule: null };
  // Creates a copy only where nothing is, so it never writes over what
  // another client wrote since the check. Recorded before the write, since
  // a write that failed half-way may still have created the resource; not
  // when the server said that something is there, which is not this
  // restore's.
  const createCopy = async (sourceUri: string, targetUri: string, contentType: string | undefined) => {
    writes.resources.push({ uri: targetUri, sourceUri });
    try {
      await copyResource(sourceUri, targetUri, fetch, contentType, { createOnly: true });
    } catch (error) {
      if (error instanceof ResourceExistsError) writes.resources.pop();
      throw error;
    }
  };
  // Anything in the container that the restore did not write is another
  // client's: the restore writes no rule over it and nothing next to it.
  const holdsOthersData = async () => {
    const own = new Set(writes.resources.map(({ uri }) => uri));
    return (await listContainerChildren(targetContainerUri, fetch)).some((uri) => !own.has(uri));
  };
  let aclRestored = false;
  try {
    if (await createContainerIfAbsent(targetContainerUri, fetch)) {
      writes.createdContainerUri = targetContainerUri;
    } else if (await holdsOthersData()) {
      // The container was absent or empty at the check; another client wrote into it since.
      throw new ResourceExistsError(targetContainerUri);
    }

    if (tombstone.hasAclSnapshot) {
      // The rule goes first, so that the file never lies under the rule
      // of its folder, which may admit more people than its own: the
      // saved rule, or, when it cannot be written as saved, a rule that
      // admits only the owner. A failure rolls the restore back, so that
      // the trash entry keeps the saved rule. A container that existed
      // before may have a rule of its own, which this replaces: it is
      // kept, so that a rollback can put it back.
      if (!writes.createdContainerUri) {
        writes.priorRule = await readAclDocument(await discoverAclUri(targetContainerUri, fetch), fetch);
      }
      writes.aclOfContainerUri = targetContainerUri;
      aclRestored = await restoreAclOrKeepPrivate({
        snapshotUri: getAclSnapshotUri(trashItemContainerUri),
        originalResourceUri: tombstone.originalContainerUri,
        targetResourceUri: targetContainerUri,
        ownerWebId,
        fetch,
      });
      // What another client wrote into the container meanwhile would now
      // be under the restored rule: the rule is taken back instead.
      if (await holdsOthersData()) throw new ResourceExistsError(targetContainerUri);
    }

    await createCopy(getTrashPayloadUri(trashItemContainerUri), targetBinaryUri, entry.mediaType);
    await createCopy(`${trashItemContainerUri}${INDEX_FILE}`, targetIndexUri, CONTENT_TYPES.TURTLE);
    // Once more after the upload, which can take long: what another client
    // wrote next to the file meanwhile would stay under the file's rule.
    if (await holdsOthersData()) throw new ResourceExistsError(targetContainerUri);

    await appendToCatalog({
      catalogUri,
      instanceUri: targetInstanceUri,
      binaryUri: targetBinaryUri,
      classUri: entry.classUri || DEFAULT_FILE_TYPE_URI,
      parentUri: tombstone.originalParentUri,
      mediaType: entry.mediaType || CONTENT_TYPES.OCTET_STREAM,
      byteSize: entry.byteSize,
      title: entry.title || resourceFileName(targetContainerUri.replace(/\/$/, "")),
      description: entry.description,
      modified: entry.modified,
      publisherWebId: ownerWebId,
      fetch,
    });
  } catch (error) {
    const allRemoved = await rollbackRestoredCopy(writes, fetch);
    const notes: RestoreFailureNotes = {
      ...(occupantMovedToTrash && { occupantMovedToTrash: true }),
      ...(!allRemoved && { restoredCopiesLeft: true as const }),
    };
    const occupied = error instanceof ResourceExistsError
      ? await describeOccupant(catalogUri, targetIndexUri, targetBinaryUri, fetch).catch(() => null)
      : null;
    if (occupied) {
      // Another client wrote to the place after the check: ask again, with what is there now.
      return {
        ok: false,
        reason: "occupied",
        conflict: { current: occupied.version, trashed: { modified: entry.modified || undefined, byteSize: entry.byteSize || undefined } },
        ...notes,
      };
    }
    return { ok: false, reason: "failed", detail: error instanceof Error ? error.message : "Unknown error", ...notes };
  }

  // Trash cleanup is best-effort because the original resource has already been restored;
  // a failure only leaves a stale trash entry behind.
  await deleteResource({
    containerUri: trashItemContainerUri,
    fetch,
    catalogUri: getTrashCatalogUri(storageRootUri),
    metadataUri: entry.metadataUri,
  });

  notifyCatalogChanged(catalogUri);
  notifyAclChanged(targetContainerUri);

  return {
    ok: true,
    restoredContainerUri: targetContainerUri,
    aclRestored,
    ...(besideReservedPlace && { restoredBesideReservedPlace: true as const }),
  };
}
