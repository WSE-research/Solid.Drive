/**
 * Pure helper that sorts the catalog/folder entries fed into MyFilesTable.
 *
 * Folders always come before files. Within each group, entries are sorted
 * by the active key; descending flips the comparison (ties keep input order).
 *
 * The `sharing` key is a no-op for now: a row's sharing kind requires an
 * async WAC lookup (see useSharingLabel), so at table-build time we don't
 * know it yet. The Sharing column still reflects the live value via
 * useSharingLabel; this helper just preserves input order in that case.
 *
 * Bare folders carry no catalogEntry, so for `modified`, `size`, and
 * `sharing` they are treated as missing values and sorted to the end
 * of their group.
 *
 * @packageDocumentation
 */

import type { CatalogEntry } from '@/types';
import type { SortState } from '@/features/onedrive-layout/hooks/useMyFilesSort';

export interface SortableEntry {
  kind: 'folder' | 'file';
  uri: string;
  displayName: string;
  catalogEntry: CatalogEntry | undefined;
}

const compareWithMissingLast = (
  left: number | undefined,
  right: number | undefined,
): number => {
  if (left === undefined && right === undefined) return 0;
  if (left === undefined) return 1;
  if (right === undefined) return -1;
  return left - right;
};

const modifiedTime = (entry: SortableEntry): number | undefined => {
  const modified = entry.catalogEntry?.modified;
  if (!modified) return undefined;
  const time = new Date(modified).getTime();
  return Number.isNaN(time) ? undefined : time;
};

const byteSize = (entry: SortableEntry): number | undefined =>
  entry.catalogEntry?.byteSize;

const compareEntries = (
  left: SortableEntry,
  right: SortableEntry,
  state: SortState,
  collator: Intl.Collator,
): number => {
  if (state.key === 'name') {
    return collator.compare(left.displayName, right.displayName);
  }
  if (state.key === 'modified') {
    return compareWithMissingLast(modifiedTime(left), modifiedTime(right));
  }
  if (state.key === 'size') {
    return compareWithMissingLast(byteSize(left), byteSize(right));
  }
  // 'sharing' — kind is async; cannot resolve here, so leave input order.
  return 0;
};

/**
 * Sorts folders and files by `state`. Folders stay grouped before files in
 * both directions. Names compare naturally (`file2` before `file10`) and
 * case and accent insensitively using `locale` (the app language). Entries
 * without a value sort after the others when ascending, so they lead when
 * descending. Descending negates the comparator instead of reversing the
 * result, which keeps equal entries in input order in both directions.
 */
export function sortEntries(
  entries: readonly SortableEntry[],
  state: SortState,
  locale?: string,
): SortableEntry[] {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  const sign = state.direction === 'desc' ? -1 : 1;
  const compare = (left: SortableEntry, right: SortableEntry): number =>
    sign * compareEntries(left, right, state, collator);
  const folders = entries.filter((entry) => entry.kind === 'folder').sort(compare);
  const files = entries.filter((entry) => entry.kind === 'file').sort(compare);
  return [...folders, ...files];
}
