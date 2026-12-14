/**
 * @packageDocumentation
 * URI scheme for the trash container and its per-item resources:
 * `trash/catalog.ttl` at the pod storage root, and `trash/<id>/` per
 * soft-deleted item. A trashed file holds a fixed-name `payload`,
 * `index.ttl`, `acl-snapshot.ttl`, and `tombstone.ttl`; a trashed folder
 * holds a `payload/` container mirroring its original subtree plus a
 * `catalog-snapshot.ttl` in place of the single `index.ttl`, and an
 * `acl-snapshots/` container with the access rules of the resources
 * inside it that had one of their own.
 *
 * @remarks
 * Lives at the storage root rather than under the app container: it's a
 * pod-wide recycle bin, not scoped to this one app. See the README for why
 * the payload is renamed and why the container isn't dot-prefixed.
 */

import { DEFAULT_CATALOG_FILENAME, TRASH_ACL_SNAPSHOT_FILE, TRASH_CONTAINER_NAME, TRASH_CATALOG_SNAPSHOT_FILE, TRASH_FOLDER_PAYLOAD_CONTAINER_NAME, TRASH_NESTED_ACL_SNAPSHOTS_CONTAINER_NAME, TRASH_PAYLOAD_FILE, TRASH_TOMBSTONE_FILE } from "@/config";

/**
 * Returns the trash container URI for a given pod storage root.
 *
 * @public
 */
export function getTrashContainerUri(storageRootUri: string): string {
  return `${storageRootUri}${TRASH_CONTAINER_NAME}`;
}

/**
 * Returns the trash catalog URI for a given pod storage root.
 *
 * @remarks
 * Deliberately reuses `DEFAULT_CATALOG_FILENAME` so the trash catalog can be
 * read and written with the exact same `appendToCatalog`/`removeFromCatalog`/
 * `parseCatalog` functions used for the main catalog.
 *
 * @public
 */
export function getTrashCatalogUri(storageRootUri: string): string {
  return `${getTrashContainerUri(storageRootUri)}${DEFAULT_CATALOG_FILENAME}`;
}

/**
 * Returns the container URI for a single trashed item.
 *
 * @public
 */
export function getTrashItemContainerUri(storageRootUri: string, trashItemId: string): string {
  return `${getTrashContainerUri(storageRootUri)}${trashItemId}/`;
}

/**
 * Returns the fixed-name payload URI for a trashed item's container.
 *
 * @public
 */
export function getTrashPayloadUri(trashItemContainerUri: string): string {
  return `${trashItemContainerUri}${TRASH_PAYLOAD_FILE}`;
}

/**
 * Returns the fixed-name payload container URI for a trashed folder,
 * mirroring its original subtree. The folder equivalent of
 * {@link getTrashPayloadUri}.
 *
 * @public
 */
export function getTrashFolderPayloadContainerUri(trashItemContainerUri: string): string {
  return `${trashItemContainerUri}${TRASH_FOLDER_PAYLOAD_CONTAINER_NAME}`;
}

/**
 * Returns the catalog snapshot URI for a trashed folder: a snapshot of
 * the catalog entries for the folder itself and everything it contained,
 * replayed into the original catalog on restore.
 *
 * @public
 */
export function getTrashCatalogSnapshotUri(trashItemContainerUri: string): string {
  return `${trashItemContainerUri}${TRASH_CATALOG_SNAPSHOT_FILE}`;
}

/**
 * Returns the tombstone URI for a trashed item's container.
 *
 * @public
 */
export function getTombstoneUri(trashItemContainerUri: string): string {
  return `${trashItemContainerUri}${TRASH_TOMBSTONE_FILE}`;
}

/**
 * Returns the ACL snapshot URI for a trashed item's container.
 *
 * @public
 */
export function getAclSnapshotUri(trashItemContainerUri: string): string {
  return `${trashItemContainerUri}${TRASH_ACL_SNAPSHOT_FILE}`;
}

/**
 * Returns the container of a trashed folder that holds the ACL snapshots
 * of the resources inside the folder, see {@link getTrashNestedAclSnapshotUri}.
 *
 * @public
 */
export function getTrashNestedAclSnapshotsContainerUri(trashItemContainerUri: string): string {
  return `${trashItemContainerUri}${TRASH_NESTED_ACL_SNAPSHOTS_CONTAINER_NAME}`;
}

/**
 * Returns where a trashed folder keeps the ACL snapshot of one resource
 * inside it, given the resource's path relative to the folder (a
 * container's path ends with `/`).
 *
 * @remarks
 * The snapshots mirror the folder's tree. A container's rule is the
 * document `acl-snapshot.ttl` inside the container's mirror, the same
 * name the folder's own rule has in the trash entry; any other resource's
 * rule is its own name followed by `.acl-snapshot.ttl`. The two forms
 * cannot name the same document, since only the container form has a `/`
 * right before `acl-snapshot.ttl`, and no name ends in `.acl` or `.meta`,
 * so a server never takes a snapshot for an access-control or
 * description resource of its own.
 *
 * @public
 */
export function getTrashNestedAclSnapshotUri(trashItemContainerUri: string, relativePath: string): string {
  const separator = relativePath.endsWith("/") ? "" : ".";
  return `${getTrashNestedAclSnapshotsContainerUri(trashItemContainerUri)}${relativePath}${separator}${TRASH_ACL_SNAPSHOT_FILE}`;
}

/** A path segment that a URL parser reads as `.` or `..`, also percent-encoded. */
const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i;

/** True when no segment of `path` leads to the same or the parent container. */
function staysInside(path: string): boolean {
  return !path.split("/").some((segment) => DOT_SEGMENT.test(segment));
}

/**
 * True when `containerUri` lies inside the container of a trashed
 * folder's nested ACL snapshots, on a path without a `.` or `..` segment,
 * so that a walk through the snapshots never leaves it.
 *
 * @public
 */
export function isNestedAclSnapshotsSubcontainer(trashItemContainerUri: string, containerUri: string): boolean {
  const rootUri = getTrashNestedAclSnapshotsContainerUri(trashItemContainerUri);
  if (!containerUri.endsWith("/") || !containerUri.startsWith(rootUri) || containerUri === rootUri) return false;
  const path = containerUri.slice(rootUri.length);
  return !path.startsWith("/") && staysInside(path);
}

/**
 * The inverse of {@link getTrashNestedAclSnapshotUri}: the relative path
 * of the resource whose rule `snapshotUri` holds, or `null` for a
 * document that is not such a snapshot.
 *
 * @remarks
 * A trash entry is data on the Pod, and the result is appended to the
 * folder's location to find where the rule goes. A path with a `.` or
 * `..` segment, which would lead out of the folder, is therefore not a
 * snapshot either.
 *
 * @public
 */
export function getNestedAclSnapshotRelativePath(trashItemContainerUri: string, snapshotUri: string): string | null {
  const containerUri = getTrashNestedAclSnapshotsContainerUri(trashItemContainerUri);
  if (!snapshotUri.startsWith(containerUri) || !snapshotUri.endsWith(TRASH_ACL_SNAPSHOT_FILE)) return null;
  const mirrored = snapshotUri.slice(containerUri.length, -TRASH_ACL_SNAPSHOT_FILE.length);
  // A container's form ends with "/", any other resource's with ".". The
  // folder itself (an empty path) keeps its rule in acl-snapshot.ttl of the entry.
  const relativePath = mirrored.endsWith("/") ? mirrored : mirrored.endsWith(".") ? mirrored.slice(0, -1) : "";
  if (relativePath === "" || relativePath.startsWith("/")) return null;
  if (!mirrored.endsWith("/") && relativePath.endsWith("/")) return null;
  return staysInside(relativePath) ? relativePath : null;
}
