/**
 * @packageDocumentation
 * The failure reasons a Recycle Bin service gives when it stopped because
 * the catalog could not be read completely, and the lookup that lets a
 * view show them in the user's language.
 */

import { CatalogReadError, type CatalogReadFailure } from "@/infrastructure/solid/catalogSnapshot";

/**
 * Failure reasons when the catalog could not be read completely, so the
 * folder (or the file that is held as one) was not moved: the server did not answer with it
 * (`unreadable`), part of it is not valid RDF (`damaged`), or the document
 * at its address holds no RDF statement (`not-a-catalog`).
 *
 * @public
 */
export const CATALOG_NOT_READ_REASONS: Readonly<Record<CatalogReadFailure, string>> = {
  unreadable: "The catalog of your files could not be read, so nothing was moved to the Recycle bin. Try again later.",
  damaged:
    "Part of the catalog of your files cannot be read, so nothing was moved to the Recycle bin: the titles and descriptions of the files in it would be lost.",
  "not-a-catalog": "The document at the address of your catalog is not a catalog, so nothing was moved to the Recycle bin.",
};

/**
 * The reason for an error of `readWholeCatalog`. Anything else that went
 * wrong while reading counts as `unreadable`.
 *
 * @public
 */
export function catalogNotReadReason(error: unknown): string {
  return CATALOG_NOT_READ_REASONS[error instanceof CatalogReadError ? error.failure : "unreadable"];
}

/**
 * The kind of catalog failure a reason stands for, or `null` for any
 * other reason.
 *
 * @public
 */
export function catalogReadFailureOfReason(reason: string): CatalogReadFailure | null {
  const failures = Object.keys(CATALOG_NOT_READ_REASONS) as CatalogReadFailure[];
  return failures.find((failure) => CATALOG_NOT_READ_REASONS[failure] === reason) ?? null;
}
