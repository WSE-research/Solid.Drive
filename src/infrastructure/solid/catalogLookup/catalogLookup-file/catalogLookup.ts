/**
 * @packageDocumentation
 * Finds one specific row in a catalog by its dataset URI, instead of
 * parsing the whole document into a list a caller has to search itself.
 */

import { readCatalog } from "@/infrastructure/solid/catalog";
import type { FetchFn, CatalogEntry } from "@/types";

/**
 * Reads a catalog and returns the entry whose `uri` matches
 * `instanceUri`, or `null` if the catalog can't be read or has no such
 * row.
 *
 * @remarks
 * Reads with `readCatalog`, like the file list: Turtle preferred, JSON-LD
 * accepted, past the HTTP cache, rows only of the catalog itself. Of a
 * damaged catalog, the rows before the damaged part are searched.
 *
 * @public
 */
export async function findCatalogEntry(
  catalogUri: string,
  instanceUri: string,
  fetch: FetchFn,
): Promise<CatalogEntry | null> {
  const { entries } = await readCatalog(catalogUri, fetch);
  return entries.find((entry) => entry.uri === instanceUri) ?? null;
}
