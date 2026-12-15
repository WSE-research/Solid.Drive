/**
 * Web Access Control (WAC) ACL management for Solid resources.
 *
 * @remarks
 * Provides discovery, reading, building, and writing of WAC-style ACL documents
 * for Solid containers and resources.
 *
 * @packageDocumentation
 */

import { Parser, DataFactory } from "n3";
import type { Quad } from "n3";
import type { FetchFn } from "@/types";
import { assertSafeIri, serializeTurtle } from "@/infrastructure/solid/rdfUtils";
import { RDF_NAMESPACES, CONTENT_TYPES } from "@/config";
import { isAbsoluteUri } from "@/shared/utils";

const { namedNode, quad } = DataFactory;

const RDF_TYPE = namedNode(`${RDF_NAMESPACES.RDF}type`);

const ACL = {
  Authorization: namedNode(`${RDF_NAMESPACES.ACL}Authorization`),
  agent: namedNode(`${RDF_NAMESPACES.ACL}agent`),
  agentClass: namedNode(`${RDF_NAMESPACES.ACL}agentClass`),
  agentGroup: namedNode(`${RDF_NAMESPACES.ACL}agentGroup`),
  accessTo: namedNode(`${RDF_NAMESPACES.ACL}accessTo`),
  default: namedNode(`${RDF_NAMESPACES.ACL}default`),
  mode: namedNode(`${RDF_NAMESPACES.ACL}mode`),
  Read: namedNode(`${RDF_NAMESPACES.ACL}Read`),
  Write: namedNode(`${RDF_NAMESPACES.ACL}Write`),
  Control: namedNode(`${RDF_NAMESPACES.ACL}Control`),
};

const ACL_PREFIXES = { acl: RDF_NAMESPACES.ACL };

/**
 * Builds ACL quads granting the owner full Read, Write, and Control access.
 *
 * @param authId - Fragment identifier for the authorization
 * @param resourceUri - URI of the resource being protected
 * @param ownerWebId - WebID of the owner
 * @param includeDefault - Whether permissions apply to children of a container
 * @returns Array of ACL quads
 * @throws Error if the resource URI or the WebID is not a safe IRI
 *
 * @internal
 */
function ownerQuads(authId: string, resourceUri: string, ownerWebId: string, includeDefault: boolean): Quad[] {
  assertSafeIri(resourceUri, "ACL resource URI");
  assertSafeIri(ownerWebId, "ACL owner WebID");
  const auth = namedNode(authId);
  const resource = namedNode(resourceUri);
  const owner = namedNode(ownerWebId);
  return [
    quad(auth, RDF_TYPE, ACL.Authorization),
    quad(auth, ACL.agent, owner),
    quad(auth, ACL.accessTo, resource),
    ...(includeDefault ? [quad(auth, ACL.default, resource)] : []),
    quad(auth, ACL.mode, ACL.Read),
    quad(auth, ACL.mode, ACL.Write),
    quad(auth, ACL.mode, ACL.Control),
  ];
}

/**
 * Builds ACL quads granting a single agent Read-only access.
 *
 * @remarks
 * An agent WebID can come from another person's document (an inbox
 * message, an ACL another client wrote). It is checked here, where every
 * ACL document of this module is built, so no caller can write a value
 * that would add statements of its own to the document.
 *
 * @param authId - Fragment identifier for the authorization
 * @param resourceUri - URI of the resource being protected
 * @param agentWebId - WebID of the agent to grant access
 * @param includeDefault - Whether read access applies to children of a container
 * @returns Array of ACL quads
 * @throws Error if the resource URI or the WebID is not a safe IRI
 *
 * @internal
 */
function agentReadQuads(authId: string, resourceUri: string, agentWebId: string, includeDefault: boolean): Quad[] {
  assertSafeIri(resourceUri, "ACL resource URI");
  assertSafeIri(agentWebId, "ACL agent WebID");
  const auth = namedNode(authId);
  const resource = namedNode(resourceUri);
  const agent = namedNode(agentWebId);
  return [
    quad(auth, RDF_TYPE, ACL.Authorization),
    quad(auth, ACL.agent, agent),
    quad(auth, ACL.accessTo, resource),
    ...(includeDefault ? [quad(auth, ACL.default, resource)] : []),
    quad(auth, ACL.mode, ACL.Read),
  ];
}

/**
 * Thrown by {@link discoverAclUri} when the server's answer for a resource
 * has no `Link: <…>; rel="acl"` header, so the server announces no ACL
 * for it: it does not use Web Access Control there.
 *
 * @public
 */
export class AclLinkMissingError extends Error {
  readonly resourceUri: string;

  constructor(resourceUri: string) {
    super(`No ACL link header found for ${resourceUri}`);
    this.name = "AclLinkMissingError";
    this.resourceUri = resourceUri;
  }
}

/**
 * Discovers a resource's ACL URI via its Link header.
 *
 * @remarks
 * Solid servers advertise the ACL via `rel="acl"` in the Link header.
 * Works for containers and individual resources alike — the Link header
 * mechanism doesn't distinguish between them.
 *
 * @param resourceUri - URI of the container or resource
 * @param fetch - Authenticated fetch function
 * @returns Resolved ACL URI
 * @throws {@link AclLinkMissingError} if no ACL link header is found, and
 * Error if the `HEAD` request fails
 *
 * @public
 */
export async function discoverAclUri(resourceUri: string, fetch: FetchFn): Promise<string> {
  let resourceUrl: URL;
  try {
    resourceUrl = new URL(resourceUri);
  } catch {
    throw new Error(`ACL discovery requires an absolute resource URI, received "${resourceUri}"`);
  }

  const response = await fetch(resourceUri, { method: "HEAD" });
  if (!response.ok) {
    throw new Error(`HEAD ${resourceUri} returned ${response.status} ${response.statusText}`);
  }
  const linkHeader = response.headers.get("Link") ?? "";
  const aclLinkMatch = linkHeader.match(/<([^>]+)>;\s*rel="acl"/);
  if (!aclLinkMatch) {
    throw new AclLinkMissingError(resourceUri);
  }
  const aclUri = aclLinkMatch[1];
  if (isAbsoluteUri(aclUri)) return aclUri;
  return new URL(aclUri, resourceUrl).href;
}

/**
 * Reads an ACL document's raw Turtle text.
 *
 * @remarks
 * Returns `null` on a 404 rather than throwing: the resource has no ACL
 * of its own and inherits from an ancestor container, which is a normal,
 * expected state for most resources.
 *
 * @param aclUri - URI of the ACL document
 * @param fetch - Authenticated fetch function
 * @returns The raw Turtle text, or `null` if no ACL document exists
 *
 * @public
 */
export async function readAclDocument(aclUri: string, fetch: FetchFn): Promise<string | null> {
  const response = await fetch(aclUri);
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`GET ${aclUri} returned ${response.status} ${response.statusText}`);
  }
  return response.text();
}

/**
 * Writes raw Turtle to an ACL document, replacing any existing content.
 *
 * @param aclUri - URI of the ACL document
 * @param turtle - Turtle content to write
 * @param fetch - Authenticated fetch function
 * @throws Error if the PUT request fails
 *
 * @public
 */
export async function writeAclDocument(aclUri: string, turtle: string, fetch: FetchFn): Promise<void> {
  const response = await fetch(aclUri, {
    method: "PUT",
    headers: { "Content-Type": CONTENT_TYPES.TURTLE },
    body: turtle,
  });
  if (!response.ok) {
    throw new Error(`PUT ${aclUri} returned ${response.status} ${response.statusText}`);
  }
}

/**
 * Reads WebIDs of agents with read-only access from an ACL document.
 *
 * @remarks
 * Returns only agents with `acl:Read` but not `acl:Write`: people the
 * file was shared with, not the owner or co-editors.
 *
 * @param aclUri - URI of the ACL document
 * @param fetch - Authenticated fetch function
 * @returns Array of agent WebIDs with read-only access
 *
 * @public
 */
export async function readAclAgents(aclUri: string, fetch: FetchFn): Promise<string[]> {
  const turtle = await readAclDocument(aclUri, fetch);
  if (turtle === null) return [];

  const parser = new Parser({ baseIRI: aclUri });
  const quads = parser.parse(turtle);

  const authSubjects = new Set(
    quads
      .filter((parsedQuad) => parsedQuad.predicate.equals(RDF_TYPE) && parsedQuad.object.equals(ACL.Authorization))
      .map((parsedQuad) => parsedQuad.subject.value)
  );

  const agents: string[] = [];
  for (const subject of authSubjects) {
    const modes = quads
      .filter((parsedQuad) => parsedQuad.subject.value === subject && parsedQuad.predicate.equals(ACL.mode))
      .map((parsedQuad) => parsedQuad.object.value);

    const hasRead = modes.includes(`${RDF_NAMESPACES.ACL}Read`);
    const hasWrite = modes.includes(`${RDF_NAMESPACES.ACL}Write`);

    if (!hasRead || hasWrite) continue;

    quads
      .filter((parsedQuad) => parsedQuad.subject.value === subject && parsedQuad.predicate.equals(ACL.agent))
      .forEach((parsedQuad) => agents.push(parsedQuad.object.value));
  }

  return agents;
}

/**
 * Builds ACL Turtle for a container where grantees can list the container
 * but don't inherit read access to children.
 *
 * @param containerUri - URI of the container
 * @param ownerWebId - WebID of the owner
 * @param agentWebIds - WebIDs of agents to grant list access
 * @returns Serialized Turtle ACL document
 *
 * @public
 */
export function buildListOnlyAclTurtle(containerUri: string, ownerWebId: string, agentWebIds: string[]): string {
  return serializeTurtle([
    ...ownerQuads("#owner", containerUri, ownerWebId, true),
    ...agentWebIds.flatMap((webId, index) => agentReadQuads(`#list-${index}`, containerUri, webId, false)),
  ], ACL_PREFIXES);
}

/**
 * Writes a list-only ACL to the pod, replacing any existing ACL.
 *
 * @param aclUri - URI of the ACL resource
 * @param containerUri - URI of the container being protected
 * @param ownerWebId - WebID of the owner
 * @param agentWebIds - WebIDs of agents to grant list access
 * @param fetch - Authenticated fetch function
 * @throws Error if the PUT request fails
 *
 * @public
 */
export async function writeListOnlyAcl(
  aclUri: string,
  containerUri: string,
  ownerWebId: string,
  agentWebIds: string[],
  fetch: FetchFn
): Promise<void> {
  await writeAclDocument(aclUri, buildListOnlyAclTurtle(containerUri, ownerWebId, agentWebIds), fetch);
}

/**
 * Builds ACL Turtle for a single resource.
 *
 * @remarks
 * Grantees can read just that document; no container defaults are set.
 *
 * @param resourceUri - URI of the resource
 * @param ownerWebId - WebID of the owner
 * @param agentWebIds - WebIDs of agents to grant read access
 * @returns Serialized Turtle ACL document
 *
 * @public
 */
export function buildResourceAclTurtle(resourceUri: string, ownerWebId: string, agentWebIds: string[]): string {
  return serializeTurtle([
    ...ownerQuads("#owner", resourceUri, ownerWebId, false),
    ...agentWebIds.flatMap((webId, index) => agentReadQuads(`#read-${index}`, resourceUri, webId, false)),
  ], ACL_PREFIXES);
}

/**
 * Builds ACL Turtle granting read access to a container and its children.
 *
 * @remarks
 * Uses `acl:default` so shared users can read everything inside the container.
 *
 * @param containerUri - URI of the container
 * @param ownerWebId - WebID of the owner
 * @param agentWebIds - WebIDs of agents to grant read access
 * @returns Serialized Turtle ACL document
 *
 * @public
 */
export function buildAclTurtle(containerUri: string, ownerWebId: string, agentWebIds: string[]): string {
  return serializeTurtle([
    ...ownerQuads("#owner", containerUri, ownerWebId, true),
    ...agentWebIds.flatMap((webId, index) => agentReadQuads(`#read-${index}`, containerUri, webId, true)),
  ], ACL_PREFIXES);
}

/**
 * Writes a container ACL granting read access to the container and all its children.
 *
 * @param aclUri - URI of the ACL resource
 * @param containerUri - URI of the container being protected
 * @param ownerWebId - WebID of the owner
 * @param agentWebIds - WebIDs of agents to grant read access
 * @param fetch - Authenticated fetch function
 * @throws Error if the PUT request fails
 *
 * @public
 */
export async function writeAcl(
  aclUri: string,
  containerUri: string,
  ownerWebId: string,
  agentWebIds: string[],
  fetch: FetchFn
): Promise<void> {
  await writeAclDocument(aclUri, buildAclTurtle(containerUri, ownerWebId, agentWebIds), fetch);
}

/**
 * Writes an ACL for a single resource.
 *
 * @remarks
 * Does not set `acl:default`, so children are not affected.
 *
 * @param aclUri - URI of the ACL resource
 * @param resourceUri - URI of the resource being protected
 * @param ownerWebId - WebID of the owner
 * @param agentWebIds - WebIDs of agents to grant read access
 * @param fetch - Authenticated fetch function
 * @throws Error if the PUT request fails
 *
 * @public
 */
export async function writeResourceAcl(
  aclUri: string,
  resourceUri: string,
  ownerWebId: string,
  agentWebIds: string[],
  fetch: FetchFn
): Promise<void> {
  await writeAclDocument(aclUri, buildResourceAclTurtle(resourceUri, ownerWebId, agentWebIds), fetch);
}

/**
 * Whom the read grants of {@link mergeReadGrantsTurtle} reach.
 *
 * @public
 */
export interface ReadGrantScope {
  /** Whether a reader's grant also covers everything in the container (`acl:default`). */
  readersInherit: boolean;
  /** Whether the owner's rule, when one has to be added, covers everything in the container. */
  ownerInherits: boolean;
}

/** A container's read grants: the reader reads the container and everything in it. */
export const CONTAINER_READ: ReadGrantScope = { readersInherit: true, ownerInherits: true };

/**
 * The key of an RDF subject, so that a named node and a blank node with
 * the same label stay apart.
 *
 * @internal
 */
const termKey = (term: Quad["subject"]): string => `${term.termType}:${term.value}`;

/**
 * Builds an ACL document that sets who may read a resource, and keeps every
 * other rule of the document as it is.
 *
 * @remarks
 * The read grants this module writes are the authorizations that give
 * `acl:Read` without `acl:Write` (the set {@link readAclAgents} lists).
 * Their `acl:agent` statements are replaced by `readers`; an authorization
 * left without anyone it applies to (no `acl:agentClass` or
 * `acl:agentGroup`) is dropped. Every other
 * authorization stays: public or group access, an origin rule, a
 * co-editor's write access, and the owner's own rule. The owner's
 * Read, Write, and Control rule is added only when no rule of the
 * document gives the owner `acl:Control` over the resource. Without an
 * existing document, the result holds the owner's rule and the read
 * grants alone, as {@link buildAclTurtle} builds them.
 *
 * @param existing - The current ACL document, or null when there is none
 * @param aclUri - URI of the ACL document, the base of its relative IRIs
 * @param resourceUri - URI of the resource the document controls
 * @param ownerWebId - WebID of the owner
 * @param readers - WebIDs that may read the resource afterwards
 * @param scope - Whether the grants cover the container's content
 * @returns Serialized Turtle ACL document
 * @throws Error if `existing` is no Turtle, or a value is not a safe IRI
 *
 * @public
 */
export function mergeReadGrantsTurtle(
  existing: string | null,
  aclUri: string,
  resourceUri: string,
  ownerWebId: string,
  readers: readonly string[],
  scope: ReadGrantScope,
): string {
  if (existing === null) {
    return serializeTurtle([
      ...ownerQuads("#owner", resourceUri, ownerWebId, scope.ownerInherits),
      ...readers.flatMap((webId, index) => agentReadQuads(`#read-${index}`, resourceUri, webId, scope.readersInherit)),
    ], ACL_PREFIXES);
  }

  const quads = new Parser({ baseIRI: aclUri }).parse(existing);
  const statementsOf = (subject: string) => quads.filter((parsed) => termKey(parsed.subject) === subject);
  const authorizations = new Set(
    quads.filter((parsed) => parsed.predicate.equals(RDF_TYPE) && parsed.object.equals(ACL.Authorization)).map((parsed) => termKey(parsed.subject)),
  );
  const modesOf = (subject: string) => statementsOf(subject).filter((parsed) => parsed.predicate.equals(ACL.mode)).map((parsed) => parsed.object.value);
  const readGrants = new Set(
    [...authorizations].filter((subject) => modesOf(subject).includes(ACL.Read.value) && !modesOf(subject).includes(ACL.Write.value)),
  );

  // Without its agents, a read grant still applies to a class or a group of agents, or to nobody.
  const emptied = new Set(
    [...readGrants].filter(
      (subject) => !statementsOf(subject).some((parsed) => parsed.predicate.equals(ACL.agentClass) || parsed.predicate.equals(ACL.agentGroup)),
    ),
  );
  const kept = quads.filter((parsed) => {
    const subject = termKey(parsed.subject);
    if (emptied.has(subject)) return false;
    return !(readGrants.has(subject) && parsed.predicate.equals(ACL.agent));
  });

  const ownerControls = [...authorizations].some((subject) => {
    const statements = statementsOf(subject);
    const has = (predicate: Quad["predicate"], object: string) =>
      statements.some((parsed) => parsed.predicate.equals(predicate) && parsed.object.value === object);
    return has(ACL.agent, ownerWebId) && has(ACL.mode, ACL.Control.value) && has(ACL.accessTo, resourceUri)
      && (!scope.ownerInherits || has(ACL.default, resourceUri));
  });

  const documentUri = aclUri.split("#")[0];
  const taken = new Set(quads.map((parsed) => parsed.subject.value));
  const freshIds = (prefix: string): (() => string) => {
    let next = 0;
    return () => {
      while (taken.has(`${documentUri}#${prefix}-${next}`)) next += 1;
      const id = `${documentUri}#${prefix}-${next}`;
      taken.add(id);
      return id;
    };
  };
  const nextReadId = freshIds("read");
  const added = [
    ...(ownerControls ? [] : ownerQuads(freshIds("owner")(), resourceUri, ownerWebId, scope.ownerInherits)),
    ...readers.flatMap((webId) => agentReadQuads(nextReadId(), resourceUri, webId, scope.readersInherit)),
  ];
  return serializeTurtle([...kept, ...added], ACL_PREFIXES);
}

/**
 * Sets who may read a resource in its ACL document, and keeps every other
 * rule of the document (see {@link mergeReadGrantsTurtle}).
 *
 * @param aclUri - URI of the ACL document
 * @param resourceUri - URI of the resource the document controls
 * @param ownerWebId - WebID of the owner
 * @param readers - WebIDs that may read the resource afterwards
 * @param scope - Whether the grants cover the container's content
 * @param fetch - Authenticated fetch function
 * @throws Error if the document cannot be read or written, or is no Turtle
 *
 * @public
 */
export async function writeReadGrants(
  aclUri: string,
  resourceUri: string,
  ownerWebId: string,
  readers: readonly string[],
  scope: ReadGrantScope,
  fetch: FetchFn,
): Promise<void> {
  const existing = await readAclDocument(aclUri, fetch);
  await writeAclDocument(aclUri, mergeReadGrantsTurtle(existing, aclUri, resourceUri, ownerWebId, readers, scope), fetch);
}

/**
 * Adds a contact to the container's ACL with read access (and `acl:default`)
 * unless they are already a grantee. Every other rule of the ACL stays.
 *
 * @public
 */
export async function grantContainerReadAccess(
  containerUri: string,
  ownerWebId: string,
  contactWebId: string,
  fetch: FetchFn
): Promise<void> {
  const aclUri = await discoverAclUri(containerUri, fetch);
  const existingAgents = await readAclAgents(aclUri, fetch);
  if (existingAgents.includes(contactWebId)) return;
  await writeReadGrants(aclUri, containerUri, ownerWebId, [...existingAgents, contactWebId], CONTAINER_READ, fetch);
}

/**
 * Best-effort grant of catalog read + app-container list-only access so the
 * contact can browse the owner's full file listing. Every other rule of
 * the two ACL documents stays. Errors are swallowed.
 *
 * @public
 */
export async function ensureDiscoveryAccess(
  catalogUri: string,
  appContainerUri: string,
  ownerWebId: string,
  contactWebId: string,
  fetch: FetchFn
): Promise<void> {
  try {
    const catalogAclUri = await discoverAclUri(catalogUri, fetch);
    const existingCatalogAgents = await readAclAgents(catalogAclUri, fetch);
    if (!existingCatalogAgents.includes(contactWebId)) {
      const scope = { readersInherit: false, ownerInherits: false };
      await writeReadGrants(catalogAclUri, catalogUri, ownerWebId, [...existingCatalogAgents, contactWebId], scope, fetch);
    }
  } catch {
    // best-effort; one side failing should not block the other
  }
  try {
    const appAclUri = await discoverAclUri(appContainerUri, fetch);
    const existingAppAgents = await readAclAgents(appAclUri, fetch);
    if (!existingAppAgents.includes(contactWebId)) {
      const scope = { readersInherit: false, ownerInherits: true };
      await writeReadGrants(appAclUri, appContainerUri, ownerWebId, [...existingAppAgents, contactWebId], scope, fetch);
    }
  } catch {
    // best-effort
  }
}
