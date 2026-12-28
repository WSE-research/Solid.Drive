/**
 * @packageDocumentation
 * Finds the rows that earlier versions listed for an agent in shared
 * catalogs of an old name, and that belong in the agent's own catalog.
 */

import { APP_CONTAINER_PATH } from "@/config";
import { readCatalog } from "@/infrastructure/solid/catalog";
import { containerHoldsOnlyTheFile, resolveCatalogRowTarget } from "@/infrastructure/solid/catalogRowTarget";
import type { RowTarget, RowTargetContext } from "@/infrastructure/solid/catalogRowTarget";
import { getLegacySharedCatalogUris, getSharedCatalogUri } from "@/infrastructure/solid/sharedCatalog";
import { CONTAINER_READ, discoverAclUri, readReadGrantAgents } from "@/infrastructure/wac/aclManager";
import type { CatalogEntry, FetchFn } from "@/types";

/**
 * What {@link findRowsToCarryOver} needs to know.
 *
 * @public
 */
export interface CarryOverParams {
  /** The owner's app container, `<storage root>my-solid-app/` */
  appContainerUri: string;
  /** The full WebID of the agent whose shared catalog is about to be written */
  contactWebId: string;
  /** The owner's WebID */
  ownerWebId: string;
  /** Authenticated fetch of the owner */
  fetch: FetchFn;
}

/**
 * A row of an old shared catalog that belongs in the agent's catalog, with
 * the file it stands for.
 *
 * @public
 */
export interface CarriedRow {
  entry: CatalogEntry;
  target: RowTarget;
}

/** The storage root an app container lies in, or null when it is not `<root>my-solid-app/`. */
function storageRootOf(appContainerUri: string): string | null {
  return appContainerUri.endsWith(APP_CONTAINER_PATH) ? appContainerUri.slice(0, -APP_CONTAINER_PATH.length) : null;
}

/**
 * The file a row stands for, when the access rule of its container lets the
 * agent read it through a read grant of Solid.Drive; otherwise null, also
 * for a row that is no file of the owner's storage in the app's layout, or
 * whose container is gone or holds more than the file.
 */
async function fileTheAgentReads(
  entry: CatalogEntry,
  agentWebId: string,
  context: RowTargetContext,
  fetch: FetchFn,
): Promise<RowTarget | null> {
  const result = resolveCatalogRowTarget(entry.uri, context);
  if (!result.ok || result.target.kind !== "file") return null;
  if (!(await containerHoldsOnlyTheFile(result.target, fetch))) return null;
  const aclUri = await discoverAclUri(result.target.containerUri, fetch);
  const readers = await readReadGrantAgents(aclUri, result.target.containerUri, CONTAINER_READ, fetch);
  return readers.includes(agentWebId) ? result.target : null;
}

/**
 * Returns the rows of an agent's old shared catalogs that belong in its
 * catalog under the current name, or null when there is nothing to carry
 * over.
 *
 * @remarks
 * Earlier versions named the shared catalog after the agent's WebID
 * without its fragment (see `getLegacySharedCatalogUris`), so one catalog
 * could hold the rows of several agents described in the same profile
 * document, and its access rule named only the agent written last (#273).
 * A row belongs to the agent only when it is a file of the owner's storage
 * in the app's layout (see `resolveCatalogRowTarget`), its container holds
 * that one file, and the container's access rule grants the agent read
 * access (see `readReadGrantAgents`). So nothing shared with another agent,
 * or revoked since, is carried over.
 *
 * Only reads. The answer is null when the catalog under the current name
 * exists, since its rows were carried over when it was created, or when no
 * old catalog holds a row. An empty list means that old rows exist but
 * none of them belongs to the agent: the catalog under the current name
 * should still be created, so that readers stop reading the old ones.
 *
 * @throws Error when a catalog, a container listing, or an access rule
 * cannot be read, so that the caller writes nothing and tries again later.
 *
 * @public
 */
export async function findRowsToCarryOver({
  appContainerUri,
  contactWebId,
  ownerWebId,
  fetch,
}: CarryOverParams): Promise<CarriedRow[] | null> {
  const current = await readCatalog(getSharedCatalogUri(appContainerUri, contactWebId), fetch);
  if (current.failure === "unreadable") throw current.error;
  if (current.exists) return null;

  const oldRows = new Map<string, CatalogEntry>();
  for (const oldUri of getLegacySharedCatalogUris(appContainerUri, contactWebId)) {
    const old = await readCatalog(oldUri, fetch);
    if (old.failure === "unreadable") throw old.error;
    for (const entry of old.entries) {
      if (!oldRows.has(entry.uri)) oldRows.set(entry.uri, entry);
    }
  }
  if (oldRows.size === 0) return null;

  const context: RowTargetContext = { storageRootUri: storageRootOf(appContainerUri), webId: ownerWebId };
  const carried: CarriedRow[] = [];
  for (const entry of oldRows.values()) {
    const target = await fileTheAgentReads(entry, contactWebId, context, fetch);
    if (target) carried.push({ entry, target });
  }
  return carried;
}
