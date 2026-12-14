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

/**
 * Validators of the source representation that {@link copyResource}
 * copied, so a caller can later check that the source is still that
 * exact version (for example with `If-Match`) before acting on it.
 *
 * @public
 */
export interface CopiedRepresentation {
  /** The source's `ETag` header as sent, possibly weak (`W/"…"`), or null when absent. */
  etag: string | null;
  /** The source's `Last-Modified` header, or null when absent. */
  lastModified: string | null;
  /**
   * The source's `Content-Length` header as sent, or null when absent. It
   * is the length on the wire, so compare it with another response's
   * header, never with the decoded body size.
   */
  contentLength: string | null;
}

/**
 * Copies a resource from `sourceUri` to `targetUri` via GET then PUT.
 *
 * @param fallbackContentType - Used when the source response carries no
 * `Content-Type` header.
 * @returns The validators of the representation that was copied.
 * @throws Error if the GET or the PUT fails.
 *
 * @public
 */
export async function copyResource(
  sourceUri: string,
  targetUri: string,
  fetch: FetchFn,
  fallbackContentType: string = CONTENT_TYPES.OCTET_STREAM,
): Promise<CopiedRepresentation> {
  // no-store: the returned validators may guard a later write or delete,
  // so they must describe the server's current version, not a cached one.
  const getResponse = await fetch(sourceUri, { cache: "no-store" });
  if (!getResponse.ok) {
    throw new Error(`Failed to read ${sourceUri}: ${getResponse.status} ${getResponse.statusText}`);
  }
  const contentType = getResponse.headers.get("Content-Type") ?? fallbackContentType;
  const body = await getResponse.blob();

  const putResponse = await fetch(targetUri, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body,
  });
  if (!putResponse.ok) {
    throw new Error(`Failed to write ${targetUri}: ${putResponse.status} ${putResponse.statusText}`);
  }
  return {
    etag: getResponse.headers.get("ETag"),
    lastModified: getResponse.headers.get("Last-Modified"),
    contentLength: getResponse.headers.get("Content-Length"),
  };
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
 * @returns The path of every copied resource relative to `sourceRootUri`,
 * a container's with a trailing `/`, each container before its children.
 * The root itself is not included.
 * @throws Error if a listing, a copy, or a container creation fails, a
 * child isn't nested under its own container, or the listing cycles.
 *
 * @public
 */
export async function copyContainerTree(sourceRootUri: string, targetRootUri: string, fetch: FetchFn): Promise<string[]> {
  const copied: string[] = [];
  await copyContainerTreeRecursive(sourceRootUri, targetRootUri, fetch, new Set([sourceRootUri]), (childUri) =>
    copied.push(childUri.slice(sourceRootUri.length)),
  );
  return copied;
}

async function copyContainerTreeRecursive(
  sourceRootUri: string,
  targetRootUri: string,
  fetch: FetchFn,
  visitedContainers: Set<string>,
  onCopied: (childUri: string) => void,
): Promise<void> {
  await ensureContainer(targetRootUri, fetch);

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
      onCopied(childUri);
      await copyContainerTreeRecursive(childUri, targetUri, fetch, visitedContainers, onCopied);
    } else {
      await copyResource(childUri, targetUri, fetch);
      onCopied(childUri);
    }
  }
}
