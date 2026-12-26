/**
 * Turns the user's stars into the items a starred list shows.
 *
 * @packageDocumentation
 */

import { isFolderEntry } from '@/infrastructure/solid/catalog';
import { starKey, type StarRecord } from '@/infrastructure/solid/starredItems';
import { isInsideStorage } from '@/infrastructure/solid/storageScope';
import { getTrashContainerUri } from '@/infrastructure/solid/trashPaths';
import { containerUriFromCatalogUri, safeDecodeUriTail } from '@/features/onedrive-layout/formatting';
import type { CatalogEntry } from '@/types';

/**
 * One item of a starred list.
 *
 * @public
 */
export interface StarredItem {
  /** The starred address: a file's container, a folder, or a plain file. */
  uri: string;
  kind: 'file' | 'folder';
  name: string;
  /** When the item was last modified, as far as it is known. */
  modified: string | undefined;
  /** When the item was starred. */
  starredAt: string | undefined;
  /** The contact who shared the item, or undefined for the user's own item. */
  sharedBy: string | undefined;
  /** The catalog row the item was found through: the user's own, or the contact's. Undefined for a plain file or folder. */
  row: CatalogEntry | undefined;
}

/**
 * What a check of an own item outside the catalog found: it is there (2xx),
 * or it is not or cannot be read (401, 403, 404, 410).
 *
 * @public
 */
export type StarProbe = { found: true; modified: string | undefined } | { found: false };

/**
 * What {@link resolveStarredItems} needs.
 *
 * @public
 */
export interface ResolveStarredItemsInput {
  stars: readonly StarRecord[];
  storageRootUri: string | undefined;
  /** The user's own catalog rows, files and folders. */
  ownRows: readonly CatalogEntry[];
  /** Checks of own items that are not in the catalog, by address. */
  probes: ReadonlyMap<string, StarProbe>;
  /** The items each contact shares with the user and the user can open, by contact WebID. */
  shared: ReadonlyMap<string, readonly CatalogEntry[]>;
}

/**
 * The items to list, newest star first, and the own items outside the
 * catalog that still need a check.
 *
 * @public
 */
export interface ResolvedStarredItems {
  items: StarredItem[];
  /** Own starred addresses that are not in the catalog and have not been checked yet. */
  unchecked: string[];
}

/** The address a catalog row stands for, and whether it is a folder. */
function rowTarget(row: CatalogEntry): { key: string; kind: 'file' | 'folder' } {
  const kind = isFolderEntry(row) ? 'folder' : 'file';
  return { key: starKey(kind === 'folder' ? row.uri : containerUriFromCatalogUri(row.uri)), kind };
}

function fromRow(star: StarRecord, row: CatalogEntry, kind: 'file' | 'folder', sharedBy: string | undefined): StarredItem {
  return {
    uri: star.itemUri,
    kind,
    name: row.title || safeDecodeUriTail(containerUriFromCatalogUri(row.uri)),
    modified: row.modified || undefined,
    starredAt: star.created,
    sharedBy,
    row,
  };
}

function byNewestStar(a: StarredItem, b: StarredItem): number {
  const aTime = a.starredAt ? Date.parse(a.starredAt) : Number.NEGATIVE_INFINITY;
  const bTime = b.starredAt ? Date.parse(b.starredAt) : Number.NEGATIVE_INFINITY;
  if (aTime !== bTime) return bTime - aTime;
  return a.name.localeCompare(b.name);
}

/**
 * Resolves the stars into the items to list.
 *
 * @remarks
 * - An own item (inside the storage root) is listed while its catalog row
 *   is there. An item in the Recycle Bin has none, so it is not listed,
 *   and it is listed again once restored. An own item that Solid.Drive did
 *   not catalog (a plain file or folder) is listed when a check found it.
 * - An item shared by a contact is listed while the contact's catalog
 *   offers it and the user can open it. One the user can no longer open is
 *   left out; its star stays.
 * - Nothing in the Recycle Bin's own container is listed.
 *
 * @public
 */
export function resolveStarredItems({ stars, storageRootUri, ownRows, probes, shared }: ResolveStarredItemsInput): ResolvedStarredItems {
  const own = new Map<string, { row: CatalogEntry; kind: 'file' | 'folder' }>();
  for (const row of ownRows) {
    const { key, kind } = rowTarget(row);
    own.set(key, { row, kind });
  }
  const sharedByKey = new Map<string, { row: CatalogEntry; kind: 'file' | 'folder'; contact: string }>();
  for (const [contact, rows] of shared) {
    for (const row of rows) {
      const { key, kind } = rowTarget(row);
      if (!sharedByKey.has(key)) sharedByKey.set(key, { row, kind, contact });
    }
  }
  const trash = storageRootUri ? getTrashContainerUri(storageRootUri) : undefined;

  const items: StarredItem[] = [];
  const unchecked: string[] = [];
  for (const star of stars) {
    const isOwn = !!storageRootUri && isInsideStorage(star.itemUri, storageRootUri);
    if (!isOwn) {
      const match = sharedByKey.get(star.itemUri);
      if (match) items.push(fromRow(star, match.row, match.kind, match.contact));
      continue;
    }
    if (trash && isInsideStorage(star.itemUri, trash)) continue;
    const match = own.get(star.itemUri);
    if (match) {
      items.push(fromRow(star, match.row, match.kind, undefined));
      continue;
    }
    const probe = probes.get(star.itemUri);
    if (!probe) {
      unchecked.push(star.itemUri);
      continue;
    }
    if (!probe.found) continue;
    items.push({
      uri: star.itemUri,
      kind: star.itemUri.endsWith('/') ? 'folder' : 'file',
      name: safeDecodeUriTail(star.itemUri),
      modified: probe.modified,
      starredAt: star.created,
      sharedBy: undefined,
      row: undefined,
    });
  }
  return { items: items.sort(byNewestStar), unchecked };
}
