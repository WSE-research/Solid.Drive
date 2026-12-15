/**
 * @packageDocumentation
 * The share and delete payload the OneDrive layout builds for a selection.
 */

import { INDEX_FILE } from '@/config';
import type { ItemRowCheck } from '@/infrastructure/solid/catalogRowTarget';
import type { SelectedResource } from '@/features/onedrive-layout/hooks/useSelectedResource';
import type { CatalogEntry, SharedEntry } from '@/types';

/**
 * Builds a {@link SharedEntry} from the current selection and its catalog entry.
 * Catalog-backed fields fall back to the selection name and empty
 * values when no entry exists, which keeps the share flow usable for
 * folders and for freshly uploaded files not yet in the catalog.
 *
 * @remarks
 * `metadataUri` is `<selection>/index.ttl`, the key under which the item
 * is listed in a contact's shared catalog, except for a row that stands
 * for nothing of the owner's (`check.refusal`, see `catalogRowTarget`):
 * then it is the row itself, so that sharing and deleting check the row
 * the catalog holds, not an address made up from the selection. The
 * binary is the row's only when it is the file's own.
 *
 * @public
 */
export const buildSharedEntry = (
  selection: NonNullable<SelectedResource>,
  entry: CatalogEntry | undefined,
  check: ItemRowCheck,
): SharedEntry => ({
  metadataUri: entry && check.refusal ? entry.uri : `${selection.uri}${INDEX_FILE}`,
  binaryUri: check.binaryUri ?? selection.uri,
  classUri: entry?.conformsTo ?? '',
  mediaType: entry?.mediaType ?? '',
  byteSize: entry?.byteSize ?? 0,
  title: entry?.title ?? selection.name,
  description: entry?.description ?? '',
  modified: entry?.modified ?? '',
  parentUri: entry?.parentUri ?? '',
});
