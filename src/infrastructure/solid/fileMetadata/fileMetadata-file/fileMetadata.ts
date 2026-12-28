/**
 * @packageDocumentation
 * Reads a file's or folder's metadata from the LDO dataset: what the
 * resource's own document says about it, and nothing else.
 *
 * @remarks
 * A file's label, type, size, dates and publisher decide what a file card
 * shows and what is written into a shared-catalog row or a trash record.
 * LDO's subject objects (`useSubject(CatalogEntryShShapeType, …)`) merge
 * every loaded document, so another person's document could relabel a
 * file. The functions here read through `ownStatementsOf`: a file's
 * metadata from its own `index.ttl`, a container's modified date from the
 * container's own listing. They are the only place file metadata is taken
 * from the dataset.
 *
 * {@link setFileDescription} is the one writer here: it changes the
 * description in the file's own `index.ttl` on the Pod, not in the dataset.
 */

import { DataFactory, Parser as N3Parser } from "n3";
import type { DatasetCore } from "@rdfjs/types";
import type { FetchFn } from "@/types";
import { RDF_NAMESPACES } from "@/config";
import { ownStatementsOf } from "@/infrastructure/solid/ownStatements";
import { updateRdfDocument } from "@/infrastructure/solid/rdfDocumentUpdate";
import { serializeTurtle } from "@/infrastructure/solid/rdfUtils";

const { namedNode, literal, quad } = DataFactory;

const SCHEMA_NAME = namedNode(`${RDF_NAMESPACES.SCHEMA}name`);
const SCHEMA_DESCRIPTION = namedNode(`${RDF_NAMESPACES.SCHEMA}description`);
const SCHEMA_ENCODING_FORMAT = namedNode(`${RDF_NAMESPACES.SCHEMA}encodingFormat`);
const SCHEMA_CONTENT_SIZE = namedNode(`${RDF_NAMESPACES.SCHEMA}contentSize`);
const SCHEMA_UPLOAD_DATE = namedNode(`${RDF_NAMESPACES.SCHEMA}uploadDate`);
const SCHEMA_DATE_MODIFIED = namedNode(`${RDF_NAMESPACES.SCHEMA}dateModified`);
const SCHEMA_PUBLISHER = namedNode(`${RDF_NAMESPACES.SCHEMA}publisher`);
const SCHEMA_IS_PART_OF = namedNode(`${RDF_NAMESPACES.SCHEMA}isPartOf`);
const DCTERMS_MODIFIED = namedNode(`${RDF_NAMESPACES.DCTERMS}modified`);
const POSIX_MTIME = namedNode(`${RDF_NAMESPACES.POSIX}mtime`);

/**
 * What a file's metadata document (`index.ttl`) states about the file. A
 * plain, read-only snapshot, not a live LDO object.
 *
 * @public
 */
export interface FileMetadata {
  /** The metadata document the facts are about and were read from. */
  readonly metadataUri: string;
  /** `schema:name` */
  readonly name?: string;
  /** `schema:description` */
  readonly description?: string;
  /** `schema:encodingFormat`, the media type */
  readonly encodingFormat?: string;
  /** `schema:contentSize`, in bytes, as written */
  readonly contentSize?: string;
  /** `schema:uploadDate` */
  readonly uploadDate?: string;
  /** `schema:dateModified` */
  readonly dateModified?: string;
  /** `schema:publisher`, a WebID */
  readonly publisher?: string;
  /** `schema:isPartOf` */
  readonly isPartOf?: string;
}

/**
 * Reads a file's metadata from the graph of its own metadata document,
 * and from nowhere else in `dataset`.
 *
 * @remarks
 * A statement about the file in any other graph is ignored, whoever made
 * it. Text properties accept only literals, `publisher` and `isPartOf`
 * only IRIs. Returns undefined when `metadataUri` is missing or is not an
 * `http(s)` URL; otherwise always an object, without any field while the
 * document has not been loaded or does not exist.
 *
 * @param dataset - The dataset documents are loaded into, one graph each
 * @param metadataUri - The file's metadata document, `<container>index.ttl`
 *
 * @public
 */
export function readFileMetadata(
  dataset: DatasetCore,
  metadataUri: string | undefined | null,
): FileMetadata | undefined {
  const own = ownStatementsOf(dataset, metadataUri);
  if (!metadataUri || !own) return undefined;

  return {
    metadataUri,
    name: own.literals(SCHEMA_NAME)[0],
    description: own.literals(SCHEMA_DESCRIPTION)[0],
    encodingFormat: own.literals(SCHEMA_ENCODING_FORMAT)[0],
    contentSize: own.literals(SCHEMA_CONTENT_SIZE)[0],
    uploadDate: own.literals(SCHEMA_UPLOAD_DATE)[0],
    dateModified: own.literals(SCHEMA_DATE_MODIFIED)[0],
    publisher: own.iris(SCHEMA_PUBLISHER)[0],
    isPartOf: own.iris(SCHEMA_IS_PART_OF)[0],
  };
}

/**
 * Reads when a container or file was last modified, as an ISO timestamp,
 * from the resource's own document.
 *
 * @remarks
 * Solid servers describe a container in its own listing with
 * `dcterms:modified` and, on some servers, a POSIX `stat:mtime` in unix
 * seconds. `dcterms:modified` is preferred. Returns undefined when neither
 * is stated there, when `mtime` is not a number, or while the resource has
 * not been loaded. What any other loaded document says about the resource
 * is ignored.
 *
 * @param dataset - The dataset documents are loaded into, one graph each
 * @param resourceUri - The container or file
 *
 * @public
 */
export function readResourceModified(
  dataset: DatasetCore,
  resourceUri: string | undefined | null,
): string | undefined {
  const own = ownStatementsOf(dataset, resourceUri);
  if (!own) return undefined;

  const modified = own.literals(DCTERMS_MODIFIED)[0];
  if (modified) return modified;

  const mtime = own.literals(POSIX_MTIME)[0];
  if (!mtime) return undefined;
  const seconds = Number(mtime);
  if (Number.isNaN(seconds)) return undefined;
  return new Date(seconds * 1000).toISOString();
}

/**
 * Parameters for {@link setFileDescription}.
 *
 * @public
 */
export interface SetFileDescriptionParams {
  /** The file's metadata document, `<container>index.ttl` */
  metadataUri: string;
  /** The new description; blank removes it */
  description: string;
  /** Authenticated fetch function */
  fetch: FetchFn;
}

/**
 * Result of {@link setFileDescription}.
 *
 * @public
 */
export interface SetFileDescriptionResult {
  /** False when the document does not exist or does not describe the file, so nothing was written */
  updated: boolean;
}

/**
 * Parses a metadata document for a write. Unlike the catalog, a document
 * that does not parse in full is not rewritten from what could be read:
 * the write fails instead of dropping statements.
 *
 * @internal
 */
function parseMetadataDocument(text: string, documentUri: string) {
  return { quads: new N3Parser({ baseIRI: documentUri }).parse(text), damaged: false };
}

/**
 * Sets `schema:description` in a file's own `index.ttl`, replacing every
 * value it had, or removes it when the description is blank.
 *
 * @remarks
 * Writes only to `metadataUri`, through the conflict-safe read-modify-write
 * of `updateRdfDocument`: the document is read from the Pod, so the change
 * replaces what is stored there, not what some loaded copy says, and a
 * concurrent writer's statements are kept. A missing document, or one
 * that says nothing about the file, is left alone (`updated` is false):
 * this never creates a metadata document.
 *
 * @throws Error if the document cannot be read, parsed, or written.
 *
 * @public
 */
export async function setFileDescription(params: SetFileDescriptionParams): Promise<SetFileDescriptionResult> {
  const { metadataUri, description, fetch } = params;
  const text = description.trim();
  const file = namedNode(metadataUri);

  let updated = false;
  await updateRdfDocument(
    metadataUri,
    fetch,
    (store, { exists }) => {
      // The mutation runs again on a retry, against the document read again.
      updated = false;
      if (!exists || store.countQuads(file, null, null, null) === 0) return false;

      store.removeQuads(store.getQuads(file, SCHEMA_DESCRIPTION, null, null));
      if (text) store.addQuad(quad(file, SCHEMA_DESCRIPTION, literal(text)));
      updated = true;
    },
    {
      parse: parseMetadataDocument,
      serialize: (quads) => serializeTurtle(quads, { schema: RDF_NAMESPACES.SCHEMA, xsd: RDF_NAMESPACES.XSD }),
    },
  );
  return { updated };
}
