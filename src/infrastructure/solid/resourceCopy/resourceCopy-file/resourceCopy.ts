/**
 * @packageDocumentation
 * GET-then-PUT copy of a single Solid resource, and container creation.
 * One implementation for both binaries and Turtle documents, shared by
 * `softDeleteFile` (original → trash) and `restoreTrashedFile` (trash →
 * original). Also copies whole container trees, for the folder equivalents.
 */

import type { FetchFn } from "@/types";
import { CONTENT_TYPES } from "@/config";
import { listContainerChildren } from "@/infrastructure/solid/containerListing";
import { ResourceExistsError, putIfAbsent, versionOf, type ResourceVersion } from "@/infrastructure/solid/preconditions";

/**
 * Validators of the source representation that {@link copyResource}
 * copied, so a caller can later check that the source is still that
 * exact version (for example with `If-Match`, see `deleteIfUnchanged` in
 * `preconditions`) before acting on it.
 *
 * @public
 */
export type CopiedRepresentation = ResourceVersion;

/**
 * Options of {@link copyResource} and {@link copyContainerTree}.
 *
 * @public
 */
export interface CopyOptions {
  /**
   * Write only where nothing exists yet (`If-None-Match: *`), so that a
   * copy never overwrites what another client wrote at the target. A
   * target that exists throws a `ResourceExistsError`.
   */
  createOnly?: boolean;
}

/**
 * Copies a resource from `sourceUri` to `targetUri` via GET then PUT.
 *
 * @param fallbackContentType - Used when the source response carries no
 * `Content-Type` header.
 * @returns The validators of the representation that was copied.
 * @throws ResourceExistsError if `createOnly` is set and the target exists.
 * @throws Error if the GET or the PUT fails.
 *
 * @public
 */
export async function copyResource(
  sourceUri: string,
  targetUri: string,
  fetch: FetchFn,
  fallbackContentType: string = CONTENT_TYPES.OCTET_STREAM,
  options: CopyOptions = {},
): Promise<CopiedRepresentation> {
  // no-store: the returned validators may guard a later write or delete,
  // so they must describe the server's current version, not a cached one.
  const getResponse = await fetch(sourceUri, { cache: "no-store" });
  if (!getResponse.ok) {
    throw new Error(`Failed to read ${sourceUri}: ${getResponse.status} ${getResponse.statusText}`);
  }
  const contentType = getResponse.headers.get("Content-Type") ?? fallbackContentType;
  const body = await getResponse.blob();

  if (options.createOnly) {
    const outcome = await putIfAbsent(targetUri, { body, contentType }, fetch);
    if (outcome.kind === "exists") throw new ResourceExistsError(targetUri);
    if (outcome.kind === "failed") throw new Error(`Failed to write ${targetUri}: ${outcome.status}`);
    return versionOf(getResponse);
  }
  const putResponse = await fetch(targetUri, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body,
  });
  if (!putResponse.ok) {
    throw new Error(`Failed to write ${targetUri}: ${putResponse.status} ${putResponse.statusText}`);
  }
  return versionOf(getResponse);
}

/**
 * Ensures a container exists at `containerUri`, tolerating one that
 * already does (409).
 *
 * @throws Error if the PUT fails for any other reason.
 *
 * @public
 */
export async function ensureContainer(containerUri: string, fetch: FetchFn): Promise<void> {
  const response = await fetch(containerUri, {
    method: "PUT",
    headers: { "Content-Type": CONTENT_TYPES.TURTLE },
    body: "",
  });
  if (!response.ok && response.status !== 409) {
    throw new Error(`Failed to create container ${containerUri}: ${response.status} ${response.statusText}`);
  }
}

/**
 * Creates a container at `containerUri` only if nothing exists there yet
 * (`If-None-Match: *`).
 *
 * @returns True when this call created it, false when it existed.
 * @throws Error if the PUT fails for any other reason.
 *
 * @public
 */
export async function createContainerIfAbsent(containerUri: string, fetch: FetchFn): Promise<boolean> {
  const outcome = await putIfAbsent(containerUri, { body: "", contentType: CONTENT_TYPES.TURTLE }, fetch);
  if (outcome.kind === "failed") throw new Error(`Failed to create container ${containerUri}: ${outcome.status}`);
  return outcome.kind === "created";
}

/**
 * What is at the place of a copy that this client wrote: still its own
 * copy (with the validators to delete it by), nothing, another version,
 * or unknown.
 *
 * @public
 */
export type OwnCopyState =
  | { kind: "own"; version: ResourceVersion }
  | { kind: "gone" }
  | { kind: "other" }
  | { kind: "unknown" };

/**
 * Reads a copy that this client wrote, and tells whether it still holds
 * exactly the bytes of its source.
 *
 * @remarks
 * For a rollback that must remove only its own writes: a server need not
 * send an entity tag with its answer to a `PUT` (the Community Solid
 * Server sends none), so the version of the copy is only known by reading
 * it, and only the bytes tell that nobody wrote over it since.
 *
 * @returns "own" with the validators of the copy when it holds the
 * source's bytes; "gone" when the copy is not there (404 or 410); "other"
 * when it holds other bytes; "unknown" when the copy or its source cannot
 * be read, so that it may still be the own copy.
 *
 * @public
 */
export async function ownCopyState(sourceUri: string, targetUri: string, fetch: FetchFn): Promise<OwnCopyState> {
  try {
    const [target, source] = await Promise.all([
      fetch(targetUri, { cache: "no-store" }),
      fetch(sourceUri, { cache: "no-store" }),
    ]);
    if (target.status === 404 || target.status === 410) return { kind: "gone" };
    if (!target.ok || !source.ok) return { kind: "unknown" };
    const [targetBytes, sourceBytes] = await Promise.all([target.arrayBuffer(), source.arrayBuffer()]);
    if (!sameBytes(new Uint8Array(targetBytes), new Uint8Array(sourceBytes))) return { kind: "other" };
    return { kind: "own", version: versionOf(target) };
  } catch {
    return { kind: "unknown" };
  }
}

/**
 * The validators of a copy that this client wrote, while it still holds
 * exactly the bytes of its source; see {@link ownCopyState}.
 *
 * @returns Null when the copy is gone, differs, or either side cannot be
 * read.
 *
 * @public
 */
export async function versionOfOwnCopy(sourceUri: string, targetUri: string, fetch: FetchFn): Promise<ResourceVersion | null> {
  const state = await ownCopyState(sourceUri, targetUri, fetch);
  return state.kind === "own" ? state.version : null;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/**
 * Options of {@link copyContainerTree}.
 *
 * @public
 */
export interface CopyTreeOptions extends CopyOptions {
  /**
   * Called before each write with the target and its source, the target
   * root included, so that a caller can later remove what it wrote. A
   * write that throws a `ResourceExistsError` wrote nothing.
   */
  onWrite?: (targetUri: string, sourceUri: string) => void;
  /**
   * Awaited once a target container is in place, before anything is
   * copied into it, the target root included: for example to give it an
   * access rule before any content lands under it.
   */
  onContainer?: (targetUri: string) => Promise<void>;
}

/**
 * Recursively copies everything under `sourceRootUri` to the same
 * relative path under `targetRootUri`, creating containers as needed.
 *
 * @remarks
 * Walks the live pod tree, not catalog data, so uncatalogued files and
 * subfolders get copied too.
 *
 * Throws instead of trusting a malformed `ldp:contains` listing: a child
 * outside its own container, or a container that lists itself again.
 * This is copying real data, so bad input doesn't get the benefit of
 * the doubt the way a read-only view could give it.
 *
 * Throws as well when a container of the source tree cannot be listed
 * (any answer but 2xx, a 404 included, or a body that is not valid
 * Turtle). The callers delete the source after a successful copy, so a
 * listing that failed must never count as an empty folder.
 *
 * With `createOnly`, every container and document is created only where
 * nothing exists yet, the target root included.
 *
 * @returns What was copied, see {@link CopiedTree}.
 * @throws ResourceExistsError if `createOnly` is set and a target exists.
 * @throws Error if a listing, a copy, or a container creation fails, a
 * child isn't nested under its own container, or the listing cycles.
 *
 * @public
 */
export async function copyContainerTree(
  sourceRootUri: string,
  targetRootUri: string,
  fetch: FetchFn,
  options: CopyTreeOptions = {},
): Promise<CopiedTree> {
  const copied: CopiedTree = { paths: [], versions: new Map() };
  await copyContainerTreeRecursive(sourceRootUri, targetRootUri, fetch, new Set([sourceRootUri]), options, (childUri, version) => {
    const path = childUri.slice(sourceRootUri.length);
    copied.paths.push(path);
    if (version) copied.versions.set(path, version);
  });
  return copied;
}

/**
 * What {@link copyContainerTree} copied.
 *
 * @public
 */
export interface CopiedTree {
  /**
   * The path of every copied resource relative to the source root, a
   * container's with a trailing `/`, each container before its children.
   * The root itself is not included.
   */
  paths: string[];
  /**
   * The validators of each copied document's source representation, by
   * its path, so that a caller can delete the source later only if it is
   * still the version that was copied.
   */
  versions: Map<string, CopiedRepresentation>;
}

async function copyContainerTreeRecursive(
  sourceRootUri: string,
  targetRootUri: string,
  fetch: FetchFn,
  visitedContainers: Set<string>,
  options: CopyTreeOptions,
  onCopied: (childUri: string, version: CopiedRepresentation | null) => void,
): Promise<void> {
  options.onWrite?.(targetRootUri, sourceRootUri);
  if (!options.createOnly) await ensureContainer(targetRootUri, fetch);
  else if (!(await createContainerIfAbsent(targetRootUri, fetch))) throw new ResourceExistsError(targetRootUri);
  await options.onContainer?.(targetRootUri);

  const children = await listContainerChildren(sourceRootUri, fetch);
  for (const childUri of children) {
    if (!childUri.startsWith(sourceRootUri)) {
      throw new Error(
        `${sourceRootUri} lists a child (${childUri}) that isn't nested under it — refusing to copy it to a garbage relative path`
      );
    }
    const relativePath = childUri.slice(sourceRootUri.length);
    const targetUri = `${targetRootUri}${relativePath}`;
    if (childUri.endsWith("/")) {
      if (visitedContainers.has(childUri)) {
        throw new Error(`${sourceRootUri}'s listing cycles back to ${childUri} — refusing to copy forever`);
      }
      visitedContainers.add(childUri);
      onCopied(childUri, null);
      await copyContainerTreeRecursive(childUri, targetUri, fetch, visitedContainers, options, onCopied);
    } else {
      options.onWrite?.(targetUri, childUri);
      onCopied(childUri, await copyResource(childUri, targetUri, fetch, CONTENT_TYPES.OCTET_STREAM, options));
    }
  }
}
