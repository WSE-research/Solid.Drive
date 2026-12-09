/**
 * @packageDocumentation
 * Utilities for serializing RDF quads to Turtle, and the IRI checks that
 * keep a value from changing the document it is written into.
 */

import { Writer } from "n3";
import type { Quad, Term } from "n3";

/**
 * Printable characters Turtle does not allow inside an `<…>` IRI. Control
 * characters and the space are forbidden as well.
 */
const TURTLE_FORBIDDEN_IRI_CHARACTERS = new Set(["<", ">", '"', "{", "}", "|", "^", "`", "\\"]);

/**
 * True when Turtle cannot carry `iri` between angle brackets. The N3
 * writer does not escape these characters, so an IRI that has one would
 * end its own token and turn the rest of the value into statements.
 */
function hasTurtleForbiddenCharacter(iri: string): boolean {
  return [...iri].some((character) => character <= " " || TURTLE_FORBIDDEN_IRI_CHARACTERS.has(character));
}

/**
 * True when `iri` is an absolute `http(s)` IRI free of whitespace and of
 * the characters that would end or corrupt an `<…>` token.
 *
 * @remarks
 * For values that reach a Turtle, N3 or SPARQL body from outside the app
 * (an inbox message, a profile field, user input).
 *
 * @param iri - The IRI to check
 *
 * @public
 */
export function isSafeIri(iri: string): boolean {
  return /^https?:\/\/[^\s<>"{}|\\^`[\]]*$/.test(iri);
}

/**
 * Throws unless {@link isSafeIri} holds for `iri`.
 *
 * @param iri - The IRI to check
 * @param label - Name of the value, used in the error message
 * @throws Error if the IRI is not safe to write between angle brackets
 *
 * @public
 */
export function assertSafeIri(iri: string, label: string): void {
  if (!isSafeIri(iri)) {
    throw new Error(`Invalid ${label}: must be a valid http(s):// URL without special characters`);
  }
}

function assertSerializableTerm(term: Term): void {
  if (term.termType === "Literal") {
    assertSerializableTerm(term.datatype);
    return;
  }
  if (term.termType === "NamedNode" && hasTurtleForbiddenCharacter(term.value)) {
    throw new Error(`Refusing to serialize an IRI with characters Turtle does not allow: ${JSON.stringify(term.value)}`);
  }
}

/**
 * Converts N3 quads to a Turtle string.
 *
 * @remarks
 * Refuses any IRI that Turtle could not carry between angle brackets, so
 * no caller can write a value that adds statements of its own.
 *
 * @param quads - Array of RDF quads to serialize
 * @param prefixes - Optional prefix map for the output
 * @throws Error if an IRI in `quads` contains a forbidden character
 *
 * @public
 */
export function serializeTurtle(quads: Quad[], prefixes: Record<string, string> = {}): string {
  for (const { subject, predicate, object, graph } of quads) {
    [subject, predicate, object, graph].forEach(assertSerializableTerm);
  }

  let turtle = "";
  const writer = new Writer({ prefixes });
  writer.addQuads(quads);
  writer.end((error, result) => {
    if (error) throw error;
    turtle = result ?? "";
  });
  return turtle;
}
