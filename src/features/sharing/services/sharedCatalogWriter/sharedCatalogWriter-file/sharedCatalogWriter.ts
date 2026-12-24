import { appendToCatalog, changeCatalog } from "@/infrastructure/solid/catalog";
import { discoverAclUri, writeResourceAcl } from "@/infrastructure/wac/aclManager";
import { getSharedCatalogUri } from "@/infrastructure/solid/sharedCatalog";
import { rowBinaryUri } from "@/infrastructure/solid/catalogRowTarget";
import type { RowTarget } from "@/infrastructure/solid/catalogRowTarget";
import { findRowsToCarryOver } from "@/features/sharing/services/sharedCatalogCarryOver";
import type { CarryOverParams } from "@/features/sharing/services/sharedCatalogCarryOver";
import type { CatalogEntry, FetchFn, SharedEntry } from "@/types";

/**
 * Maps a {@link CatalogEntry} of a file to the {@link SharedEntry} shape
 * consumed by {@link syncSharedCatalog}.
 *
 * @remarks
 * The row's `dcat:accessURL` is data and can name any URL, the owner's
 * profile for example. It goes into the contact's shared catalog only
 * when it is the file's own binary (`rowBinaryUri`); otherwise the
 * file's container stands in for it, which is what was shared.
 *
 * @param entry - The owner's catalog row
 * @param target - What the rule for catalog rows found the row stands for
 *
 * @public
 */
export function catalogEntryToSharedEntry(entry: CatalogEntry, target: RowTarget): SharedEntry {
  return {
    metadataUri: entry.uri,
    binaryUri: rowBinaryUri(target, entry.accessURL) ?? target.containerUri,
    classUri: entry.conformsTo,
    mediaType: entry.mediaType,
    byteSize: entry.byteSize,
    title: entry.title,
    description: entry.description,
    modified: entry.modified,
    parentUri: entry.parentUri,
  };
}

interface SyncSharedCatalogParams {
  appContainerUri: string;
  contactWebId: string;
  ownerWebId: string;
  entries: readonly SharedEntry[];
  fetch: FetchFn;
}

/**
 * Writes the entries to an agent's shared catalog and lets only the owner
 * and that agent read it. With no entries, creates the catalog empty.
 */
async function writeSharedEntries(
  sharedCatalogUri: string,
  contactWebId: string,
  ownerWebId: string,
  entries: readonly SharedEntry[],
  fetch: FetchFn,
): Promise<void> {
  if (entries.length === 0) await changeCatalog(sharedCatalogUri, fetch, () => undefined);
  for (const entry of entries) {
    await appendToCatalog({
      catalogUri: sharedCatalogUri,
      instanceUri: entry.metadataUri,
      binaryUri: entry.binaryUri,
      classUri: entry.classUri,
      parentUri: entry.parentUri ?? "",
      mediaType: entry.mediaType,
      byteSize: entry.byteSize,
      title: entry.title,
      description: entry.description,
      modified: entry.modified,
      publisherWebId: ownerWebId,
      fetch,
    });
  }
  const sharedCatalogAclUri = await discoverAclUri(sharedCatalogUri, fetch);
  await writeResourceAcl(
    sharedCatalogAclUri,
    sharedCatalogUri,
    ownerWebId,
    [contactWebId],
    fetch,
  );
}

async function performCarryOver(sharedCatalogUri: string, params: CarryOverParams): Promise<void> {
  const carried = await findRowsToCarryOver(params);
  if (carried === null) return;
  const entries = carried.map(({ entry, target }) => catalogEntryToSharedEntry(entry, target));
  await writeSharedEntries(sharedCatalogUri, params.contactWebId, params.ownerWebId, entries, params.fetch);
}

/** Carry-overs in progress, by the shared catalog they write, so two writes for one agent run it once. */
const carryOversInProgress = new Map<string, Promise<void>>();

/**
 * Carries the rows that earlier versions listed for an agent over into the
 * agent's shared catalog, before that catalog is written for the first
 * time under its current name.
 *
 * @remarks
 * Writes the rows that `findRowsToCarryOver` finds, the rows of the old
 * catalogs whose file the agent can read, and lets only the owner and the
 * agent read the catalog. Does nothing when the catalog exists under its
 * current name, or when no old catalog holds a row. Otherwise it creates
 * the catalog, empty if no row belongs to the agent, so that readers stop
 * reading the old ones (#273). The old catalogs are left in place: one may
 * still hold rows of another agent described in the same profile document,
 * whose catalog has not been written yet.
 *
 * Call it before every write to an agent's shared catalog: adding rows,
 * creating it empty, removing a row.
 *
 * @throws Error when a catalog, a container listing, or an access rule
 * cannot be read; nothing is written then, and the next write tries again.
 *
 * @public
 */
export function carryOverOldSharedCatalogs(params: CarryOverParams): Promise<void> {
  const sharedCatalogUri = getSharedCatalogUri(params.appContainerUri, params.contactWebId);
  const running = carryOversInProgress.get(sharedCatalogUri);
  if (running) return running;
  const carryOver = performCarryOver(sharedCatalogUri, params).finally(() => {
    carryOversInProgress.delete(sharedCatalogUri);
  });
  carryOversInProgress.set(sharedCatalogUri, carryOver);
  return carryOver;
}

/**
 * Writes the given entries to the contact's shared catalog
 * (`getSharedCatalogUri`) and grants the contact read access to that
 * catalog. Idempotent; no-op on empty input.
 *
 * @remarks
 * Carries the rows of the contact's old shared catalogs over first (see
 * {@link carryOverOldSharedCatalogs}).
 *
 * @public
 */
export async function syncSharedCatalog({
  appContainerUri,
  contactWebId,
  ownerWebId,
  entries,
  fetch,
}: SyncSharedCatalogParams): Promise<void> {
  if (entries.length === 0) return;
  await carryOverOldSharedCatalogs({ appContainerUri, contactWebId, ownerWebId, fetch });
  const sharedCatalogUri = getSharedCatalogUri(appContainerUri, contactWebId);
  await writeSharedEntries(sharedCatalogUri, contactWebId, ownerWebId, entries, fetch);
}
