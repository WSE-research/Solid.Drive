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
import type { DatasetCore, Term } from "@rdfjs/types";
import { RDF_NAMESPACES } from "@/config";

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
  /** `dcat:catalog` */
  readonly catalog?: string;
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
 * Drops fragment and query, the way LDO names the graph a fetched
 * document is stored in (`normalizeUri` of its Solid plugin), so the
 * result can be used as that graph's name.
 *
 * @param webId - The WebID to locate
 *
 * @public
 */
export function profileDocumentUri(webId: string): string | undefined {
  const url = parseHttpUrl(webId);
  if (!url) return undefined;
  url.hash = "";
  url.search = "";
  return url.toString();
}

function objectsOf(
  dataset: DatasetCore,
  subject: Term,
  predicate: Term,
  graph: Term,
  termType: "NamedNode" | "Literal",
): string[] {
  const values: string[] = [];
  for (const quad of dataset.match(subject, predicate, null, graph)) {
    if (quad.object.termType === termType && !values.includes(quad.object.value)) {
      values.push(quad.object.value);
    }
  }
  return values;
}

/**
 * Reads the facts about `webId` from the graph of its own profile
 * document, and from nowhere else in `dataset`.
 *
 * @remarks
 * A statement about `webId` in any other graph is ignored, whoever made
 * it. IRI-valued properties accept only IRIs, and name properties only
 * literals. Returns undefined when `webId` is missing or is not an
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
  if (!webId) return undefined;
  const documentUri = profileDocumentUri(webId);
  if (!documentUri) return undefined;

  const subject = namedNode(webId);
  const graph = namedNode(documentUri);
  const iris = (predicate: Term) => objectsOf(dataset, subject, predicate, graph, "NamedNode");
  const literals = (predicate: Term) => objectsOf(dataset, subject, predicate, graph, "Literal");

  return {
    webId,
    documentUri,
    name: literals(FOAF_NAME)[0],
    fn: literals(VCARD_FN)[0],
    img: iris(FOAF_IMG)[0],
    knows: iris(FOAF_KNOWS),
    storage: iris(PIM_STORAGE),
    catalog: iris(DCAT_CATALOG)[0],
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
