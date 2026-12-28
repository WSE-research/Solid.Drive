/**
 * @packageDocumentation
 * Reads what a WebID's own profile document says about that WebID.
 *
 * @remarks
 * LDO keeps every document it loads in one dataset, one named graph per
 * document, and its subject proxies (`useSubject`, `fromSubject`) read
 * across all graphs. Any loaded document, a contact's profile or a file's
 * metadata, can therefore make statements about someone else's WebID.
 * The functions here read a WebID's statements from one graph only: the
 * graph of the document the WebID itself points to. They are the only
 * place profile data is taken from the dataset; React code reaches them
 * through `useProfileFacts`.
 */

import { DataFactory } from "n3";
import type { DatasetCore } from "@rdfjs/types";
import { RDF_NAMESPACES } from "@/config";
import { documentUriOf, ownStatementsOf } from "@/infrastructure/solid/ownStatements";

const { namedNode } = DataFactory;

const FOAF_NAME = namedNode(`${RDF_NAMESPACES.FOAF}name`);
const VCARD_FN = namedNode(`${RDF_NAMESPACES.VCARD}fn`);
const FOAF_IMG = namedNode(`${RDF_NAMESPACES.FOAF}img`);
const FOAF_KNOWS = namedNode(`${RDF_NAMESPACES.FOAF}knows`);
const PIM_STORAGE = namedNode(`${RDF_NAMESPACES.PIM}storage`);
const DCAT_CATALOG = namedNode(`${RDF_NAMESPACES.DCAT}catalog`);

/**
 * What a profile document states about its own WebID. A plain, read-only
 * snapshot, not a live LDO object.
 *
 * @public
 */
export interface ProfileFacts {
  /** The WebID the facts are about. */
  readonly webId: string;
  /** The profile document the facts were read from. */
  readonly documentUri: string;
  /** `foaf:name` */
  readonly name?: string;
  /** `vcard:fn` */
  readonly fn?: string;
  /** `foaf:img` */
  readonly img?: string;
  /** `foaf:knows`, in document order, without duplicates */
  readonly knows: readonly string[];
  /** `pim:storage`, in document order, without duplicates */
  readonly storage: readonly string[];
  /**
   * `dcat:catalog` of the WebID, or else the one that earlier versions of
   * Solid.Drive stated about the profile document itself
   */
  readonly catalog?: string;
  /**
   * True when `catalog` is stated about the WebID; false or absent when it
   * is the profile document's or there is none
   */
  readonly catalogOnWebId?: boolean;
}

function parseHttpUrl(uri: string): URL | undefined {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return undefined;
  }
  return url.protocol === "https:" || url.protocol === "http:" ? url : undefined;
}

/**
 * Returns the URI of the document a WebID is defined in, or undefined for
 * anything that is not an `http(s)` URL.
 *
 * @remarks
 * Drops the fragment only; a query is part of the document's address
 * (`https://id.example/profile?user=alice#me`) and stays. The value is
 * also the name of the graph {@link readProfileFacts} reads, so a profile
 * must be loaded under exactly this string for LDO to store it there (see
 * {@link documentUriOf}). React code does that with `useProfileDocument`;
 * do not load a profile with `useResource(webId)`.
 *
 * @param webId - The WebID to locate
 *
 * @public
 */
export function profileDocumentUri(webId: string): string | undefined {
  return documentUriOf(webId);
}

/**
 * Reads the facts about `webId` from the graph of its own profile
 * document, and from nowhere else in `dataset`.
 *
 * @remarks
 * A statement about `webId` in any other graph is ignored, whoever made
 * it. IRI-valued properties accept only IRIs, and name properties only
 * literals. The catalog link is the one exception to "about `webId`":
 * without one on the WebID, the link that earlier versions of Solid.Drive
 * wrote about the profile document is read, from the same graph, so that
 * an upload does not add a second link next to it. Returns undefined when `webId` is missing or is not an
 * `http(s)` URL; otherwise always an object, with empty lists while the
 * document has not been loaded.
 *
 * @param dataset - The dataset documents are loaded into, one graph each
 * @param webId - The WebID to read
 *
 * @public
 */
export function readProfileFacts(
  dataset: DatasetCore,
  webId: string | undefined | null,
): ProfileFacts | undefined {
  const own = ownStatementsOf(dataset, webId);
  if (!webId || !own) return undefined;
  const webIdCatalog = own.iris(DCAT_CATALOG)[0];

  return {
    webId,
    documentUri: own.documentUri,
    name: own.literals(FOAF_NAME)[0],
    fn: own.literals(VCARD_FN)[0],
    img: own.iris(FOAF_IMG)[0],
    knows: own.iris(FOAF_KNOWS),
    storage: own.iris(PIM_STORAGE),
    catalog: webIdCatalog ?? ownStatementsOf(dataset, own.documentUri)?.iris(DCAT_CATALOG)[0],
    catalogOnWebId: webIdCatalog !== undefined,
  };
}

/**
 * Returns the storage root a profile declares: its first `pim:storage`
 * that is an `http(s)` URL.
 *
 * @remarks
 * Every caller that needs "the storage the profile names" goes through
 * this function, so pod discovery and later readers agree on the value.
 *
 * @param profile - Facts read by {@link readProfileFacts}
 *
 * @public
 */
export function profileStorageRoot(profile: ProfileFacts | undefined | null): string | undefined {
  return profile?.storage.find((uri) => parseHttpUrl(uri) !== undefined);
}
