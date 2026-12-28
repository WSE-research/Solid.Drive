/**
 * @packageDocumentation
 * The one way React code reads a file's metadata from the LDO dataset:
 * what the file's own `index.ttl` states about it.
 *
 * @remarks
 * Use this hook instead of `useSubject(CatalogEntryShShapeType, metadataUri)`.
 * LDO's subject objects merge every loaded document, so another person's
 * document could give one of the user's files a different name, type or
 * publisher, and the card's Share and Delete would then act on a file
 * other than the one its label names.
 */

import { useDocumentFacts } from "@/shared/hooks/useDocumentFacts";
import { readFileMetadata } from "@/infrastructure/solid/fileMetadata";
import type { FileMetadata } from "@/infrastructure/solid/fileMetadata";

export type { FileMetadata };

/**
 * Returns what the metadata document `metadataUri` states about the file,
 * and re-renders when those statements change.
 *
 * @remarks
 * The hook only reads; the caller loads the document with
 * `useResource(metadataUri)`. The returned object keeps its identity until
 * a field changes.
 *
 * @param metadataUri - The file's metadata document, `<container>index.ttl`
 * @returns The metadata, without any field until the document is loaded,
 * or undefined when `metadataUri` is missing or is not an `http(s)` URL
 *
 * @public
 */
export function useFileMetadata(metadataUri: string | undefined | null): FileMetadata | undefined {
  return useDocumentFacts(metadataUri, readFileMetadata);
}
