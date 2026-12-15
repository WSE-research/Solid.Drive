import { appendToCatalog } from "@/infrastructure/solid/catalog";
import { discoverAclUri, writeResourceAcl } from "@/infrastructure/wac/aclManager";
import { getSharedCatalogUri } from "@/infrastructure/solid/sharedCatalog";
import { rowBinaryUri } from "@/infrastructure/solid/catalogRowTarget";
import type { RowTarget } from "@/infrastructure/solid/catalogRowTarget";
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
 * Writes the given entries to `<appContainerUri>.shared-<contact>.ttl`
 * and grants the contact read access to that catalog. Idempotent;
 * no-op on empty input.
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
  const sharedCatalogUri = getSharedCatalogUri(appContainerUri, contactWebId);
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
