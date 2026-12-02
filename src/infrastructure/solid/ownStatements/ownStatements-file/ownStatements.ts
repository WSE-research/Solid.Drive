/**
 * @packageDocumentation
 * Reads what a resource's own document says about that resource, and
 * nothing any other loaded document says about it.
 *
 * @remarks
 * LDO keeps every document it loads in one dataset, one named graph per
 * document, and its subject objects (`useSubject`, `fromSubject`) read
 * across all graphs. Any loaded document can therefore make statements
 * about a resource that lives elsewhere: about a person's WebID, or about
 * a file's `index.ttl`. The functions here read only the graph of the
 * document the resource URI itself points to. Every reader of profile
 * data and of file metadata is built on them.
 *
 * LDO adds statements of its own to the graphs of containers
 * (`ldp:contains` and `rdf:type`, for every resource it reads below them).
 * They are not statements of the document, so do not read those two
 * predicates through this module.
 */

import { DataFactory } from "n3";
import type { DatasetCore, Term } from "@rdfjs/types";

const { namedNode } = DataFactory;

/**
 * Returns the URL of the document a resource URI lies in: the URI without
 * its fragment, in the URL parser's normal form. Undefined for anything
 * that is not an `http(s)` URL.
 *
 * @remarks
 * The result doubles as the name of the graph LDO stores that document
 * in, provided the document is loaded under this same string. LDO names a
 * graph after its resource's `uri`: for a document that is not a container
 * it parses the string, drops the fragment and serialises it again, which
 * leaves this value unchanged; for a container it keeps the string exactly
 * as given. A query stays part of the name in both cases, so it is kept
 * here too. Code that loads a document in order to read it with
 * {@link ownStatementsOf} loads it under this value, not under the
 * resource URI with its fragment.
 *
 * @param resourceUri - A WebID, a metadata document, or any other resource URI
 *
 * @public
 */
export function documentUriOf(resourceUri: string): string | undefined {
  let url: URL;
  try {
    url = new URL(resourceUri);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  url.hash = "";
  return url.toString();
}

/**
 * Returns the names of the graphs that can hold the resource's own
 * document, the usual one first. Empty for anything that is not an
 * `http(s)` URL.
 *
 * @remarks
 * LDO fills a graph only with what a fetch of the graph's own name
 * returned. The first name is the document's address
 * ({@link documentUriOf}), which is where a document loaded under that
 * address lands. The second is the resource URI exactly as written: a
 * container that some code loaded under that string (LDO keeps a
 * container's string verbatim, fragment included) is stored there, and a
 * fetch of that string is a fetch of the same document. A graph under any
 * other name, also one that differs only in its query, is somebody else's
 * document and is never read.
 *
 * @param resourceUri - The resource whose document is meant
 *
 * @public
 */
export function ownGraphUrisOf(resourceUri: string): string[] {
  const documentUri = documentUriOf(resourceUri);
  return documentUri ? [...new Set([documentUri, resourceUri])] : [];
}

/**
 * The ways the document may spell the resource: as the caller wrote it,
 * and as a relative IRI in the document resolves (document URL plus
 * fragment). They differ only when the caller's spelling is not in normal
 * form, for example a host in upper case.
 *
 * @internal
 */
function spellingsOf(resourceUri: string, documentUri: string): Term[] {
  const fragmentStart = resourceUri.indexOf("#");
  const relativeSpelling = fragmentStart < 0 ? documentUri : `${documentUri}${resourceUri.slice(fragmentStart)}`;
  return [...new Set([resourceUri, relativeSpelling])].map((spelling) => namedNode(spelling));
}

/**
 * The statements one document makes about one resource it defines.
 *
 * @public
 */
export interface OwnStatements {
  /** The document the statements are read from; also the name of its graph. */
  readonly documentUri: string;
  /** IRI values of `predicate`, in document order, without duplicates. */
  iris(predicate: Term): string[];
  /** Literal values of `predicate`, in document order, without duplicates. */
  literals(predicate: Term): string[];
}

/**
 * Gives access to what the document of `resourceUri` states about
 * `resourceUri`, and to nothing else in `dataset`.
 *
 * @remarks
 * Reads the graphs {@link ownGraphUrisOf} names. A statement about the
 * resource in any other graph is ignored, whoever made it. Returns
 * undefined when `resourceUri` is missing or is not an `http(s)` URL; the
 * lists are empty while the document is not loaded.
 *
 * @param dataset - The dataset documents are loaded into, one graph each
 * @param resourceUri - The resource to read about
 *
 * @public
 */
export function ownStatementsOf(
  dataset: DatasetCore,
  resourceUri: string | undefined | null,
): OwnStatements | undefined {
  if (!resourceUri) return undefined;
  const documentUri = documentUriOf(resourceUri);
  if (!documentUri) return undefined;

  const graphs = ownGraphUrisOf(resourceUri).map((graphUri) => namedNode(graphUri));
  const subjects = spellingsOf(resourceUri, documentUri);

  const objects = (predicate: Term, termType: "NamedNode" | "Literal"): string[] => {
    const values: string[] = [];
    for (const graph of graphs) {
      for (const subject of subjects) {
        for (const quad of dataset.match(subject, predicate, null, graph)) {
          if (quad.object.termType === termType && !values.includes(quad.object.value)) {
            values.push(quad.object.value);
          }
        }
      }
    }
    return values;
  };

  return {
    documentUri,
    iris: (predicate) => objects(predicate, "NamedNode"),
    literals: (predicate) => objects(predicate, "Literal"),
  };
}
