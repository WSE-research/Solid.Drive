/**
 * The own folders that changed most recently, for the Home overview of the
 * Google Drive style.
 *
 * @packageDocumentation
 */

import { isInsideStorage } from '@/infrastructure/solid/storageScope';
import { getTrashContainerUri } from '@/infrastructure/solid/trashPaths';
import { safeDecodeUriTail } from '@/features/onedrive-layout/formatting';
import type { CatalogEntry } from '@/types';

/**
 * How many folders the Home overview shows at most.
 *
 * @public
 */
export const RECENT_FOLDER_LIMIT = 8;

/**
 * A folder of the Home overview.
 *
 * @public
 */
export interface RecentFolder {
  /** The folder's container address. */
  uri: string;
  name: string;
  /** The newest modified date of the folder and the files directly in it, or undefined when none is known. */
  modified: string | undefined;
}

/**
 * What {@link recentFolders} needs.
 *
 * @public
 */
export interface RecentFoldersInput {
  /** The file rows of the user's catalog. */
  files: readonly CatalogEntry[];
  /** The folder rows of the user's catalog. */
  folders: readonly CatalogEntry[];
  storageRootUri: string | undefined;
}

interface Candidate {
  uri: string;
  time: number;
  modified: string | undefined;
  title: string;
}

const withSlash = (uri: string): string => (uri.endsWith('/') ? uri : `${uri}/`);

const timeOf = (modified: string | undefined): number => {
  const time = modified ? Date.parse(modified) : Number.NaN;
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
};

/**
 * The own folders that changed most recently, newest first, at most
 * `limit` of them.
 *
 * @remarks
 * - A folder is every folder row of the catalog and every folder a file
 *   row names as its parent (`sd:hasParent`), so a folder that holds
 *   uploaded files counts even without a row of its own.
 * - A folder's date is the newest modified date among its own row and the
 *   rows of the files directly in it.
 * - Only folders inside the storage root count, and neither the storage
 *   root itself (My Files) nor the Recycle bin or anything in it.
 * - A folder without any known date comes last; folders with the same
 *   date are ordered by name.
 *
 * @public
 */
export function recentFolders({ files, folders, storageRootUri }: RecentFoldersInput, limit = RECENT_FOLDER_LIMIT): RecentFolder[] {
  if (!storageRootUri) return [];
  const root = withSlash(storageRootUri);
  const trash = getTrashContainerUri(root);
  const isOwnFolder = (uri: string): boolean =>
    uri.endsWith('/') && uri !== root && isInsideStorage(uri, root) && !isInsideStorage(uri, trash);

  const candidates = new Map<string, Candidate>();
  const note = (uri: string, modified: string | undefined, title: string): void => {
    if (!isOwnFolder(uri)) return;
    const time = timeOf(modified);
    const known = candidates.get(uri);
    if (!known) {
      candidates.set(uri, { uri, time, modified: time === Number.NEGATIVE_INFINITY ? undefined : modified, title });
      return;
    }
    if (time > known.time) {
      known.time = time;
      known.modified = modified;
    }
    if (!known.title) known.title = title;
  };

  for (const folder of folders) note(folder.uri, folder.modified, folder.title);
  for (const file of files) {
    if (file.parentUri) note(file.parentUri, file.modified, '');
  }

  return [...candidates.values()]
    .map((candidate) => ({ ...candidate, name: candidate.title || safeDecodeUriTail(candidate.uri) }))
    .sort((left, right) => (right.time !== left.time ? right.time - left.time : left.name.localeCompare(right.name)))
    .slice(0, limit)
    .map(({ uri, name, modified }) => ({ uri, name, modified }));
}
