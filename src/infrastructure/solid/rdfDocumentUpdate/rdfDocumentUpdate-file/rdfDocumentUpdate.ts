/**
 * @packageDocumentation
 * Read-modify-write of a whole RDF document that does not lose concurrent
 * changes made by other clients.
 *
 * @remarks
 * The document is read (asking for Turtle, accepting JSON-LD, see
 * {@link RDF_DOCUMENT_ACCEPT}), the caller's mutation runs on an N3 store,
 * and the difference between the store before and after is written back.
 * The caller's `parse` throws for a document it cannot read completely,
 * so a write is never built from part of a document.
 *
 * - When the server advertises N3 Patch (`Accept-Patch: text/n3`), only
 *   that difference is sent, as a `solid:InsertDeletePatch`. The server
 *   applies it atomically, so rows written or removed by others in the
 *   meantime stay as they are, with or without an entity tag. For every
 *   existing subject that only gains statements, one of its unchanged
 *   statements is deleted and re-inserted as a guard, so if another client
 *   removed that subject (or the whole document) the patch fails instead
 *   of leaving orphaned statements. A 409 (a statement to delete is gone)
 *   or 404 or 410 (the document is gone) re-reads and retries. N3 Patch
 *   cannot name a blank node (Solid Protocol, 5.3.1), so a statement with
 *   a blank node that the mutation removed is left out of the patch and
 *   stays in the document, as Solid.Sync does: removing a catalog row
 *   removes its named statements, and a blank-node description of it
 *   stays behind, unlisted. Only a mutation that adds a statement with a
 *   blank node needs the whole document written.
 * - Otherwise (no N3 Patch, such as the PHP Solid Server; a 405, 415, 422,
 *   or 501 answer to the patch; or a mutation that adds a statement with a
 *   blank node), the whole document is PUT, and only with a
 *   precondition: `If-None-Match: *` when it did not exist yet,
 *   `If-Match: <ETag>` with a strong entity tag, and otherwise
 *   `If-Unmodified-Since: <Last-Modified>` after a `HEAD` right before the
 *   `PUT`, with the same `Accept` as the read, found the document
 *   unchanged (entity tag by weak comparison, `Last-Modified`,
 *   `Content-Length`). On 412, or when that check finds
 *   the document changed, it is read again, the mutation is applied again,
 *   and the write is retried, up to a bounded number of attempts with
 *   exponential back-off ({@link RdfDocumentKeptChangingError} when every
 *   attempt failed so). A document with neither a strong entity tag nor
 *   `Last-Modified` is not written at all: {@link NoWritePreconditionError}.
 *
 * A read answered with 404 or 410 means the document does not exist yet.
 *
 * Residual risk on a server without N3 Patch and without strong entity
 * tags: a write by another client that lands between the `HEAD` and the
 * `PUT`, within the same second as the `Last-Modified` that was read, is
 * overwritten, since `Last-Modified` has one-second resolution.
 *
 * The mutation may run once per attempt, so it must not have side
 * effects that are wrong to repeat.
 */

import { Store as N3Store, Writer as N3Writer } from "n3";
import type { Quad } from "n3";
import type { FetchFn } from "@/types";
import { CONTENT_TYPES, RDF_NAMESPACES } from "@/config";
import { versionOf, versionStateSince } from "@/infrastructure/solid/preconditions";

/** Attempts before {@link updateRdfDocument} gives up on a document that keeps changing. */
export const DEFAULT_MAX_UPDATE_ATTEMPTS = 8;

/** Upper bound of one back-off delay between attempts. */
const MAX_BACKOFF_MS = 1000;

/** Answers to a PATCH that mean "this server can't apply this patch format". */
const PATCH_UNSUPPORTED_STATUSES = new Set([405, 415, 501]);

const RDF_TYPE = `${RDF_NAMESPACES.RDF}type`;

/**
 * The `Accept` header for reading an RDF document: Turtle first, JSON-LD
 * next, and anything else last. The last entry makes a server send a
 * document it cannot convert (plain text, for example) as it is, instead
 * of refusing the request, so a caller can tell "this is not RDF" from
 * "this could not be loaded".
 *
 * @public
 */
export const RDF_DOCUMENT_ACCEPT = `${CONTENT_TYPES.TURTLE}, ${CONTENT_TYPES.JSON_LD};q=0.9, */*;q=0.1`;

/**
 * Thrown when the document could not be read: the server answered with an
 * error other than 404 or 410.
 *
 * @public
 */
export class RdfDocumentReadError extends Error {
  readonly documentUri: string;
  readonly status: number;

  constructor(documentUri: string, status: number, statusText: string) {
    super(`Failed to read ${documentUri}: ${status} ${statusText}`);
    this.name = "RdfDocumentReadError";
    this.documentUri = documentUri;
    this.status = status;
  }
}

/**
 * Thrown instead of writing when the server offers no N3 Patch, no strong
 * entity tag, and no `Last-Modified` for the document, so a whole-document
 * `PUT` could not be made conditional and could overwrite another
 * client's change unnoticed.
 *
 * @public
 */
export class NoWritePreconditionError extends Error {
  readonly documentUri: string;

  constructor(documentUri: string) {
    super(
      `${documentUri} was not written: the server offers neither N3 Patch nor an entity tag or ` +
      `Last-Modified date to make the write conditional, so it could overwrite another app's change.`,
    );
    this.name = "NoWritePreconditionError";
    this.documentUri = documentUri;
  }
}

/**
 * Thrown when the document changed between the read and the write in
 * every one of the allowed attempts, so the change was not written.
 *
 * @public
 */
export class RdfDocumentKeptChangingError extends Error {
  readonly documentUri: string;
  readonly attempts: number;

  constructor(documentUri: string, attempts: number) {
    super(`${documentUri} kept changing during ${attempts} attempts to update it, so the change was not written`);
    this.name = "RdfDocumentKeptChangingError";
    this.documentUri = documentUri;
    this.attempts = attempts;
  }
}

/**
 * True when a PATCH response says the server doesn't support the patch
 * format, so the caller should fall back to a conditional PUT.
 *
 * @public
 */
export function isPatchUnsupported(status: number): boolean {
  return PATCH_UNSUPPORTED_STATUSES.has(status);
}

/**
 * A parsed document: every statement in it. A parser that cannot read the
 * whole document throws instead, since a write built from part of it
 * would drop the rest.
 *
 * @public
 */
export interface ParsedRdfDocument {
  quads: Quad[];
}

/**
 * Changes the document in place. Returning false cancels the write.
 * May run more than once when a concurrent write forces a retry, each
 * time against the freshly read document.
 *
 * @public
 */
export type RdfDocumentMutation = (store: N3Store, context: { exists: boolean }) => void | false | Promise<void | false>;

/**
 * Options for {@link updateRdfDocument}.
 *
 * @public
 */
export interface UpdateRdfDocumentOptions {
  /**
   * Parses the document, given the `Content-Type` it was served with (null
   * when the server sent none). Throws when not every statement can be read.
   */
  parse: (text: string, documentUri: string, contentType: string | null) => ParsedRdfDocument | Promise<ParsedRdfDocument>;
  /** Serializes the full document for the PUT path. */
  serialize: (quads: Quad[]) => string;
  /** Defaults to {@link DEFAULT_MAX_UPDATE_ATTEMPTS}. */
  maxAttempts?: number;
}

type AttemptOutcome = "done" | "conflict";

function header(response: Response, name: string): string | null {
  // Some callers' test doubles return bare objects without headers.
  return response.headers?.get?.(name) ?? null;
}

function acceptsN3Patch(response: Response): boolean {
  const acceptPatch = header(response, "Accept-Patch") ?? "";
  return acceptPatch.split(",").some((type) => type.trim().split(";")[0].toLowerCase() === CONTENT_TYPES.N3);
}

function isStrongEtag(etag: string | null): etag is string {
  return !!etag && !etag.startsWith("W/");
}

function toNTriples(quads: Quad[]): string {
  return new N3Writer({ format: "N-Triples" }).quadsToString(quads);
}

function buildInsertDeletePatch(inserts: Quad[], deletes: Quad[]): string {
  const clauses: string[] = [];
  if (deletes.length > 0) clauses.push(`solid:deletes {\n${toNTriples(deletes)}}`);
  if (inserts.length > 0) clauses.push(`solid:inserts {\n${toNTriples(inserts)}}`);
  return `@prefix solid: <${RDF_NAMESPACES.SOLID_TERMS}> .\n\n_:patch a solid:InsertDeletePatch ;\n  ${clauses.join(" ;\n  ")} .\n`;
}

function difference(from: N3Store, without: N3Store): Quad[] {
  return from
    .getQuads(null, null, null, null)
    .filter((q) => without.countQuads(q.subject, q.predicate, q.object, q.graph) === 0);
}

/** 404 and 410 both say that there is no document at the address. */
function isGone(status: number): boolean {
  return status === 404 || status === 410;
}

/** N3 Patch forbids blank nodes in inserts and deletes (Solid Protocol, 5.3.1). */
function hasBlankNode(q: Quad): boolean {
  return q.subject.termType === "BlankNode" || q.object.termType === "BlankNode" || q.graph.termType === "BlankNode";
}

/**
 * For every existing subject that gains statements but loses none, one
 * of its unchanged statements (its `rdf:type` if it has one), to be
 * deleted and re-inserted by the patch. If another client removed that
 * subject or the whole document in the meantime, the delete fails with
 * 409 or 404 and the update is retried, instead of the inserts landing
 * as orphaned statements.
 *
 * @internal
 */
function guardStatements(before: N3Store, after: N3Store, inserts: Quad[], deletes: Quad[]): Quad[] {
  const covered = new Set(deletes.map((q) => q.subject.value));
  const guards: Quad[] = [];
  for (const insert of inserts) {
    const subject = insert.subject;
    if (subject.termType !== "NamedNode" || covered.has(subject.value)) continue;
    covered.add(subject.value);
    const unchanged = before
      .getQuads(subject, null, null, null)
      .filter((q) => !hasBlankNode(q) && after.countQuads(q.subject, q.predicate, q.object, q.graph) > 0);
    const guard = unchanged.find((q) => q.predicate.value === RDF_TYPE) ?? unchanged[0];
    if (guard) guards.push(guard);
  }
  return guards;
}

/** Exponential back-off with full jitter: up to 100 ms before the second attempt, doubling to at most 1 s. */
function backoff(attempt: number): Promise<void> {
  const delayMs = Math.floor(Math.random() * Math.min(MAX_BACKOFF_MS, 25 * 2 ** attempt));
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

/**
 * The precondition headers for a whole-document `PUT`, or `"conflict"`
 * when a check right before it finds that the document changed since
 * `getResponse`.
 *
 * @throws {@link NoWritePreconditionError} when there is nothing to make
 * the `PUT` conditional on.
 *
 * @internal
 */
async function putPreconditions(
  documentUri: string,
  getResponse: Response,
  exists: boolean,
  fetch: FetchFn,
): Promise<Record<string, string> | "conflict"> {
  if (!exists) return { "If-None-Match": "*" };
  const etag = header(getResponse, "ETag");
  if (isStrongEtag(etag)) return { "If-Match": etag };
  const lastModified = header(getResponse, "Last-Modified");
  if (!lastModified) throw new NoWritePreconditionError(documentUri);
  // If-Unmodified-Since has one-second resolution, so a change within the
  // same second as the version read would pass it. Compare the validators
  // right before the PUT as well, which catches every such change made
  // before this check.
  if ((await versionStateSince(documentUri, versionOf(getResponse), fetch, RDF_DOCUMENT_ACCEPT)) !== "unchanged") return "conflict";
  return { "If-Unmodified-Since": lastModified };
}

async function attemptUpdate(
  documentUri: string,
  fetch: FetchFn,
  mutate: RdfDocumentMutation,
  options: UpdateRdfDocumentOptions,
): Promise<AttemptOutcome> {
  const getResponse = await fetch(documentUri, { cache: "no-store", headers: { Accept: RDF_DOCUMENT_ACCEPT } });
  const exists = !isGone(getResponse.status);
  if (!getResponse.ok && exists) {
    throw new RdfDocumentReadError(documentUri, getResponse.status, getResponse.statusText);
  }
  const parsed = exists
    ? await options.parse(await getResponse.text(), documentUri, header(getResponse, "Content-Type"))
    : { quads: [] };

  // `before` is only needed to compute a patch.
  const before = exists && acceptsN3Patch(getResponse) ? new N3Store(parsed.quads) : null;
  const store = new N3Store(parsed.quads);
  if ((await mutate(store, { exists })) === false) return "done";

  if (before) {
    const inserts = difference(store, before);
    // A removed statement with a blank node cannot be named in the patch,
    // so it stays (see the file docs).
    const deletes = difference(before, store).filter((q) => !hasBlankNode(q));
    if (inserts.length === 0 && deletes.length === 0) return "done";
    if (!inserts.some(hasBlankNode)) {
      const guards = guardStatements(before, store, inserts, deletes);
      const patchResponse = await fetch(documentUri, {
        method: "PATCH",
        headers: { "Content-Type": CONTENT_TYPES.N3 },
        body: buildInsertDeletePatch([...inserts, ...guards], [...deletes, ...guards]),
      });
      if (patchResponse.ok) return "done";
      if (patchResponse.status === 409 || isGone(patchResponse.status)) return "conflict";
      if (!isPatchUnsupported(patchResponse.status) && patchResponse.status !== 422) {
        throw new Error(`Failed to patch ${documentUri}: ${patchResponse.status} ${patchResponse.statusText}`);
      }
    }
  }

  const preconditions = await putPreconditions(documentUri, getResponse, exists, fetch);
  if (preconditions === "conflict") return "conflict";
  const putResponse = await fetch(documentUri, {
    method: "PUT",
    headers: { "Content-Type": CONTENT_TYPES.TURTLE, ...preconditions },
    body: options.serialize(store.getQuads(null, null, null, null)),
  });
  if (putResponse.ok) return "done";
  if (putResponse.status === 412) return "conflict";
  throw new Error(`Failed to write ${documentUri}: ${putResponse.status} ${putResponse.statusText}`);
}

/**
 * Applies `mutate` to the RDF document at `documentUri` without losing
 * concurrent writes by other clients. See the file docs for the patch
 * path, the conditional-PUT fallback, and the retry bound.
 *
 * @throws {@link RdfDocumentReadError} if the read fails,
 * {@link NoWritePreconditionError} if a whole-document write could not be
 * made conditional, {@link RdfDocumentKeptChangingError} if the document
 * changed in every one of the allowed attempts, whatever `parse` throws,
 * and Error if the write fails.
 *
 * @public
 */
export async function updateRdfDocument(
  documentUri: string,
  fetch: FetchFn,
  mutate: RdfDocumentMutation,
  options: UpdateRdfDocumentOptions,
): Promise<void> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_UPDATE_ATTEMPTS;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (attempt > 1) await backoff(attempt);
    if ((await attemptUpdate(documentUri, fetch, mutate, options)) === "done") return;
  }
  throw new RdfDocumentKeptChangingError(documentUri, maxAttempts);
}
