/**
 * Finds the catalog row of a file or folder by the name a person knows it by.
 *
 * @packageDocumentation
 */

import { INDEX_FILE } from "@/config";
import { resourceFileName } from "@/infrastructure/solid/catalog";
import type { CatalogEntry } from "@/types";

/**
 * Checks whether the catalog entry's title or stored file name matches
 * `fileName`. Supports both the current container layout and the legacy
 * lowercase container layout (e.g. `my-report.txt/My%20Report.txt`).
 *
 * @public
 */
export function entryHasFileName(entry: CatalogEntry, fileName: string): boolean {
  return entry.title === fileName || resourceFileName(entry.accessURL) === fileName;
}

/**
 * Returns the catalog row of a file named `fileName` directly in `folderUri`,
 * or undefined if there is none.
 *
 * @public
 */
export function findFileInFolder(entries: readonly CatalogEntry[], folderUri: string, fileName: string): CatalogEntry | undefined {
  const folder = folderUri.endsWith("/") ? folderUri : `${folderUri}/`;
  return entries.find((entry) => folderOfFile(entry) === folder && entryHasFileName(entry, fileName));
}

/**
 * Finds a folder with the given `title` directly within `parentUri`
 * and returns its URL, or `undefined` if no match exists.
 * The `folderTitles` map contains folder URLs and their catalog titles,
 * allowing folders with legacy lowercase container names to be found
 * as well (e.g. `my-photos/` with the title `My Photos`).
 *
 * @public
 */
export function findFolderInFolder(
  folderTitles: ReadonlyMap<string, string>,
  parentUri: string,
  title: string,
): string | undefined {
  const parent = parentUri.endsWith("/") ? parentUri : `${parentUri}/`;
  for (const [folderUri, folderTitle] of folderTitles) {
    if (folderTitle === title && folderUri !== parent && parentOf(folderUri) === parent) return folderUri;
  }
  return undefined;
}

/** The folder a file row's own container lies in, or undefined for a row that is not a file. */
function folderOfFile(entry: CatalogEntry): string | undefined {
  const descriptionSuffix = `/${INDEX_FILE}`;
  if (!entry.uri.endsWith(descriptionSuffix)) return undefined;
  return parentOf(entry.uri.slice(0, -INDEX_FILE.length));
}

/** The container a container URL (ending in `/`) lies in. */
function parentOf(containerUri: string): string {
  return containerUri.slice(0, containerUri.lastIndexOf("/", containerUri.length - 2) + 1);
}
