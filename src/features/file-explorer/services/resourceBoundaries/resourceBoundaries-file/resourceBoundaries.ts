/**
 * @packageDocumentation
 * Boundary checks for Recycle Bin operations.
 *
 * A trash entry's tombstone, the rows of the trash catalog, and the rows
 * of the main catalog are data on the Pod: another client, or a damaged
 * document, can make them name any URL. Before such a value decides where
 * something is written or deleted, it is checked here: a trash entry must
 * be a container directly below `trash/`, a restore may only write below
 * the storage root, outside the Recycle Bin, and not into a container the
 * Pod or the app needs, and a file's binary must lie directly in the
 * file's own container.
 */

import { CATALOG_TOMBSTONE_LOG_FILENAME, DEFAULT_CATALOG_FILENAME, INDEX_FILE } from "@/config";
import { listContainerChildren } from "@/infrastructure/solid/containerListing";
import { createContainerIfAbsent } from "@/infrastructure/solid/resourceCopy";
import { getTrashContainerUri } from "@/infrastructure/solid/trashPaths";
import type { FetchFn } from "@/types/solid";
import { podSystemResourceAt, podSystemResourceContaining } from "@/infrastructure/solid/podSystemResources";
import { segmentsBelowStorage } from "@/infrastructure/solid/storageScope";
import { findDeleteProtection, toComparableUri } from "@/features/file-explorer/services/deleteProtection";
import type { DeleteProtectionContext } from "@/features/file-explorer/services/deleteProtection";

/**
 * Why a restore must not write to a location.
 *
 * @public
 */
export type RestoreTargetProblem = "outsideStorage" | "insideTrash" | "protected";

/**
 * What a restore has to know to check its target. The storage root is
 * required here: without it no location can be told to lie inside it.
 *
 * @public
 */
export type RestoreTargetContext = DeleteProtectionContext & { storageRootUri: string };

/**
 * The failure detail a restore returns per {@link RestoreTargetProblem}.
 *
 * @public
 */
export const RESTORE_TARGET_PROBLEMS: Readonly<Record<RestoreTargetProblem, string>> = {
  outsideStorage: "The Recycle Bin entry names a location outside this Pod storage, so nothing is restored there.",
  insideTrash: "The Recycle Bin entry names a location inside the Recycle Bin, so nothing is restored there.",
  protected: "The Recycle Bin entry names a folder that the Pod or the app needs, so nothing is restored into it.",
};

/**
 * The failure reason when something that is not a trash entry is handed
 * to a restore or a purge.
 *
 * @public
 */
export const NOT_A_TRASH_ENTRY = "This is not an entry of the Recycle Bin, so it was left alone.";

/**
 * The failure reason when a container that holds more than one file is
 * handed to a permanent delete that was meant for one file.
 *
 * @public
 */
export const HOLDS_MORE_THAN_ONE_FILE =
  "This holds more than one file, so it was not deleted as a file. Move it to the Recycle bin instead.";

/**
 * The failure reason when `trash/` at the storage root contains
 * something other than the Recycle Bin, such as a user's file or folder.
 *
 * @public
 */
export const TRASH_NOT_RECYCLE_BIN =
  "There is a folder named trash at the top of your Pod that is not the Recycle bin, so nothing was moved.";

/**
 * Explains why a move was not performed: the Recycle Bin at the storage
 * root could not be read or created.
 *
 * @public
 */
export const RECYCLE_BIN_UNAVAILABLE = "The Recycle Bin could not be read or created, so nothing was moved.";

/**
 * Describes the result of checking the Recycle Bin:
 * - `ready`: the Recycle Bin is available for writing.
 * - `notRecycleBin`: `trash/` holds something else, such as the user's own files, so it is not the Recycle Bin.
 * - `unavailable`: the Recycle Bin could not be read or created.
 *
 * @public
 */
export type RecycleBinCheck = "ready" | "notRecycleBin" | "unavailable";

/**
 * Maps each Recycle Bin check failure to the reason the move returns. The
 * UI shows its own translated text for that reason. The `ready` state has
 * no refusal reason.
 *
 * @public
 */
export const RECYCLE_BIN_REFUSALS: Readonly<Record<Exclude<RecycleBinCheck, "ready">, string>> = {
  notRecycleBin: TRASH_NOT_RECYCLE_BIN,
  unavailable: RECYCLE_BIN_UNAVAILABLE,
};

/** Document names the Recycle Bin stores alongside its entries. @internal */
const RECYCLE_BIN_DOCUMENTS = new Set([DEFAULT_CATALOG_FILENAME, CATALOG_TOMBSTONE_LOG_FILENAME]);
/** Suffixes of access rule and description files that a server may list. @internal */
const AUXILIARY_SUFFIXES = [".acl", ".meta"];
/** UUID format used for entry names by both Solid.Drive and Solid.Sync. @internal */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** @internal */
function asContainer(uri: string): string {
  return uri.endsWith("/") ? uri : `${uri}/`;
}

/**
 * True when both URIs name the same resource, whatever their spelling
 * (percent-encoding, host case, dot segments).
 *
 * @public
 */
export function isSameResource(first: string, second: string): boolean {
  const comparable = toComparableUri(first);
  return comparable !== null && comparable === toComparableUri(second);
}

/**
 * True when `resourceUri` lies directly in `containerUri`: one path
 * segment below it, as a file or as a container. The container itself,
 * anything deeper, and anything elsewhere are not direct children, so a
 * name such as `../other/file` cannot lead out of the container.
 *
 * @public
 */
export function isDirectChildOf(resourceUri: string, containerUri: string): boolean {
  const resource = toComparableUri(resourceUri);
  const container = toComparableUri(asContainer(containerUri));
  if (resource === null || container === null || !resource.startsWith(container)) return false;
  const name = resource.slice(container.length).replace(/\/$/, "");
  return name !== "" && !name.includes("/");
}

/**
 * True when what a container lists is at most one file and its
 * `index.ttl`: no second file and no nested container. Anything more
 * makes it a folder, however it is shown, and deleting it as one file
 * would destroy the rest.
 *
 * @param containerUri - The container that was listed
 * @param children - The URIs its listing names
 *
 * @public
 */
export function holdsAtMostOneFile(containerUri: string, children: string[]): boolean {
  const indexUri = `${asContainer(containerUri)}${INDEX_FILE}`;
  const others = children.filter((child) => !isSameResource(child, indexUri));
  return others.length <= 1 && !others.some((child) => child.endsWith("/"));
}

/**
 * True when `containerUri` is an entry of the Recycle Bin: a container
 * directly below `trash/` at the storage root. A restore reads only from
 * such a container and removes only such a container afterwards; a purge
 * deletes nothing else.
 *
 * @public
 */
export function isTrashEntryContainer(containerUri: string, storageRootUri: string): boolean {
  return containerUri.endsWith("/") && isDirectChildOf(containerUri, getTrashContainerUri(asContainer(storageRootUri)));
}

/**
 * Tells whether a restore may write to `targetContainerUri`, and if not,
 * why. The target must lie below the storage root and outside the Recycle
 * Bin, and must not be a container the Pod or the app needs (see
 * `deleteProtection` and `podSystemResources`): a restore creates the
 * container, writes into it, may write its access rule, and removes what
 * it wrote when it fails. An empty inbox, for example, would otherwise
 * lose the access rule that lets others send to it.
 *
 * @returns The problem, or null when the restore may write there.
 *
 * @public
 */
export function findRestoreTargetProblem(targetContainerUri: string, context: RestoreTargetContext): RestoreTargetProblem | null {
  const storageRootUri = asContainer(context.storageRootUri);
  const target = toComparableUri(asContainer(targetContainerUri));
  const root = toComparableUri(storageRootUri);
  const namesBelowRoot = segmentsBelowStorage(asContainer(targetContainerUri), storageRootUri);
  if (target === null || root === null || !target.startsWith(root) || namesBelowRoot === undefined) return "outsideStorage";
  // The storage root itself, also when written `root//`, which a server on a disk reads the same way.
  if (namesBelowRoot.every((name) => name === "")) return "protected";
  const isPodSystemResource = podSystemResourceAt(targetContainerUri, context) !== null;
  // Protected, not inside the bin, so an older user folder named `Trash` comes back next to it.
  if (!isPodSystemResource && podSystemResourceContaining(targetContainerUri, context) === "trash") return "insideTrash";
  return isPodSystemResource || findDeleteProtection(targetContainerUri, context) ? "protected" : null;
}

/**
 * Checks whether the contents of `trash/` match the Recycle Bin layout.
 * It accepts an empty folder or one containing only the catalog, the
 * catalog's deletion log, access rule and description files, and entries.
 * An entry must be a folder directly inside `trash/` whose name is a
 * UUID: Solid.Drive and Solid.Sync name every entry so.
 *
 * @remarks
 * A user file uploaded as `trash` is stored as `trash/trash` and
 * `trash/index.ttl`. A user folder named `trash` holds the user's own
 * files and folders. Neither passes, also not after an older version of
 * Solid.Drive wrote a catalog and an entry into such a folder.
 *
 * @param trashContainerUri - The URI of the listed `trash/` container.
 * @param children - The URIs its listing names.
 * @returns True when `trash/` is the Recycle Bin.
 *
 * @public
 */
export function isRecycleBinListing(trashContainerUri: string, children: readonly string[]): boolean {
  const trash = asContainer(trashContainerUri);
  return children.every((child) => {
    if (!isDirectChildOf(child, trash)) return false;
    const name = decodedLastSegment(child);
    if (child.endsWith("/")) return UUID.test(name);
    return RECYCLE_BIN_DOCUMENTS.has(name) || AUXILIARY_SUFFIXES.some((suffix) => name.endsWith(suffix));
  });
}

/**
 * Makes sure that `trash/` at the storage root is the Recycle Bin before
 * anything is moved into it. Creates `trash/` if it does not exist,
 * or checks its contents if it does.
 *
 * @remarks
 * If `trash/` contains something else, such as a user's file or folder,
 * it is left unchanged and the result is `notRecycleBin`. This prevents
 * trashed items from being mixed with the user's own data. If `trash/`
 * cannot be read or created, the result is `unavailable`: nothing may be
 * moved then either.
 * If another client creates `trash/` between the check and the write,
 * its contents are checked again.
 *
 * @public
 */
export async function ensureRecycleBin(storageRootUri: string, fetch: FetchFn): Promise<RecycleBinCheck> {
  const trash = getTrashContainerUri(asContainer(storageRootUri));
  try {
    const children = await listContainerChildren(trash, fetch, { missingAsEmpty: true });
    if (!isRecycleBinListing(trash, children)) return "notRecycleBin";
    if (children.length > 0 || (await createContainerIfAbsent(trash, fetch))) return "ready";
    return isRecycleBinListing(trash, await listContainerChildren(trash, fetch)) ? "ready" : "notRecycleBin";
  } catch {
    return "unavailable";
  }
}

/**
 * The decoded last path segment of `uri`, or the raw segment when it
 * cannot be decoded. Call it only for a URI that `isDirectChildOf`
 * accepted: that URI is known to parse.
 *
 * @internal
 */
function decodedLastSegment(uri: string): string {
  const path = new URL(uri).pathname.replace(/\/$/, "");
  const encoded = path.slice(path.lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(encoded);
  } catch {
    return encoded;
  }
}
