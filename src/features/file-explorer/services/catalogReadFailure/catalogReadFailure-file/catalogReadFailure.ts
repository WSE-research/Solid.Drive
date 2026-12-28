/**
 * @packageDocumentation
 * The failure reasons a Recycle Bin service gives when it stopped because
 * the catalog could not be read completely, the lookup that lets a view
 * show them in the user's language, and the same for an upload or a new
 * folder that the catalog stopped.
 */

import type { TFunction } from "i18next";
import { CatalogReadError, type CatalogReadFailure } from "@/infrastructure/solid/catalogSnapshot";

/**
 * Failure reasons when the catalog could not be read completely, so the
 * folder (or the file that is held as one) was not moved: the server did not answer with it
 * (`unreadable`), part of it is not valid RDF (`damaged`), or the document
 * at its address is not a Solid.Drive catalog (`not-a-catalog`).
 *
 * @public
 */
export const CATALOG_NOT_READ_REASONS: Readonly<Record<CatalogReadFailure, string>> = {
  unreadable: "The catalog of your files could not be read, so nothing was moved to the Recycle bin. Try again later.",
  damaged:
    "Part of the catalog of your files cannot be read, so nothing was moved to the Recycle bin: the titles and descriptions of the files in it would be lost.",
  "not-a-catalog": "The document at the address of your catalog is not a Solid.Drive catalog, so nothing was moved to the Recycle bin.",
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

/**
 * Why the catalog stopped a write: one of the {@link CatalogReadFailure}s,
 * `unsafe-write` when the server offers no way to make the write
 * conditional, so it could overwrite another app's change, or
 * `kept-changing` when the catalog changed between the read and the write
 * in every attempt.
 *
 * @public
 */
export type CatalogWriteRefusal = CatalogReadFailure | "unsafe-write" | "kept-changing";

/**
 * The reason the catalog stopped a write, found on `error` or on one of
 * its causes (an upload wraps the catalog's error in its own), or `null`
 * when the write failed for another reason.
 *
 * @remarks
 * The errors are recognized by their `name` (`CatalogReadError`,
 * `NoWritePreconditionError`, `RdfDocumentKeptChangingError`), not by
 * `instanceof`, so that the message
 * does not depend on which copy of the catalog module threw them.
 *
 * @public
 */
export function catalogWriteRefusal(error: unknown): CatalogWriteRefusal | null {
  const seen = new Set<unknown>();
  for (let current = error; current instanceof Error && !seen.has(current); current = current.cause) {
    seen.add(current);
    if (current.name === "CatalogReadError" && "failure" in current) return (current as CatalogReadError).failure;
    if (current.name === "NoWritePreconditionError") return "unsafe-write";
    if (current.name === "RdfDocumentKeptChangingError") return "kept-changing";
  }
  return null;
}

/**
 * The translated text for an upload or a new folder that the catalog
 * stopped (`fileExplorer.catalogWriteRefused.*`), saying what is wrong
 * with the catalog, or `undefined` when `error` is not such a refusal, so
 * the caller can show its own message.
 *
 * @public
 */
export function catalogWriteRefusalMessage(error: unknown, translate: TFunction): string | undefined {
  const refusal = catalogWriteRefusal(error);
  return refusal ? translate(`fileExplorer.catalogWriteRefused.${refusal}`) : undefined;
}
