/**
 * Inbox message parsing and serialization for Solid access requests.
 *
 * @remarks
 * Handles LDP inbox discovery and access request/rejection message formats
 * using the `solid-access` vocabulary. Messages are Linked Data
 * Notifications: they are written as JSON-LD, the syntax every receiver
 * must accept, and read as Turtle or JSON-LD, whichever the server returns.
 *
 * @packageDocumentation
 */

import { DataFactory, Parser, Store } from "n3";
import type { NamedNode, Quad } from "n3";
import { serializeTurtle } from "@/infrastructure/solid/rdfUtils";
import { CONTENT_TYPES, RDF_NAMESPACES } from "@/config";
import { documentUriOf, ownStatementsOf } from "@/infrastructure/solid/ownStatements";

const { namedNode, literal, quad } = DataFactory;

const RDF_TYPE = namedNode(`${RDF_NAMESPACES.RDF}type`);
const DCTERMS_CREATED = namedNode(`${RDF_NAMESPACES.DCTERMS}created`);
const XSD_DATETIME = namedNode(`${RDF_NAMESPACES.XSD}dateTime`);

const LDP_INBOX = namedNode(`${RDF_NAMESPACES.LDP}inbox`);
const LDP_CONTAINS = namedNode(`${RDF_NAMESPACES.LDP}contains`);
const CATALOG_ACCESS_REQUEST_TYPE = namedNode(`${RDF_NAMESPACES.SOLID_ACCESS}CatalogAccessRequest`);
const FILE_ACCESS_REQUEST_TYPE = namedNode(`${RDF_NAMESPACES.SOLID_ACCESS}FileAccessRequest`);
const TYPE_ACCESS_REQUEST_TYPE = namedNode(`${RDF_NAMESPACES.SOLID_ACCESS}TypeAccessRequest`);
const ACCESS_REJECTION_TYPE = namedNode(`${RDF_NAMESPACES.SOLID_ACCESS}AccessRejected`);
const ACCESS_APPROVAL_TYPE = namedNode(`${RDF_NAMESPACES.SOLID_ACCESS}AccessApproved`);
const ACL_AGENT = namedNode(`${RDF_NAMESPACES.ACL}agent`);
const ACL_ACCESS_TO = namedNode(`${RDF_NAMESPACES.ACL}accessTo`);
const SOLID_ACCESS_FOR_CLASS = namedNode(`${RDF_NAMESPACES.SOLID_ACCESS}forClass`);

/**
 * The prefixes of every message. In JSON-LD they are the whole context,
 * written inside the message, so that no reader has to load a context
 * from elsewhere.
 */
const WRITER_PREFIXES: Readonly<Record<string, string>> = {
  acl: RDF_NAMESPACES.ACL,
  dcterms: RDF_NAMESPACES.DCTERMS,
  "solid-access": RDF_NAMESPACES.SOLID_ACCESS,
  xsd: RDF_NAMESPACES.XSD,
};

/**
 * The RDF syntaxes an inbox message can be written in.
 *
 * @public
 */
export type InboxMessageContentType = typeof CONTENT_TYPES.JSON_LD | typeof CONTENT_TYPES.TURTLE;

/**
 * The `Accept` value for reading an inbox listing or message: Turtle
 * first, then JSON-LD, the syntax every Linked Data Notifications
 * receiver must be able to return.
 *
 * @public
 */
export const INBOX_DOCUMENT_ACCEPT = `${CONTENT_TYPES.TURTLE}, ${CONTENT_TYPES.JSON_LD};q=0.9`;

/**
 * Type of access request: catalog-level, file-level, or type-level (a category
 * defined by a schema.org class URI, e.g. all Image files).
 *
 * @public
 */
export type AccessRequestType = "catalog" | "file" | "type";

/**
 * Why a request cannot be approved: the sender is not named by a usable
 * WebID (`requester`), a file request does not name one file of the
 * recipient (`target`), a type request does not name a file type
 * (`type`), or the catalog the request would be checked against is not
 * in the recipient's own storage (`catalog`).
 *
 * @public
 */
export type AccessRequestInvalidReason = "requester" | "target" | "type" | "catalog";

/**
 * Parsed access request from an inbox message.
 *
 * @public
 */
export type AccessRequest = {
  messageUri: string;
  requesterWebId: string;
  /** Contact WebID for catalog requests, file container URI for file requests, empty for type requests. */
  accessTo: string;
  requestType: AccessRequestType;
  /** Schema.org class URI when requestType is "type"; undefined otherwise. */
  forClass?: string;
  timestamp: string;
  /**
   * Set by the recipient once the request was checked against their own
   * catalog and failed. Such a request can be denied but not approved.
   * The parser never sets it.
   */
  invalidReason?: AccessRequestInvalidReason;
};

/**
 * Parsed access rejection from an inbox message.
 *
 * @public
 */
export type AccessRejection = {
  messageUri: string;
  /** Original WebID or resource URI tied to the rejected request. */
  accessTo: string;
};

/**
 * Parsed access approval from an inbox message. Mirrors
 * {@link AccessRejection}: the owner posts one to the requester's inbox
 * when they approve, so the requester learns the outcome of *this*
 * request rather than inferring it from catalog reachability.
 *
 * @public
 */
export type AccessApproval = {
  messageUri: string;
  /** WebID or resource URI the request was approved for. */
  accessTo: string;
};

/**
 * Extracts the inbox a profile document states for a WebID.
 *
 * @remarks
 * Only `<webId> ldp:inbox <inbox>` counts. An inbox the document states
 * for any other subject, the document itself, another person or a bot it
 * describes, is that subject's inbox and is never used for the WebID, so
 * that no message meant for the person goes elsewhere. The WebID is
 * matched as {@link ownStatementsOf} matches it (as written, and in normal
 * form), and the inbox must be an IRI: a literal is not an inbox. Relative
 * IRIs are resolved against the profile document. Of several inboxes the
 * first is used.
 *
 * @param profileDocUri - URI of the profile document
 * @param webId - The user's WebID
 * @param turtle - Raw Turtle content of the profile
 * @returns Resolved inbox URI
 * @throws Error if the document states no inbox for the WebID
 *
 * @public
 */
export function discoverInboxUriFromProfile(profileDocUri: string, webId: string, turtle: string): string {
  const documentGraph = namedNode(documentUriOf(webId) ?? profileDocUri);
  const document = new Store(
    new Parser({ baseIRI: profileDocUri })
      .parse(turtle)
      .map(({ subject, predicate, object }) => quad(subject, predicate, object, documentGraph))
  );
  const inboxUri = ownStatementsOf(document, webId)?.iris(LDP_INBOX)[0];

  if (!inboxUri) {
    throw new Error(`No ldp:inbox found in profile for ${webId}`);
  }

  return inboxUri;
}

/**
 * `iri` as the value of `@id`. Refuses a value that JSON-LD would read as
 * another term than Turtle reads it: a compact IRI with one of the
 * message's prefixes, a blank node, or a keyword.
 */
function jsonLdId(iri: string): string {
  const scheme = iri.slice(0, Math.max(iri.indexOf(":"), 0));
  if (iri.startsWith("@") || scheme === "_" || Object.hasOwn(WRITER_PREFIXES, scheme)) {
    throw new Error(`Refusing to write an IRI that JSON-LD would read as something else: ${JSON.stringify(iri)}`);
  }
  return iri;
}

/**
 * A property, class or datatype of the message, with one of its prefixes.
 * These are the module's own constants, all in a namespace of
 * {@link WRITER_PREFIXES}.
 */
function compactTerm(iri: string): string {
  const [prefix, namespace] = Object.entries(WRITER_PREFIXES).find(([, candidate]) => iri.startsWith(candidate)) ?? [];
  if (!prefix || !namespace) throw new Error(`${iri} is not a term of an inbox message`);
  return `${prefix}:${iri.slice(namespace.length)}`;
}

/**
 * Writes the statements of a message as JSON-LD, with its prefixes as an
 * inline context.
 *
 * @remarks
 * Expanded with the message's address as base, the result holds exactly
 * `quads`, all of which are about the message itself: `"@id": ""`, as it
 * is `<>` in Turtle. Values are IRIs, each checked by {@link jsonLdId},
 * or typed literals.
 *
 * @internal
 */
function serializeJsonLd(quads: Quad[]): string {
  const properties: Record<string, unknown[]> = {};
  for (const { subject, predicate, object } of quads) {
    if (subject.value !== "") throw new Error("An inbox message states facts about itself only");
    const isClass = predicate.equals(RDF_TYPE);
    const value = isClass
      ? compactTerm(object.value)
      : object.termType === "Literal"
        ? { "@value": object.value, "@type": compactTerm(object.datatype.value) }
        : { "@id": jsonLdId(object.value) };
    (properties[isClass ? "@type" : compactTerm(predicate.value)] ??= []).push(value);
  }
  const message = Object.fromEntries(
    Object.entries(properties).map(([key, values]) => [key, values.length === 1 ? values[0] : values])
  );
  return `${JSON.stringify({ "@context": WRITER_PREFIXES, "@id": "", ...message }, null, 2)}\n`;
}

function serializeMessage(quads: Quad[], contentType: InboxMessageContentType): string {
  return contentType === CONTENT_TYPES.TURTLE ? serializeTurtle(quads, WRITER_PREFIXES) : serializeJsonLd(quads);
}

/**
 * Builds a message for a catalog, file, or type access request.
 *
 * @param type - Whether this is a catalog, file, or type access request
 * @param requesterWebId - WebID of the requester
 * @param target - For "catalog"/"file": the contact WebID or file container URI.
 *                 For "type": the schema.org class URI of the requested category.
 * @param contentType - The syntax to write: JSON-LD, the default every
 *                      Linked Data Notifications receiver accepts, or Turtle
 * @returns Serialized message
 *
 * @public
 */
export function buildAccessRequestMessage(
  type: AccessRequestType,
  requesterWebId: string,
  target: string,
  contentType: InboxMessageContentType = CONTENT_TYPES.JSON_LD
): string {
  const created = quad(namedNode(""), DCTERMS_CREATED, literal(new Date().toISOString(), XSD_DATETIME));
  const agent = quad(namedNode(""), ACL_AGENT, namedNode(requesterWebId));

  if (type === "type") {
    return serializeMessage([
      quad(namedNode(""), RDF_TYPE, TYPE_ACCESS_REQUEST_TYPE),
      agent,
      quad(namedNode(""), SOLID_ACCESS_FOR_CLASS, namedNode(target)),
      created,
    ], contentType);
  }

  const typeNode = type === "catalog" ? CATALOG_ACCESS_REQUEST_TYPE : FILE_ACCESS_REQUEST_TYPE;
  return serializeMessage([
    quad(namedNode(""), RDF_TYPE, typeNode),
    agent,
    quad(namedNode(""), ACL_ACCESS_TO, namedNode(target)),
    created,
  ], contentType);
}

/**
 * Builds a message for a rejected access request.
 *
 * @param accessTo - The resource or WebID being rejected
 * @param contentType - The syntax to write: JSON-LD (default) or Turtle
 * @returns Serialized message
 *
 * @public
 */
export function buildAccessRejectionMessage(
  accessTo: string,
  contentType: InboxMessageContentType = CONTENT_TYPES.JSON_LD
): string {
  return serializeMessage([
    quad(namedNode(""), RDF_TYPE, ACCESS_REJECTION_TYPE),
    quad(namedNode(""), ACL_ACCESS_TO, namedNode(accessTo)),
    quad(namedNode(""), DCTERMS_CREATED, literal(new Date().toISOString(), XSD_DATETIME)),
  ], contentType);
}

/**
 * Builds a message for an approved access request.
 *
 * @param accessTo - The resource or WebID being approved
 * @param contentType - The syntax to write: JSON-LD (default) or Turtle
 * @returns Serialized message
 *
 * @public
 */
export function buildAccessApprovalMessage(
  accessTo: string,
  contentType: InboxMessageContentType = CONTENT_TYPES.JSON_LD
): string {
  return serializeMessage([
    quad(namedNode(""), RDF_TYPE, ACCESS_APPROVAL_TYPE),
    quad(namedNode(""), ACL_ACCESS_TO, namedNode(accessTo)),
    quad(namedNode(""), DCTERMS_CREATED, literal(new Date().toISOString(), XSD_DATETIME)),
  ], contentType);
}

/** The media type of a `Content-Type` value, without parameters, in lower case. */
function mediaTypeOf(contentType: string | null): string {
  return (contentType ?? "").split(";")[0].trim().toLowerCase();
}

/**
 * Parses JSON-LD without loading any context from a URL.
 *
 * @remarks
 * As in the catalog reader: an inbox document is somebody else's, and its
 * content must not make the app request an address it names. A document
 * that needs a context from elsewhere is rejected.
 */
async function parseJsonLd(documentUri: string, text: string): Promise<Quad[]> {
  const { JsonLdParser } = await import("jsonld-streaming-parser");
  const documentLoader = {
    load: async (url: string): Promise<never> => {
      throw new Error(`${documentUri} uses the JSON-LD context ${url}, which Solid.Drive does not load.`);
    },
  };
  return new Promise<Quad[]>((resolve, reject) => {
    const quads: Quad[] = [];
    const parser = new JsonLdParser({ baseIRI: documentUri, documentLoader, strictValues: true });
    parser.on("data", (parsed: Quad) => quads.push(DataFactory.fromQuad(parsed) as Quad));
    parser.on("error", reject);
    parser.on("end", () => resolve(quads));
    parser.write(text);
    parser.end();
  });
}

/**
 * Reads an inbox listing or message, in the syntax its `Content-Type`
 * names.
 *
 * @remarks
 * JSON-LD for `application/ld+json`, Turtle for anything else, also for no
 * type at all, as before. JSON-LD that needs a context from a URL is
 * rejected; see {@link parseJsonLd}. Relative IRIs resolve against
 * `documentUri`.
 *
 * @param documentUri - URI of the listing or message
 * @param body - The response body
 * @param contentType - The response's `Content-Type`, or null
 * @returns The document's statements
 * @throws Error if the body is not valid in its syntax
 *
 * @public
 */
export async function parseInboxDocument(documentUri: string, body: string, contentType: string | null): Promise<Quad[]> {
  if (mediaTypeOf(contentType) === CONTENT_TYPES.JSON_LD) return parseJsonLd(documentUri, body);
  return new Parser({ baseIRI: documentUri }).parse(body);
}

/**
 * The statements of an inbox document: those given, or those of the
 * Turtle text given.
 */
function statementsOf(documentUri: string, document: string | readonly Quad[]): readonly Quad[] {
  return typeof document === "string" ? new Parser({ baseIRI: documentUri }).parse(document) : document;
}

/**
 * Returns the resource URIs contained in an inbox listing.
 *
 * @param inboxUri - URI of the inbox container
 * @param listing - Raw Turtle content of the inbox listing, or its
 *                  statements as {@link parseInboxDocument} read them
 * @returns Array of contained resource URIs
 *
 * @public
 */
export function parseContainedResourceUris(inboxUri: string, listing: string | readonly Quad[]): string[] {
  return statementsOf(inboxUri, listing)
    .filter((quad) => quad.predicate.equals(LDP_CONTAINS))
    .map((quad) => quad.object.value);
}

/**
 * What an inbox message states about itself.
 *
 * @remarks
 * A message is somebody else's document. Only statements whose subject is
 * the message count, so a document cannot pass off statements about other
 * resources as the request, and only IRI objects count, so no literal can
 * reach a place where an IRI is written or fetched.
 *
 * @internal
 */
type MessageStatements = {
  /** True when the message declares itself to be of the given class. */
  isA: (type: NamedNode) => boolean;
  /** The one IRI the message gives for `predicate`; null when it gives none or several. */
  iri: (predicate: NamedNode) => string | null;
  /** First literal the message gives for `predicate`, or an empty string. */
  literal: (predicate: NamedNode) => string;
};

const REQUEST_CLASSES: ReadonlyArray<readonly [NamedNode, AccessRequestType]> = [
  [CATALOG_ACCESS_REQUEST_TYPE, "catalog"],
  [FILE_ACCESS_REQUEST_TYPE, "file"],
  [TYPE_ACCESS_REQUEST_TYPE, "type"],
];

function readMessageStatements(messageUri: string, content: string | readonly Quad[]): MessageStatements {
  const self = messageUri.split("#")[0];
  const own = statementsOf(messageUri, content)
    .filter((quad) => quad.subject.termType === "NamedNode" && quad.subject.value === self);

  return {
    isA: (type) => own.some((quad) => quad.predicate.equals(RDF_TYPE) && quad.object.equals(type)),
    iri: (predicate) => {
      const objects = own.filter((quad) => quad.predicate.equals(predicate)).map((quad) => quad.object);
      const isOneIri =
        new Set(objects.map((object) => object.value)).size === 1 &&
        objects.every((object) => object.termType === "NamedNode");
      return isOneIri ? objects[0].value : null;
    },
    literal: (predicate) =>
      own.find((quad) => quad.predicate.equals(predicate) && quad.object.termType === "Literal")?.object.value ?? "",
  };
}

/**
 * Parses an inbox message as an access request.
 *
 * @remarks
 * Reads only what the message states about itself, and only IRIs: see
 * {@link readMessageStatements}. A message that declares no request class
 * or several, names no requester or several, or gives a literal where an
 * IRI belongs, is not a request.
 *
 * @param messageUri - URI of the inbox message
 * @param content - Raw Turtle content of the message, or its statements
 *                  as {@link parseInboxDocument} read them
 * @returns Parsed access request, or null if not a valid request
 *
 * @public
 */
export function parseAccessRequestMessage(messageUri: string, content: string | readonly Quad[]): AccessRequest | null {
  const message = readMessageStatements(messageUri, content);

  const declared = REQUEST_CLASSES.filter(([requestClass]) => message.isA(requestClass));
  if (declared.length !== 1) return null;
  const requestType = declared[0][1];

  const requesterWebId = message.iri(ACL_AGENT);
  if (!requesterWebId) return null;

  const timestamp = message.literal(DCTERMS_CREATED);

  if (requestType === "type") {
    const forClass = message.iri(SOLID_ACCESS_FOR_CLASS);
    if (!forClass) return null;
    return { messageUri, requesterWebId, accessTo: "", requestType, forClass, timestamp };
  }

  const accessTo = message.iri(ACL_ACCESS_TO);
  if (!accessTo) return null;

  return { messageUri, requesterWebId, accessTo, requestType, timestamp };
}

/**
 * Parses an inbox message as an access rejection.
 *
 * @param messageUri - URI of the inbox message
 * @param content - Raw Turtle content of the message, or its statements
 *                  as {@link parseInboxDocument} read them
 * @returns Parsed access rejection, or null if not a valid rejection
 *
 * @public
 */
export function parseAccessRejectionMessage(messageUri: string, content: string | readonly Quad[]): AccessRejection | null {
  const message = readMessageStatements(messageUri, content);
  if (!message.isA(ACCESS_REJECTION_TYPE)) return null;

  const accessTo = message.iri(ACL_ACCESS_TO);
  return accessTo ? { messageUri, accessTo } : null;
}

/**
 * Parses an inbox message as an access approval.
 *
 * @param messageUri - URI of the inbox message
 * @param content - Raw Turtle content of the message, or its statements
 *                  as {@link parseInboxDocument} read them
 * @returns Parsed access approval, or null if not a valid approval
 *
 * @public
 */
export function parseAccessApprovalMessage(messageUri: string, content: string | readonly Quad[]): AccessApproval | null {
  const message = readMessageStatements(messageUri, content);
  if (!message.isA(ACCESS_APPROVAL_TYPE)) return null;

  const accessTo = message.iri(ACL_ACCESS_TO);
  return accessTo ? { messageUri, accessTo } : null;
}
