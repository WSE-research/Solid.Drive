/**
 * Checks an inbox access request against the recipient's own catalog.
 *
 * A request is somebody else's document: it can name any resource and any
 * class. Approving it writes access rules, so before anything is written
 * the request is resolved here to the catalog rows it may open. What it
 * does not resolve to is never granted.
 *
 * @packageDocumentation
 */

import type { AccessRequest, AccessRequestInvalidReason } from "@/infrastructure/inbox/inboxAccess";
import { isFolderEntry } from "@/infrastructure/solid/catalog";
import { isSafeIri } from "@/infrastructure/solid/rdfUtils";
import { toContainerUri } from "@/infrastructure/solid/sharedCatalog";
import { getAllFileTypes } from "@/infrastructure/validation/fileTypeRegistry";
import type { CatalogEntry } from "@/types";

/**
 * Outcome of {@link reviewAccessRequest}.
 *
 * @public
 */
export type AccessRequestReview =
  /** The request may be approved; `entries` are the file rows it opens (none for a catalog request). */
  | { approvable: true; entries: CatalogEntry[] }
  /** The request must not be approved. */
  | { approvable: false; reason: AccessRequestInvalidReason };

/**
 * A file row describes one file: it is not a folder row, and its URI is a
 * document (the file's `index.ttl` or the file itself), not a container.
 *
 * @internal
 */
const isFileRow = (entry: CatalogEntry): boolean =>
  !isFolderEntry(entry) && !entry.uri.endsWith("/");

/**
 * `value` as a parsed URL, or null when it is none. An IRI that Turtle
 * accepts need not be a URL (`https://x:99999/`, `https://%zz/`), and a
 * request is somebody else's document, so no parse of its values may throw.
 *
 * @internal
 */
function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/**
 * True when `uri` lies strictly below `storageRoot`: same origin, and a
 * path that continues the root's path. Compares the parsed, normalised
 * URLs, so `..` segments cannot leave the storage, and refuses a query or
 * a fragment, which the server would not see as part of the resource. A
 * value that does not parse as a URL lies below nothing.
 *
 * @internal
 */
function liesBelowStorageRoot(uri: string, storageRoot: string): boolean {
  if (!isSafeIri(uri) || !isSafeIri(storageRoot) || /[?#]/.test(uri)) return false;
  const resource = parseUrl(uri);
  const root = parseUrl(storageRoot);
  if (resource === null || root === null || !root.href.endsWith("/")) return false;
  return (
    resource.origin === root.origin &&
    resource.href.length > root.href.length &&
    resource.href.startsWith(root.href)
  );
}

/**
 * True when `containerUri` is a container strictly below `storageRoot`.
 *
 * @internal
 */
const isBelowStorageRoot = (containerUri: string, storageRoot: string): boolean =>
  containerUri.endsWith("/") && liesBelowStorageRoot(containerUri, storageRoot);

/**
 * True when `catalogUri` is a document strictly below `storageRoot`, the
 * only place where the owner's own catalog can be.
 *
 * @remarks
 * A review trusts the catalog's rows to say what is one file of the
 * owner. The rows of a document anywhere else say nothing about the
 * owner's storage, so no request may be approved on them, and such a
 * document is not read at all. The check is necessary, not sufficient:
 * others can write documents below the root too (the inbox, a folder
 * shared for writing), so the caller has to take the address from the
 * owner's own profile document.
 *
 * @param catalogUri - URI of the catalog a review would read
 * @param storageRoot - Root of the recipient's storage
 *
 * @public
 */
export const isCatalogInStorage = (catalogUri: string, storageRoot: string): boolean =>
  !catalogUri.endsWith("/") && liesBelowStorageRoot(catalogUri, storageRoot);

/**
 * The catalog arranged for the question "to which files does this
 * container belong alone?".
 *
 * @internal
 */
type CatalogIndex = {
  /** File rows by the container they live in directly. */
  fileRowsByContainer: Map<string, CatalogEntry[]>;
  /**
   * Containers that hold more than their own file rows: one that is a row
   * itself (a folder, the storage root), one in which a row lives further
   * down, and one that a row names as its folder.
   */
  sharedContainers: Set<string>;
};

/** Every container address that is a prefix of `uri`, the nearest one last. */
function containersAbove(uri: string): string[] {
  const containers: string[] = [];
  for (let slash = uri.indexOf("/"); slash !== -1; slash = uri.indexOf("/", slash + 1)) {
    containers.push(uri.slice(0, slash + 1));
  }
  return containers;
}

function indexCatalog(entries: readonly CatalogEntry[]): CatalogIndex {
  const fileRowsByContainer = new Map<string, CatalogEntry[]>();
  const sharedContainers = new Set<string>();

  for (const entry of entries) {
    if (entry.parentUri) sharedContainers.add(entry.parentUri);

    const above = containersAbove(entry.uri);
    if (isFileRow(entry)) {
      // The nearest container is the file's own; everything further up
      // holds this file among other things.
      const own = above.pop();
      if (own !== undefined) fileRowsByContainer.set(own, [...(fileRowsByContainer.get(own) ?? []), entry]);
    }
    above.forEach((container) => sharedContainers.add(container));
  }

  return { fileRowsByContainer, sharedContainers };
}

/**
 * File rows whose own container is exactly `containerUri`, or none when a
 * grant on that container would reach more than those files.
 *
 * @remarks
 * A grant covers the container and everything in it. So the container has
 * to belong to the file alone: below the storage root, not a row of its
 * own (a folder, the storage root), and not the place where another row
 * lives or that a row names as its folder.
 *
 * @internal
 */
function fileRowsOwningContainer(containerUri: string, catalog: CatalogIndex, storageRoot: string): CatalogEntry[] {
  if (!isBelowStorageRoot(containerUri, storageRoot) || catalog.sharedContainers.has(containerUri)) return [];
  return catalog.fileRowsByContainer.get(containerUri) ?? [];
}

/**
 * Decides whether a request may be approved and which catalog rows the
 * approval opens.
 *
 * @remarks
 * - Every request: the requester is an `http(s)` WebID.
 * - File request: the target is the own container of a file row.
 * - Type request: the class is a file class of the type registry; the
 *   approval opens the file rows of that class, each in its own container.
 * - Catalog request: opens no file.
 *
 * The caller makes sure that `entries` come from the recipient's own
 * catalog ({@link isCatalogInStorage}).
 *
 * @param request - The request as parsed from the inbox
 * @param entries - Rows of the recipient's own catalog
 * @param storageRoot - Root of the recipient's storage
 *
 * @public
 */
export function reviewAccessRequest(
  request: AccessRequest,
  entries: readonly CatalogEntry[],
  storageRoot: string,
): AccessRequestReview {
  if (!isSafeIri(request.requesterWebId)) return { approvable: false, reason: "requester" };

  if (request.requestType === "catalog") return { approvable: true, entries: [] };

  if (request.requestType === "type") {
    const isFileClass = getAllFileTypes().some((fileType) => fileType.uri === request.forClass);
    if (!isFileClass) return { approvable: false, reason: "type" };
    const catalog = indexCatalog(entries);
    return {
      approvable: true,
      entries: entries.filter(
        (entry) =>
          entry.conformsTo === request.forClass &&
          fileRowsOwningContainer(toContainerUri(entry.uri), catalog, storageRoot).includes(entry),
      ),
    };
  }

  const owners = fileRowsOwningContainer(request.accessTo, indexCatalog(entries), storageRoot);
  return owners.length > 0 ? { approvable: true, entries: owners } : { approvable: false, reason: "target" };
}
