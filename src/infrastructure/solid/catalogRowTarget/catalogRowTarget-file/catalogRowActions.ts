/**
 * @packageDocumentation
 * The two Pod requests that the rule for catalog rows needs: listing a
 * file row's container before an action grants access to it or moves it,
 * and removing a refused row from the catalog without touching anything
 * else.
 */

import { DataFactory } from "n3";
import type { Store as N3Store } from "n3";
import { RDF_NAMESPACES } from "@/config";
import { changeCatalog } from "@/infrastructure/solid/catalog";
import { listContainerChildren } from "@/infrastructure/solid/containerListing";
import type { FetchFn } from "@/types/solid";
import { holdsOnlyTheFile, rowBinaryUri } from "./catalogRowTarget";
import type { RowTarget } from "./catalogRowTarget";

const { namedNode } = DataFactory;

const DCAT_DATASET = namedNode(`${RDF_NAMESPACES.DCAT}dataset`);
const DCAT_DISTRIBUTION = namedNode(`${RDF_NAMESPACES.DCAT}distribution`);

/**
 * Lists a file row's container and tells whether it holds that one file
 * (see {@link holdsOnlyTheFile}).
 *
 * @remarks
 * The listing bypasses the HTTP cache. A container that is gone holds no
 * file, so the answer is false for it too.
 *
 * @param target - A file target from `resolveCatalogRowTarget`
 * @param accessUrl - The row's `dcat:accessURL`
 * @param fetch - Authenticated fetch
 * @returns True when the container holds only the file
 * @throws Error if the container cannot be listed
 *
 * @public
 */
export async function containerHoldsOnlyTheFile(target: RowTarget, accessUrl: string | null | undefined, fetch: FetchFn): Promise<boolean> {
  if (target.kind !== "file") return false;
  const children = await listContainerChildren(target.containerUri, fetch, { missingAsEmpty: true });
  return holdsOnlyTheFile(target, rowBinaryUri(target, accessUrl), children);
}

/**
 * Takes one row's own statements out of the store: the links to it as a
 * dataset, its statements, and those of each distribution that only it
 * names. Returns false when the store holds nothing of the row.
 *
 * @internal
 */
function removeRowStatements(store: N3Store, catalogUri: string, rowUri: string): false | void {
  const row = namedNode(rowUri);
  const links = store.getQuads(null, DCAT_DATASET, row, null);
  const statements = store.getQuads(row, null, null, null);
  if (links.length === 0 && statements.length === 0) return false;

  // A distribution is the row's own only when no other subject names it as
  // its distribution, it is no row itself, and it is not the catalog.
  const ownDistributions = store
    .getObjects(row, DCAT_DISTRIBUTION, null)
    .filter((distribution) => distribution.termType === "NamedNode" || distribution.termType === "BlankNode")
    .filter((distribution) => distribution.value !== catalogUri && distribution.value !== rowUri)
    .filter((distribution) => store.getQuads(null, DCAT_DATASET, distribution, null).length === 0)
    .filter((distribution) => store.getSubjects(DCAT_DISTRIBUTION, distribution, null).every((subject) => subject.equals(row)));

  store.removeQuads(links);
  store.removeQuads(statements);
  for (const distribution of ownDistributions) {
    store.removeQuads(store.getQuads(distribution, null, null, null));
  }
}

/**
 * Removes one row from the catalog and nothing else.
 *
 * @remarks
 * Used to take a row out of the owner's list that the rule for catalog
 * rows refuses. Unlike `removeFromCatalog`, which is for a file or folder
 * that was moved or deleted, it records no tombstone and touches no
 * deletion log: nothing was deleted, so a later restore, or Solid.Sync
 * listing the same file again under the row's tag, must not be held back.
 *
 * Removed are the statements that link the row as a dataset (from the
 * catalog or any other subject), the row's own statements, and those of
 * each of its distributions that no other subject names and that is no
 * row itself. Statements of other rows stay, even where they name this
 * row (`sd:hasParent`, for example).
 *
 * The change goes through the catalog's own write (`changeCatalog`): in
 * the catalog's write queue, from a read that accepts Turtle and JSON-LD,
 * as a patch where the server takes one, otherwise as a conditional PUT.
 * A catalog that could not be read completely is left as it is.
 *
 * @param catalogUri - The owner's catalog
 * @param rowUri - The row to remove, exactly as the catalog names it
 * @param fetch - Authenticated fetch
 * @throws `CatalogReadError` if the catalog cannot be read, is damaged, or
 * is not a catalog, and the errors of `updateRdfDocument` if it cannot be
 * written
 *
 * @public
 */
export async function removeCatalogRow(catalogUri: string, rowUri: string, fetch: FetchFn): Promise<void> {
  await changeCatalog(catalogUri, fetch, (store) => removeRowStatements(store, catalogUri, rowUri));
}
