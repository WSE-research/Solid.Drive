/**
 * Folders a contact shares, as the Shared view opens them: which rows a
 * folder holds, and the path of folders that leads to it.
 *
 * @packageDocumentation
 */

import { isFolderEntry } from '@/infrastructure/solid/catalog';
import {
  containerUriFromCatalogUri,
  safeDecodeUriTail,
} from '@/features/onedrive-layout/formatting';
import type { CatalogEntry } from '@/types';

/**
 * One folder of the path shown above an open folder.
 *
 * @public
 */
export interface SharedFolderCrumb {
  /** The folder's address, as the Shared view opens it. */
  uri: string;
  /** The folder's name. */
  title: string;
}

// Deeper paths are cut at the folder nearest the root. A catalog whose
// rows name each other as parents in a circle stops there too.
const MAX_TRAIL_DEPTH = 64;

/**
 * True when both addresses name the same resource once written in normal
 * form (host in lower case, no default port). An address that is not a
 * URL matches only as written.
 *
 * @public
 */
export function isSameAddress(left: string, right: string): boolean {
  try {
    return new URL(left).href === new URL(right).href;
  } catch {
    return left === right;
  }
}

/**
 * The address a folder row opens: the folder itself, also for a row that
 * names the folder's `index.ttl` as a contact's shared catalog does.
 *
 * @public
 */
export const folderUriOfEntry = (entry: CatalogEntry): string => containerUriFromCatalogUri(entry.uri);

/**
 * The rows directly in `folderUri`: those whose parent (`sd:hasParent`) it is.
 *
 * @public
 */
export function entriesInFolder(entries: readonly CatalogEntry[], folderUri: string): CatalogEntry[] {
  return entries.filter((entry) => !!entry.parentUri && isSameAddress(entry.parentUri, folderUri));
}

/**
 * The rows of one contact to show at the top of the With-you list: those
 * whose parent folder the rows do not list. What is inside a folder the
 * contact shares is shown when the folder is opened, as in OneDrive, Google
 * Drive and Dropbox, not next to the folder.
 *
 * @remarks
 * A file the contact also shared on its own is shown only inside the
 * folder then, since the rows do not tell an own share from a file that is
 * readable through its folder.
 *
 * @public
 */
export function topLevelEntries(entries: readonly CatalogEntry[]): CatalogEntry[] {
  const folders = entries.filter(isFolderEntry).map(folderUriOfEntry);
  return entries.filter(
    (entry) => !entry.parentUri || !folders.some((folder) => isSameAddress(folder, entry.parentUri as string)),
  );
}

/**
 * The folders from the outermost one the rows list down to `folderUri`,
 * following each folder row's parent. Empty when no row is `folderUri`'s.
 *
 * @remarks
 * The path ends at the first parent the rows do not list, such as the
 * contact's storage root or a folder the contact does not share.
 *
 * @public
 */
export function folderTrail(entries: readonly CatalogEntry[], folderUri: string): SharedFolderCrumb[] {
  const folders = entries.filter(isFolderEntry);
  const trail: SharedFolderCrumb[] = [];
  let current: string | undefined = folderUri;
  while (current && trail.length < MAX_TRAIL_DEPTH) {
    const address: string = current;
    if (trail.some((crumb) => isSameAddress(crumb.uri, address))) break;
    const folder = folders.find((entry) => isSameAddress(folderUriOfEntry(entry), address));
    if (!folder) break;
    trail.unshift({ uri: folderUriOfEntry(folder), title: folder.title || safeDecodeUriTail(folder.uri) });
    current = folder.parentUri;
  }
  return trail;
}
