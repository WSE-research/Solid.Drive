/**
 * Inbox message parsing and serialization for Solid access requests.
 *
 * @remarks
 * Handles LDP inbox discovery and access request/rejection message formats
 * using the `solid-access` vocabulary.
 *
 * @packageDocumentation
 */

import { DataFactory, Parser, Store } from "n3";
import type { NamedNode } from "n3";
import { serializeTurtle } from "@/infrastructure/solid/rdfUtils";
import { RDF_NAMESPACES } from "@/config";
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

const WRITER_PREFIXES = {
  acl: RDF_NAMESPACES.ACL,
  dcterms: RDF_NAMESPACES.DCTERMS,
  "solid-access": RDF_NAMESPACES.SOLID_ACCESS,
  xsd: RDF_NAMESPACES.XSD,
};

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
 * Builds a Turtle message for a catalog, file, or type access request.
 *
 * @param type - Whether this is a catalog, file, or type access request
 * @param requesterWebId - WebID of the requester
 * @param target - For "catalog"/"file": the contact WebID or file container URI.
 *                 For "type": the schema.org class URI of the requested category.
 * @returns Serialized Turtle message
 *
 * @public
 */
export function buildAccessRequestMessage(
  type: AccessRequestType,
  requesterWebId: string,
  target: string
): string {
  const created = quad(namedNode(""), DCTERMS_CREATED, literal(new Date().toISOString(), XSD_DATETIME));
  const agent = quad(namedNode(""), ACL_AGENT, namedNode(requesterWebId));

  if (type === "type") {
    return serializeTurtle([
      quad(namedNode(""), RDF_TYPE, TYPE_ACCESS_REQUEST_TYPE),
      agent,
      quad(namedNode(""), SOLID_ACCESS_FOR_CLASS, namedNode(target)),
      created,
    ], WRITER_PREFIXES);
  }

  const typeNode = type === "catalog" ? CATALOG_ACCESS_REQUEST_TYPE : FILE_ACCESS_REQUEST_TYPE;
  return serializeTurtle([
    quad(namedNode(""), RDF_TYPE, typeNode),
    agent,
    quad(namedNode(""), ACL_ACCESS_TO, namedNode(target)),
    created,
  ], WRITER_PREFIXES);
}

/**
 * Builds a Turtle message for a rejected access request.
 *
 * @param accessTo - The resource or WebID being rejected
 * @returns Serialized Turtle message
 *
 * @public
 */
export function buildAccessRejectionMessage(accessTo: string): string {
  return serializeTurtle([
    quad(namedNode(""), RDF_TYPE, ACCESS_REJECTION_TYPE),
    quad(namedNode(""), ACL_ACCESS_TO, namedNode(accessTo)),
    quad(namedNode(""), DCTERMS_CREATED, literal(new Date().toISOString(), XSD_DATETIME)),
  ], WRITER_PREFIXES);
}

/**
 * Builds a Turtle message for an approved access request.
 *
 * @param accessTo - The resource or WebID being approved
 * @returns Serialized Turtle message
 *
 * @public
 */
export function buildAccessApprovalMessage(accessTo: string): string {
  return serializeTurtle([
    quad(namedNode(""), RDF_TYPE, ACCESS_APPROVAL_TYPE),
    quad(namedNode(""), ACL_ACCESS_TO, namedNode(accessTo)),
    quad(namedNode(""), DCTERMS_CREATED, literal(new Date().toISOString(), XSD_DATETIME)),
  ], WRITER_PREFIXES);
}

/**
 * Returns the resource URIs contained in an inbox listing.
 *
 * @param inboxUri - URI of the inbox container
 * @param turtle - Raw Turtle content of the inbox listing
 * @returns Array of contained resource URIs
 *
 * @public
 */
export function parseContainedResourceUris(inboxUri: string, turtle: string): string[] {
  return new Parser({ baseIRI: inboxUri })
    .parse(turtle)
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

function readMessageStatements(messageUri: string, turtle: string): MessageStatements {
  const self = messageUri.split("#")[0];
  const own = new Parser({ baseIRI: messageUri })
    .parse(turtle)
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
 * Parses a Turtle inbox message as an access request.
 *
 * @remarks
 * Reads only what the message states about itself, and only IRIs: see
 * {@link readMessageStatements}. A message that declares no request class
 * or several, names no requester or several, or gives a literal where an
 * IRI belongs, is not a request.
 *
 * @param messageUri - URI of the inbox message
 * @param turtle - Raw Turtle content of the message
 * @returns Parsed access request, or null if not a valid request
 *
 * @public
 */
export function parseAccessRequestMessage(messageUri: string, turtle: string): AccessRequest | null {
  const message = readMessageStatements(messageUri, turtle);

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
 * Parses a Turtle inbox message as an access rejection.
 *
 * @param messageUri - URI of the inbox message
 * @param turtle - Raw Turtle content of the message
 * @returns Parsed access rejection, or null if not a valid rejection
 *
 * @public
 */
export function parseAccessRejectionMessage(messageUri: string, turtle: string): AccessRejection | null {
  const message = readMessageStatements(messageUri, turtle);
  if (!message.isA(ACCESS_REJECTION_TYPE)) return null;

  const accessTo = message.iri(ACL_ACCESS_TO);
  return accessTo ? { messageUri, accessTo } : null;
}

/**
 * Parses a Turtle inbox message as an access approval.
 *
 * @param messageUri - URI of the inbox message
 * @param turtle - Raw Turtle content of the message
 * @returns Parsed access approval, or null if not a valid approval
 *
 * @public
 */
export function parseAccessApprovalMessage(messageUri: string, turtle: string): AccessApproval | null {
  const message = readMessageStatements(messageUri, turtle);
  if (!message.isA(ACCESS_APPROVAL_TYPE)) return null;

  const accessTo = message.iri(ACL_ACCESS_TO);
  return accessTo ? { messageUri, accessTo } : null;
}
