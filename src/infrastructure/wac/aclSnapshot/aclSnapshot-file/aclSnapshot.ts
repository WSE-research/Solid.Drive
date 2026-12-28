/**
 * @packageDocumentation
 * Provides snapshot and restore operations for resource ACLs.
 *
 * @remarks
 * ACL documents are preserved verbatim rather than reconstructed from parsed
 * permissions, which could omit grants such as `acl:Write`, `acl:Control`,
 * `acl:agentClass`, `acl:agentGroup`, or `acl:origin`.
 *
 * Restoring the original document to the same ACL URI also preserves the
 * meaning of any relative IRIs it contains. A document restored to another
 * resource (a "keep both" restore) is rewritten so that its authorizations
 * name that resource; otherwise nothing in it would apply there, and under
 * WAC a resource with an ACL of its own in which nothing applies is closed
 * to everyone, its owner included.
 *
 * For the same reason no document is written in which the signed-in user
 * has no `acl:Control` over the target: without it the user could neither
 * read nor repair the rule afterwards.
 */

import { DataFactory, Parser } from "n3";
import type { Quad, Quad_Object, Quad_Subject } from "n3";
import type { FetchFn } from "@/types";
import { RDF_NAMESPACES } from "@/config";
import { serializeTurtle } from "@/infrastructure/solid/rdfUtils";
import { AclLinkMissingError, discoverAclUri, readAclDocument, writeAcl, writeAclDocument, writeResourceAcl } from "@/infrastructure/wac/aclManager";

const { namedNode, quad } = DataFactory;

const RDF_TYPE = `${RDF_NAMESPACES.RDF}type`;
const ACL = {
  Authorization: `${RDF_NAMESPACES.ACL}Authorization`,
  accessTo: `${RDF_NAMESPACES.ACL}accessTo`,
  default: `${RDF_NAMESPACES.ACL}default`,
  mode: `${RDF_NAMESPACES.ACL}mode`,
  Control: `${RDF_NAMESPACES.ACL}Control`,
  agent: `${RDF_NAMESPACES.ACL}agent`,
  agentClass: `${RDF_NAMESPACES.ACL}agentClass`,
  AuthenticatedAgent: `${RDF_NAMESPACES.ACL}AuthenticatedAgent`,
};
const FOAF_AGENT = `${RDF_NAMESPACES.FOAF}Agent`;
const ACL_PREFIXES = { acl: RDF_NAMESPACES.ACL };

/**
 * Options for {@link snapshotAcl}.
 *
 * @public
 */
export interface SnapshotAclOptions {
  /**
   * Count a resource for which the server announces no ACL (no
   * `rel="acl"` link) as one without an ACL of its own, instead of
   * throwing. A server that announces none has no ACL to lose.
   */
  noAclLinkMeansNoAcl?: boolean;
}

/**
 * Captures a resource's ACL document at the given snapshot URI.
 *
 * @param resourceUri - URI of the resource whose ACL should be captured.
 * @param snapshotUri - URI where the ACL snapshot should be stored.
 * @param fetch - Authenticated Solid fetch function.
 * @param options - See {@link SnapshotAclOptions}.
 *
 * @returns `true` when the snapshot is written, or `false` when no ACL exists.
 * @throws If ACL discovery or writing the snapshot fails.
 *
 * @public
 */
export async function snapshotAcl(
  resourceUri: string,
  snapshotUri: string,
  fetch: FetchFn,
  options: SnapshotAclOptions = {},
): Promise<boolean> {
  let aclUri: string;
  try {
    aclUri = await discoverAclUri(resourceUri, fetch);
  } catch (error) {
    if (options.noAclLinkMeansNoAcl && error instanceof AclLinkMissingError) return false;
    throw error;
  }
  const turtle = await readAclDocument(aclUri, fetch);
  if (turtle === null) return false;
  await writeAclDocument(snapshotUri, turtle, fetch);
  return true;
}

/**
 * Arguments for {@link restoreAclFromSnapshot}.
 *
 * @public
 */
export interface RestoreAclFromSnapshotArgs {
  /** URI of the stored ACL snapshot. */
  snapshotUri: string;
  /** The resource the snapshot was taken from. Its ACL URL is the base of the snapshot's relative IRIs. */
  originalResourceUri: string;
  /** The resource whose ACL is written. Differs from the original after a "keep both" restore. */
  targetResourceUri: string;
  /** WebID of the signed-in user, who must keep `acl:Control` over the target. */
  ownerWebId: string | undefined;
  /** Authenticated Solid fetch function. */
  fetch: FetchFn;
}

/**
 * Moves an ACL document from one resource to another: `acl:accessTo` and
 * `acl:default` statements that name the original resource name the target
 * instead, and IRIs inside the original ACL document (such as `<#owner>`)
 * become IRIs inside the target's.
 *
 * @internal
 */
function relocateRule(
  quads: Quad[],
  original: { resourceUri: string; aclUri: string },
  target: { resourceUri: string; aclUri: string },
): Quad[] {
  const intoTargetDocument = <Term extends Quad_Subject | Quad_Object>(term: Term): Term => {
    if (term.termType !== "NamedNode") return term;
    const isInOriginalDocument = term.value === original.aclUri || term.value.startsWith(`${original.aclUri}#`);
    return isInOriginalDocument ? (namedNode(`${target.aclUri}${term.value.slice(original.aclUri.length)}`) as Term) : term;
  };

  return quads.map((statement) => {
    const scopesOriginal =
      (statement.predicate.value === ACL.accessTo || statement.predicate.value === ACL.default) &&
      statement.object.termType === "NamedNode" &&
      statement.object.value === original.resourceUri;
    return quad(
      intoTargetDocument(statement.subject),
      statement.predicate,
      scopesOriginal ? namedNode(target.resourceUri) : intoTargetDocument(statement.object),
    );
  });
}

/**
 * True when some authorization in `quads` gives the signed-in user
 * `acl:Control` over `resourceUri` itself.
 *
 * @remarks
 * Deliberately narrow, so that a "yes" holds on every WAC server: the
 * authorization must be typed `acl:Authorization`, name the resource in
 * `acl:accessTo` with exactly this IRI, list `acl:Control`, and name the
 * user by `acl:agent`, or everyone by `acl:agentClass foaf:Agent`, or every
 * signed-in agent by `acl:agentClass acl:AuthenticatedAgent`. Control that
 * would come only through an `acl:agentGroup` is not counted, since the
 * group document is not read here.
 *
 * @internal
 */
function ownerKeepsControl(quads: Quad[], resourceUri: string, ownerWebId: string | undefined): boolean {
  const states = (subject: Quad_Subject, predicate: string, object: string): boolean =>
    quads.some(
      (statement) =>
        statement.subject.equals(subject) &&
        statement.predicate.value === predicate &&
        statement.object.termType === "NamedNode" &&
        statement.object.value === object,
    );

  return quads
    .filter((statement) => statement.predicate.value === RDF_TYPE && statement.object.value === ACL.Authorization)
    .some(({ subject }) => {
      if (!states(subject, ACL.accessTo, resourceUri) || !states(subject, ACL.mode, ACL.Control)) return false;
      if (states(subject, ACL.agentClass, FOAF_AGENT)) return true;
      if (!ownerWebId) return false;
      return states(subject, ACL.agent, ownerWebId) || states(subject, ACL.agentClass, ACL.AuthenticatedAgent);
    });
}

/**
 * Restores a previously captured ACL snapshot to a resource.
 *
 * @remarks
 * When the target is the resource the snapshot was taken from, the document
 * is written back byte for byte. When it is another resource, the document
 * is parsed with the original ACL URL as base, moved to the target (see
 * {@link relocateRule}), and written as new Turtle.
 *
 * Nothing is written, and the result is `false`, when the document would
 * leave the signed-in user without `acl:Control` over the target (see
 * {@link ownerKeepsControl}); the target then keeps the access it inherits.
 * That covers a snapshot whose authorizations name another resource, for
 * example the file instead of its container. The same holds when the
 * target's ACL URL does not begin with the target's own URL, because the
 * original ACL URL cannot be derived then.
 *
 * @returns `true` when the ACL is written, or `false` when there is no
 * snapshot or the rule was skipped.
 * @throws If reading the snapshot, ACL discovery, parsing the snapshot, or
 * writing the ACL fails.
 *
 * @public
 */
export async function restoreAclFromSnapshot(args: RestoreAclFromSnapshotArgs): Promise<boolean> {
  const { snapshotUri, originalResourceUri, targetResourceUri, ownerWebId, fetch } = args;

  const response = await fetch(snapshotUri);
  if (response.status === 404) return false;
  if (!response.ok) {
    throw new Error(`Failed to read ACL snapshot ${snapshotUri}: ${response.status} ${response.statusText}`);
  }
  const snapshot = await response.text();

  const targetAclUri = await discoverAclUri(targetResourceUri, fetch);
  const isRelocated = targetResourceUri !== originalResourceUri;
  if (isRelocated && !targetAclUri.startsWith(targetResourceUri)) return false;
  const originalAclUri = isRelocated
    ? `${originalResourceUri}${targetAclUri.slice(targetResourceUri.length)}`
    : targetAclUri;

  const statements = new Parser({ baseIRI: originalAclUri }).parse(snapshot);
  const rule = isRelocated
    ? relocateRule(
        statements,
        { resourceUri: originalResourceUri, aclUri: originalAclUri },
        { resourceUri: targetResourceUri, aclUri: targetAclUri },
      )
    : statements;
  if (!ownerKeepsControl(rule, targetResourceUri, ownerWebId)) return false;

  await writeAclDocument(targetAclUri, isRelocated ? serializeTurtle(rule, ACL_PREFIXES) : snapshot, fetch);
  return true;
}

/**
 * Writes an access rule that admits only the signed-in user to a
 * resource, with full access. A container's rule is also its default, so
 * what it holds without a rule of its own is closed to others too.
 *
 * @throws When there is no signed-in user, or ACL discovery or the write fails.
 *
 * @public
 */
export async function writeOwnerOnlyAcl(resourceUri: string, ownerWebId: string | undefined, fetch: FetchFn): Promise<void> {
  if (!ownerWebId) throw new Error(`Nobody is signed in to keep ${resourceUri} private to.`);
  const aclUri = await discoverAclUri(resourceUri, fetch);
  if (resourceUri.endsWith("/")) await writeAcl(aclUri, resourceUri, ownerWebId, [], fetch);
  else await writeResourceAcl(aclUri, resourceUri, ownerWebId, [], fetch);
}

/**
 * Writes a saved access rule back, as {@link restoreAclFromSnapshot}
 * does, and when that writes nothing (no snapshot, or a rule that would
 * not leave the signed-in user in control), a rule that admits only the
 * signed-in user ({@link writeOwnerOnlyAcl}).
 *
 * @remarks
 * A restored resource that had a rule of its own must not fall under the
 * rule of its folder: that rule can admit people that its own rule did
 * not. When the saved rule cannot be written as saved, the resource is
 * therefore closed to everybody but its owner, who can share it again.
 * Fewer people than before may have access, never more.
 *
 * @returns `true` when the saved rule was written, `false` when the
 * owner-only rule was written instead.
 * @throws If reading the snapshot, ACL discovery, parsing, or a write
 * fails, or nobody is signed in when the owner-only rule is needed. A
 * restore then rolls back, so that its trash entry keeps the saved rule.
 *
 * @public
 */
export async function restoreAclOrKeepPrivate(args: RestoreAclFromSnapshotArgs): Promise<boolean> {
  if (await restoreAclFromSnapshot(args)) return true;
  await writeOwnerOnlyAcl(args.targetResourceUri, args.ownerWebId, args.fetch);
  return false;
}
