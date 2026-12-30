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

import { INDEX_FILE } from "@/config";
import { getTrashContainerUri } from "@/infrastructure/solid/trashPaths";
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
  // A server on a disk reads `root//` as the storage root itself.
  if (namesBelowRoot.every((name) => name === "")) return "protected";
  if (podSystemResourceContaining(targetContainerUri, context) === "trash") return "insideTrash";
  const isPodSystemResource = podSystemResourceAt(targetContainerUri, context) !== null;
  return isPodSystemResource || findDeleteProtection(targetContainerUri, context) ? "protected" : null;
}
