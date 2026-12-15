/**
 * Recursively hard-deletes Solid resources. Non-empty containers are
 * cleared by deleting their descendants first, then the container itself.
 * A container whose listing cannot be read (any answer but 2xx or "not
 * found", or a body that is not valid Turtle) is not deleted: the
 * operation fails before it removes anything from that container.
 * A resource's access rule is deleted only after the resource itself is
 * gone, so a resource that stays (a container that still holds something,
 * a refused delete) keeps its own rule instead of falling under the
 * possibly wider rule of its parent.
 * When `catalogUri` is given, every descendant container's catalog entry
 * is cleaned up too, so deleting a folder doesn't leave its contents
 * orphaned in the catalog. A resource without a row is fine, since not
 * all resources are catalogued; a row that could not be removed is not:
 * the delete then goes on, and its result is
 * {@link CATALOG_ENTRY_NOT_REMOVED}, so that it is never reported as a
 * plain success while the row is still listed. Deleting again finishes
 * the job, since a resource that is already gone counts as deleted.
 *
 * @packageDocumentation
 */

import { removeFromCatalog } from '@/infrastructure/solid/catalog';
import { listContainerChildren } from '@/infrastructure/solid/containerListing';
import { deleteIfUnchanged, type ResourceVersion } from '@/infrastructure/solid/preconditions';
import { notifyCatalogChanged } from '@/shared/hooks/useCatalogVersion';
import { INDEX_FILE } from '@/config';
import { DELETE_PROTECTION_REASONS, findDeleteProtection } from '@/features/file-explorer/services/deleteProtection';
import type { DeleteProtectionContext } from '@/features/file-explorer/services/deleteProtection';
import { HOLDS_MORE_THAN_ONE_FILE, holdsAtMostOneFile, isSameResource } from '@/features/file-explorer/services/resourceBoundaries';
import { isTargetContainer, resolveCatalogRowTarget, ROW_TARGET_REASONS } from '@/infrastructure/solid/catalogRowTarget';
import type { FetchFn } from '@/types/solid';

/**
 * Result of a {@link deleteResource} operation.
 * 
 * Failed operations return their reason instead of throwing, allowing
 * callers to surface the underlying error.
 *
 * @public
 */
export type DeleteResourceResult =
  | { ok: true }
  | { ok: false; reason: string };

/**
 * Arguments for {@link deleteResource}.
 *
 * @public
 */
export interface DeleteResourceArgs {
  // Container URI to delete.
  containerUri: string;
  // Authenticated Solid fetch. 
  fetch: FetchFn;
  /**
   * Catalog URI containing the resource. When provided with
   * `metadataUri`, the catalog entry is removed before deletion.
   */
  catalogUri?: string;
  // Metadata URI for catalog removal.
  metadataUri?: string;
  /**
   * A direct child the caller already deleted on purpose, for example
   * with a precondition. If the listing shows it again, another client
   * re-created it in the meantime: nothing is deleted, and the result is
   * `{ ok: false, reason: RESOURCE_RECREATED_DURING_DELETE }`.
   */
  abortIfListed?: string;
  /**
   * What is known about the Pod and the signed-in user. When given, the
   * delete is refused, before any request, for a resource the Pod or the
   * app needs (see `deleteProtection`): the storage root, the Recycle Bin
   * itself, and the WebID document, the catalog, and the app container,
   * or a container that holds one of them. With a `metadataUri`, the
   * delete is also refused when that catalog row does not stand for
   * exactly `containerUri` as a file or folder of the owner's storage in
   * the app's layout (see `catalogRowTarget`). Callers that delete what a
   * user picked pass it. The trash services do not: what they delete is
   * named by a tombstone or a trash catalog row, which is data on the
   * Pod, and is checked against narrower rules before it gets here (see
   * `resourceBoundaries`): a trash entry is a container directly below
   * `trash/`, and a restore target lies below the storage root, outside
   * the Recycle Bin, and is not protected.
   */
  protect?: DeleteProtectionContext;
  /**
   * Set when the caller means to delete one file: a container that holds
   * the file and its `index.ttl`, or a plain file. If the container's
   * listing shows more than that (a second file or a nested container),
   * it is a folder that only looks like a file, for example one that
   * another Solid app wrote. Nothing is deleted then, and the result is
   * `{ ok: false, reason: HOLDS_MORE_THAN_ONE_FILE }`.
   */
  singleFileOnly?: boolean;
  /**
   * What the caller copied below `containerUri` before this delete, for a
   * move: only these resources are deleted, and each document only while
   * it is still the version that was copied (`deleteIfUnchanged`). If a
   * listing shows a child that was not copied (another client added it,
   * or an earlier listing left it out), or a document was written since
   * the copy, nothing more is deleted and the result is
   * `{ ok: false, reason: RESOURCE_CHANGED_DURING_DELETE }`.
   */
  onlyCopied?: CopiedResources;
}

/**
 * The resources below a container that a caller copied, for
 * {@link DeleteResourceArgs.onlyCopied}.
 *
 * @public
 */
export interface CopiedResources {
  /** The URI of every copied resource below the container, a container's with its trailing `/`. */
  uris: ReadonlySet<string>;
  /** The version of each copied document, by URI. */
  versions: ReadonlyMap<string, ResourceVersion>;
}

/**
 * Failure reason when {@link DeleteResourceArgs.abortIfListed} is listed
 * again, so the delete stopped before removing anything.
 *
 * @public
 */
export const RESOURCE_RECREATED_DURING_DELETE =
  'A resource was re-created by someone else while it was being deleted, so it was kept.';

/**
 * Failure reason when {@link DeleteResourceArgs.onlyCopied} is given and
 * the container no longer holds exactly what was copied, so the delete
 * stopped and kept the rest.
 *
 * @public
 */
export const RESOURCE_CHANGED_DURING_DELETE =
  'Something was changed or added by someone else while it was being deleted, so the delete stopped and kept it.';

/**
 * Failure reason when everything was deleted, or moved to the Recycle
 * Bin, but a catalog row of it could not be removed, so the item is still
 * listed. Deleting it again removes the row. `softDeleteFile` reports the
 * same.
 *
 * @public
 */
export const CATALOG_ENTRY_NOT_REMOVED =
  'It was removed, but its catalog entry could not be removed, so it is still listed. Delete it again to remove the entry.';

/**
 * Whether a catalog row that a delete should have removed is still
 * there. Shared by one delete and the deletes of its descendants.
 *
 * @internal
 */
interface CatalogCleanup {
  entryLeft: boolean;
}

/**
 * Drops the companion `.acl` resource of a resource that is gone, for
 * servers that do not delete it with the resource. Missing ACLs and
 * deletion failures are ignored: the rule of a resource that no longer
 * exists protects nothing.
 *
 * @internal
 */
async function dropCompanionAcl(uri: string, fetch: FetchFn): Promise<void> {
  await fetch(`${uri}.acl`, { method: 'DELETE' }).catch(() => {});
}

/** A `DELETE` answer after which the resource is gone. */
function isGone(response: Response): boolean {
  return response.ok || response.status === 404;
}

/** Puts a container's `index.ttl` last, so a file whose binary is kept keeps its description too. */
function withIndexLast(containerUri: string, children: string[]): string[] {
  const indexUri = `${containerUri}${INDEX_FILE}`;
  return [...children.filter((child) => child !== indexUri), ...children.filter((child) => child === indexUri)];
}

/**
 * Deletes a document that the caller copied, only while it is still the
 * copied version, and its access rule once it is gone.
 *
 * @returns Null when it is gone, or the failed result that stops the delete.
 * @internal
 */
async function deleteCopiedDocument(uri: string, copied: CopiedResources, fetch: FetchFn): Promise<DeleteResourceResult | null> {
  const version = copied.versions.get(uri);
  if (!version) return { ok: false, reason: RESOURCE_CHANGED_DURING_DELETE };
  const outcome = await deleteIfUnchanged(uri, version, fetch);
  if (outcome.kind === 'changed') return { ok: false, reason: RESOURCE_CHANGED_DURING_DELETE };
  if (outcome.kind !== 'deleted') return { ok: false, reason: outcome.reason };
  await dropCompanionAcl(uri, fetch);
  return null;
}

/**
 * Deletes a container that its listing showed empty, and its access rule
 * once it is gone.
 *
 * @remarks
 * The rule stays while the container does. A container the server
 * refuses with 409 is listed again: if it holds something after all (for
 * example a listing answered 404 although the container exists), it stays
 * with its rule. Only a container that is still empty is tried once more
 * without its rule, for a server that refuses to delete a container while
 * its rule exists; the rule protects nothing but an empty container then.
 *
 * @returns The answer to the last `DELETE`, and what the container held
 * when a refused `DELETE` made it list again (empty otherwise).
 * @internal
 */
async function deleteEmptyContainer(
  containerUri: string,
  fetch: FetchFn,
): Promise<{ response: Response; remaining: string[] }> {
  const response = await fetch(containerUri, { method: 'DELETE' });
  if (isGone(response)) {
    await dropCompanionAcl(containerUri, fetch);
    return { response, remaining: [] };
  }
  if (response.status !== 409) return { response, remaining: [] };
  const remaining = await listContainerChildren(containerUri, fetch);
  if (remaining.length > 0) return { response, remaining };
  await dropCompanionAcl(containerUri, fetch);
  return { response: await fetch(containerUri, { method: 'DELETE' }), remaining };
}

/**
 * Removes a container's catalog entry before deleting the container.
 *
 * @remarks
 * A container can be cataloged either as a folder, keyed by its own URI,
 * or as a file, keyed by its `index.ttl`. This tries both forms. The
 * non-matching removal is a no-op, so it is safe to call for descendant
 * containers without knowing their catalog shape first.
 *
 * @internal
 */
async function removeDescendantCatalogEntries(
  catalogUri: string,
  containerUri: string,
  fetch: FetchFn,
  cleanup: CatalogCleanup,
): Promise<void> {
  const markLeft = () => {
    cleanup.entryLeft = true;
  };
  await removeFromCatalog(catalogUri, containerUri, fetch).catch(markLeft);
  await removeFromCatalog(catalogUri, `${containerUri}${INDEX_FILE}`, fetch).catch(markLeft);
}

/**
 * Why a delete of what a user picked is refused for its catalog row, or
 * null when it may go on.
 *
 * @remarks
 * The row (`metadataUri`) has to stand for exactly `containerUri`, as a
 * file or folder of the owner's storage in the app's layout (see
 * `catalogRowTarget`). While the storage root is not known, only the
 * layout is checked: the row has to be the container itself or its
 * `index.ttl`. A delete without a row (a plain file in a folder) is not a
 * row's action, and is checked by `deleteProtection` alone.
 *
 * @internal
 */
function rowRefusal(containerUri: string, metadataUri: string | undefined, protect: DeleteProtectionContext): string | null {
  if (!metadataUri) return null;
  if (!protect.storageRootUri) {
    const namesContainer = isSameResource(metadataUri, containerUri) || isSameResource(metadataUri, `${containerUri}${INDEX_FILE}`);
    return containerUri.endsWith('/') && namesContainer ? null : ROW_TARGET_REASONS.notInLayout;
  }
  const result = resolveCatalogRowTarget(metadataUri, protect);
  if (!result.ok) return ROW_TARGET_REASONS[result.problem];
  return isTargetContainer(result, containerUri) ? null : ROW_TARGET_REASONS.notInLayout;
}

/**
 * Hard deletes a Solid container and all of its descendants. See file
 * docs. Returns a result envelope rather than throwing.
 * 
 * @param args - Resource and optional catalog information for the deletion.
 * @returns The deletion result, including the failure reason when unsuccessful.
 * 
 * @public
 */
export async function deleteResource(
  args: DeleteResourceArgs,
): Promise<DeleteResourceResult> {
  if (args.protect) {
    const protection = findDeleteProtection(args.containerUri, args.protect);
    if (protection) return { ok: false, reason: DELETE_PROTECTION_REASONS[protection] };
    const refusal = rowRefusal(args.containerUri, args.metadataUri, args.protect);
    if (refusal) return { ok: false, reason: refusal };
  }
  const cleanup: CatalogCleanup = { entryLeft: false };
  const result = await deleteTree(args, cleanup);
  if (result.ok && cleanup.entryLeft) return { ok: false, reason: CATALOG_ENTRY_NOT_REMOVED };
  return result;
}

/**
 * The delete itself, recursive over nested containers. A catalog row
 * that could not be removed is recorded in `cleanup` and does not stop
 * the delete.
 *
 * @internal
 */
async function deleteTree(
  args: DeleteResourceArgs,
  cleanup: CatalogCleanup,
): Promise<DeleteResourceResult> {
  try {
    // Only a container has children. A missing container (404 or 410) has
    // none either, and deleting it again is harmless; if it exists after
    // all, its DELETE is refused below and it keeps its access rule. Any
    // other failed listing stops the delete before it touches anything in
    // that container.
    const children = args.containerUri.endsWith('/')
      ? await listContainerChildren(args.containerUri, args.fetch, { missingAsEmpty: true })
      : [];
    if (args.abortIfListed && children.includes(args.abortIfListed)) {
      return { ok: false, reason: RESOURCE_RECREATED_DURING_DELETE };
    }
    if (args.singleFileOnly && !holdsAtMostOneFile(args.containerUri, children)) {
      return { ok: false, reason: HOLDS_MORE_THAN_ONE_FILE };
    }
    const { onlyCopied } = args;
    if (onlyCopied && children.some((child) => !onlyCopied.uris.has(child))) {
      return { ok: false, reason: RESOURCE_CHANGED_DURING_DELETE };
    }
    for (const childUri of onlyCopied ? withIndexLast(args.containerUri, children) : children) {
      const isContainer = childUri.endsWith('/');
      if (isContainer) {
        const childResult = await deleteTree(
          { containerUri: childUri, catalogUri: args.catalogUri, fetch: args.fetch, onlyCopied },
          cleanup,
        );
        if (!childResult.ok) return childResult;
        if (args.catalogUri) {
          await removeDescendantCatalogEntries(args.catalogUri, childUri, args.fetch, cleanup);
        }
      } else if (onlyCopied) {
        const failed = await deleteCopiedDocument(childUri, onlyCopied, args.fetch);
        if (failed) return failed;
      } else {
        const response = await args.fetch(childUri, { method: 'DELETE' });
        if (!isGone(response)) {
          return {
            ok: false,
            reason: `${childUri}: ${response.status} ${response.statusText}`,
          };
        }
        await dropCompanionAcl(childUri, args.fetch);
      }
    }

    const { response, remaining } = args.containerUri.endsWith('/')
      ? await deleteEmptyContainer(args.containerUri, args.fetch)
      : { response: await args.fetch(args.containerUri, { method: 'DELETE' }), remaining: [] };
    // Everything the listing showed was deleted, so what is there now was
    // written since, by another client.
    if (onlyCopied && remaining.length > 0) return { ok: false, reason: RESOURCE_CHANGED_DURING_DELETE };
    if (!isGone(response)) {
      return {
        ok: false,
        reason: `${response.status} ${response.statusText}`,
      };
    }
    if (!args.containerUri.endsWith('/')) await dropCompanionAcl(args.containerUri, args.fetch);

    if (args.catalogUri && args.metadataUri) {
      await removeFromCatalog(
        args.catalogUri,
        args.metadataUri,
        args.fetch,
      ).catch(() => {
        cleanup.entryLeft = true;
      });
      notifyCatalogChanged(args.catalogUri);
    }

    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * Runs {@link deleteResource} as a best-effort cleanup operation,
 * suppressing failures when leftover resources are acceptable.
 *
 * Intended for rollback paths where another failure is already being handled.
 *
 * @param args - Resource and optional catalog information for the deletion.
 *
 * @public
 */
export async function deleteResourceQuietly(args: DeleteResourceArgs): Promise<void> {
  await deleteResource(args).catch(() => {});
}
