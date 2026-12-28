/**
 * @packageDocumentation
 * Reads the immediate children of a Solid container.
 */

import { Parser } from "n3";
import type { FetchFn } from "@/types";
import { RDF_NAMESPACES, CONTENT_TYPES } from "@/config";

const LDP_CONTAINS = `${RDF_NAMESPACES.LDP}contains`;
const ACCEPT_TURTLE: HeadersInit = { Accept: CONTENT_TYPES.TURTLE };

/**
 * Options for {@link listContainerChildren}.
 *
 * @public
 */
export interface ListContainerChildrenOptions {
  /**
   * Answer with an empty list when the server says the container does not
   * exist (404 or 410), instead of throwing. Only for a caller to which
   * "nothing is there" and "nothing is in it" lead to the same harmless
   * outcome, such as a delete that may run twice. Every other failure
   * still throws.
   */
  missingAsEmpty?: boolean;
}

/**
 * Reads `ldp:contains` triples from a container's Turtle representation and
 * returns the absolute URIs of every immediate child.
 *
 * @remarks
 * A listing that could not be read is not an empty container. A caller that
 * copies a tree and then deletes the source would otherwise delete what it
 * never copied, so every answer except 2xx, and a 2xx answer that is not
 * valid Turtle, throws.
 *
 * The request bypasses the HTTP cache: callers decide from a listing what
 * to copy, what to delete, and whether a place is free, so it must be the
 * server's current one, not one a cache kept from before.
 *
 * @throws Error if the request fails, the answer is not 2xx (unless
 * `missingAsEmpty` covers it), or the body cannot be parsed.
 *
 * @public
 */
export async function listContainerChildren(
  containerUri: string,
  fetch: FetchFn,
  options: ListContainerChildrenOptions = {},
): Promise<string[]> {
  const response = await fetch(containerUri, { headers: ACCEPT_TURTLE, cache: "no-store" });
  if (options.missingAsEmpty && (response.status === 404 || response.status === 410)) return [];
  if (!response.ok) {
    throw new Error(`Failed to list ${containerUri}: ${response.status} ${response.statusText}`);
  }
  const text = await response.text();
  const parser = new Parser({ baseIRI: containerUri });
  let quads;
  try {
    quads = parser.parse(text);
  } catch {
    throw new Error(`Failed to list ${containerUri}: the listing is not valid Turtle`);
  }
  return quads.filter((quad) => quad.predicate.value === LDP_CONTAINS).map((quad) => quad.object.value);
}
