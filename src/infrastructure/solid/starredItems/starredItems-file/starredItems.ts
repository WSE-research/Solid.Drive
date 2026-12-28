/**
 * @packageDocumentation
 * The user's starred items: one private document in the app container,
 * `<storage root>my-solid-app/starred.ttl`, that only the owner can read.
 *
 * @remarks
 * Each star is a `bookm:Bookmark` of the W3C bookmark vocabulary (the one
 * SolidOS uses for bookmarks) that `bookm:recalls` the starred item and
 * carries the time it was starred as `dcterms:created`:
 *
 * ```turtle
 * <#star-1> a bookm:Bookmark ;
 *   bookm:recalls <https://alice.example/documents/report/> ;
 *   dcterms:created "2026-12-26T10:00:00.000Z"^^xsd:dateTime .
 * ```
 *
 * The item is named by the address Solid.Drive lists it under: the
 * container of a file in Solid.Drive's layout (the folder that holds the
 * file and its `index.ttl`), the container of a folder, and the file itself
 * for a file outside that layout. Starring writes nothing else: no catalog
 * row and no `index.ttl` changes, so a shared catalog never reveals a star.
 *
 * - The document is created empty, and gets an access rule of its own that
 *   grants only the owner Read, Write and Control, before the first star is
 *   written into it. A star is never written while the document has no
 *   access rule of its own.
 * - Every write goes through `updateRdfDocument`: an N3 Patch that names
 *   only the statements that change, or a conditional `PUT`, retried when
 *   another tab or device wrote in between. Statements this module does not
 *   know stay as they are; only the bookmarks that recall the item change.
 * - Writes of one tab to the same document run one after the other, so a
 *   star and an unstar of the same item in quick succession land in order.
 */

import { DataFactory, Parser as N3Parser, Store as N3Store } from "n3";
import type { Quad, Term } from "n3";
import type { FetchFn } from "@/types";
import { APP_CONTAINER_PATH, CONTENT_TYPES, RDF_NAMESPACES, RDF_TYPE_URI, STARRED_DOCUMENT_FILENAME } from "@/config";
import { putIfAbsent } from "@/infrastructure/solid/preconditions";
import { updateRdfDocument, type UpdateRdfDocumentOptions } from "@/infrastructure/solid/rdfDocumentUpdate";
import { isSafeIri, serializeTurtle } from "@/infrastructure/solid/rdfUtils";
import { AclLinkMissingError, discoverAclUri, readAclDocument, writeResourceAcl } from "@/infrastructure/wac/aclManager";

const { namedNode, literal, quad } = DataFactory;

const BOOKMARK = namedNode(`${RDF_NAMESPACES.BOOKMARK}Bookmark`);
const RECALLS = namedNode(`${RDF_NAMESPACES.BOOKMARK}recalls`);
const CREATED = namedNode(`${RDF_NAMESPACES.DCTERMS}created`);
const RDF_TYPE = namedNode(RDF_TYPE_URI);
const XSD_DATE_TIME = namedNode(`${RDF_NAMESPACES.XSD}dateTime`);

/** Media types of the N3 family, which the N3 parser reads. */
const N3_FAMILY = new Set([CONTENT_TYPES.TURTLE, CONTENT_TYPES.N3, "application/n-triples", "application/trig", "application/n-quads"]);

const TURTLE_PREFIXES = {
  bookm: RDF_NAMESPACES.BOOKMARK,
  dcterms: RDF_NAMESPACES.DCTERMS,
  xsd: RDF_NAMESPACES.XSD,
};

/**
 * One starred item.
 *
 * @public
 */
export interface StarRecord {
  /** The starred item's address, in normal form (see {@link starKey}). */
  itemUri: string;
  /** When the item was starred (ISO 8601), or undefined when the record does not say. */
  created: string | undefined;
}

/**
 * Thrown when the starred document could not be read: the server answered
 * with an error other than 404 or 410.
 *
 * @public
 */
export class StarredDocumentReadError extends Error {
  readonly documentUri: string;
  readonly status: number;

  constructor(documentUri: string, status: number, statusText: string) {
    super(`Failed to read ${documentUri}: ${status} ${statusText}`);
    this.name = "StarredDocumentReadError";
    this.documentUri = documentUri;
    this.status = status;
  }
}

/**
 * Thrown instead of writing a star when the server announces no access
 * rule for the starred document (no `Link: <…>; rel="acl"`): Solid.Drive
 * could not make it readable by the owner only.
 *
 * @public
 */
export class StarredDocumentNotPrivateError extends Error {
  readonly documentUri: string;

  constructor(documentUri: string) {
    super(`${documentUri} was not written: the server offers no access rule for it, so the stars could not be kept private.`);
    this.name = "StarredDocumentNotPrivateError";
    this.documentUri = documentUri;
  }
}

/**
 * The normal form of an address, as `URL` writes it (scheme and host in
 * lower case, no default port, dot segments resolved). Two spellings of
 * one item get the same key. A value that is not a URL is returned as it is.
 *
 * @public
 */
export function starKey(uri: string): string {
  try {
    return new URL(uri).href;
  } catch {
    return uri;
  }
}

/**
 * The address of the starred document of the Pod with this storage root:
 * `<storage root>my-solid-app/starred.ttl`.
 *
 * @public
 */
export function getStarredDocumentUri(storageRoot: string): string {
  return `${storageRoot}${APP_CONTAINER_PATH}${STARRED_DOCUMENT_FILENAME}`;
}

/**
 * Whether `uri` is the starred document of the Pod with this storage root.
 * Compares the exact address (in normal form), not the file name: a file
 * called `starred.ttl` anywhere else is not the document.
 *
 * @public
 */
export function isStarredDocumentUri(uri: string, storageRoot: string): boolean {
  return starKey(uri) === starKey(getStarredDocumentUri(storageRoot));
}

/**
 * Whether an item can be starred: its address is an absolute `http(s)` IRI
 * that Turtle and N3 Patch can carry between angle brackets.
 *
 * @public
 */
export function canBeStarred(itemUri: string): boolean {
  return isSafeIri(itemUri);
}

function isEarlier(candidate: string | undefined, current: string | undefined): boolean {
  if (candidate === undefined) return false;
  if (current === undefined) return true;
  return Date.parse(candidate) < Date.parse(current);
}

function createdOf(store: N3Store, subject: Term): string | undefined {
  let earliest: string | undefined;
  for (const statement of store.getQuads(subject, CREATED, null, null)) {
    if (statement.object.termType !== "Literal") continue;
    const time = Date.parse(statement.object.value);
    if (Number.isNaN(time)) continue;
    const value = new Date(time).toISOString();
    if (isEarlier(value, earliest)) earliest = value;
  }
  return earliest;
}

function isBookmark(store: N3Store, subject: Term): boolean {
  return store.countQuads(subject, RDF_TYPE, BOOKMARK, null) > 0;
}

/** The `bookm:recalls` statements of bookmarks whose item is one of `items` (keys), or all of them. */
function recallStatements(store: N3Store, items?: ReadonlySet<string>): Quad[] {
  return store
    .getQuads(null, RECALLS, null, null)
    .filter((statement) => statement.object.termType === "NamedNode" && isBookmark(store, statement.subject))
    .filter((statement) => !items || items.has(starKey(statement.object.value)));
}

/**
 * The stars a set of statements holds, one per item: every
 * `bookm:Bookmark` with a `bookm:recalls` of an address. When two
 * bookmarks recall the same item (two tabs starred it at the same moment),
 * the earlier time counts.
 *
 * @public
 */
export function starsFromQuads(quads: readonly Quad[]): StarRecord[] {
  const store = new N3Store([...quads]);
  const byItem = new Map<string, StarRecord>();
  for (const statement of recallStatements(store)) {
    const itemUri = starKey(statement.object.value);
    const created = createdOf(store, statement.subject);
    const known = byItem.get(itemUri);
    if (!known || isEarlier(created, known.created)) byItem.set(itemUri, { itemUri, created });
  }
  return [...byItem.values()];
}

/**
 * Parses the starred document. Throws for a media type outside the N3
 * family and for text that is not valid, so no write is ever built from
 * part of the document.
 *
 * @internal
 */
function parseDocument(text: string, documentUri: string, contentType: string | null): Quad[] {
  const mediaType = contentType?.split(";")[0].trim().toLowerCase();
  if (mediaType && !N3_FAMILY.has(mediaType)) {
    throw new Error(`${documentUri} is served as ${mediaType}, not as Turtle, so it was not read`);
  }
  return new N3Parser({ baseIRI: documentUri }).parse(text);
}

const UPDATE_OPTIONS: UpdateRdfDocumentOptions = {
  parse: (text, documentUri, contentType) => ({ quads: parseDocument(text, documentUri, contentType) }),
  serialize: (quads) => serializeTurtle(quads, TURTLE_PREFIXES),
};

/**
 * Reads the stars of the starred document. A document that does not exist
 * yet (404 or 410) holds none.
 *
 * @throws {@link StarredDocumentReadError} when the server answers with
 * another error, and Error when the document is not valid Turtle.
 *
 * @public
 */
export async function readStars(documentUri: string, fetch: FetchFn): Promise<StarRecord[]> {
  const response = await fetch(documentUri, { cache: "no-store", headers: { Accept: CONTENT_TYPES.TURTLE } });
  if (response.status === 404 || response.status === 410) return [];
  if (!response.ok) throw new StarredDocumentReadError(documentUri, response.status, response.statusText);
  return starsFromQuads(parseDocument(await response.text(), documentUri, response.headers.get("Content-Type")));
}

/** Writes of this tab, by document, so they land in the order they were made. */
const writeQueues = new Map<string, Promise<unknown>>();

function enqueue<T>(documentUri: string, task: () => Promise<T>): Promise<T> {
  const previous = writeQueues.get(documentUri) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(task);
  const settled = run.catch(() => undefined);
  writeQueues.set(documentUri, settled);
  void settled.then(() => {
    if (writeQueues.get(documentUri) === settled) writeQueues.delete(documentUri);
  });
  return run;
}

/**
 * Creates the document empty unless it exists, and gives it an access rule
 * that grants only the owner Read, Write and Control unless it has one of
 * its own. An existing rule is kept: the owner may have changed it.
 *
 * @internal
 */
async function makeDocumentPrivate(documentUri: string, ownerWebId: string, fetch: FetchFn): Promise<void> {
  const outcome = await putIfAbsent(documentUri, { body: "", contentType: CONTENT_TYPES.TURTLE }, fetch);
  if (outcome.kind === "failed") throw new Error(`Could not create ${documentUri}: ${outcome.status}`);
  let aclUri: string;
  try {
    aclUri = await discoverAclUri(documentUri, fetch);
  } catch (error) {
    if (error instanceof AclLinkMissingError) throw new StarredDocumentNotPrivateError(documentUri);
    throw error;
  }
  if (outcome.kind === "exists" && (await readAclDocument(aclUri, fetch)) !== null) return;
  await writeResourceAcl(aclUri, documentUri, ownerWebId, [], fetch);
}

/** Documents made private in this session, by document and owner. */
const privateDocuments = new Map<string, Promise<void>>();

function ensurePrivateDocument(documentUri: string, ownerWebId: string, fetch: FetchFn): Promise<void> {
  const key = `${documentUri} ${ownerWebId}`;
  let pending = privateDocuments.get(key);
  if (!pending) {
    pending = makeDocumentPrivate(documentUri, ownerWebId, fetch);
    privateDocuments.set(key, pending);
    pending.catch(() => privateDocuments.delete(key));
  }
  return pending;
}

/**
 * Removes the `bookm:recalls` statement of every bookmark that recalls one
 * of `items`, and every statement of a bookmark that then recalls nothing
 * else. Returns how many items lost a star.
 *
 * @internal
 */
function removeRecalls(store: N3Store, items: ReadonlySet<string>): number {
  const statements = recallStatements(store, items);
  const subjects = new Map(statements.map((statement) => [statement.subject.value, statement.subject]));
  store.removeQuads(statements);
  for (const subject of subjects.values()) {
    if (store.countQuads(subject, RECALLS, null, null) === 0) store.removeQuads(store.getQuads(subject, null, null, null));
  }
  return new Set(statements.map((statement) => starKey(statement.object.value))).size;
}

/**
 * Arguments of {@link starItem}.
 *
 * @public
 */
export interface StarItemArgs {
  /** The starred document (see {@link getStarredDocumentUri}). */
  documentUri: string;
  /** The item to star. */
  itemUri: string;
  /** The owner's WebID, the only agent the document's access rule names. */
  ownerWebId: string;
  fetch: FetchFn;
  /** When the item is starred; defaults to now. */
  now?: Date;
}

/**
 * Stars an item: adds a bookmark that recalls it, unless one does already.
 *
 * @remarks
 * The document is made private first (see the file docs). If it is gone
 * again when the star is written, it is made private once more instead of
 * being created with the star in it.
 *
 * @throws Error when the item cannot be starred ({@link canBeStarred}),
 * {@link StarredDocumentNotPrivateError} when the document cannot be made
 * private, and whatever `updateRdfDocument` throws.
 *
 * @public
 */
export function starItem({ documentUri, itemUri, ownerWebId, fetch, now = new Date() }: StarItemArgs): Promise<void> {
  if (!canBeStarred(itemUri)) return Promise.reject(new Error(`Cannot star ${JSON.stringify(itemUri)}: not an http(s) address`));
  const item = starKey(itemUri);
  return enqueue(documentUri, async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      await ensurePrivateDocument(documentUri, ownerWebId, fetch);
      const outcome = { documentWasGone: false };
      await updateRdfDocument(
        documentUri,
        fetch,
        (store, { exists }) => {
          // Never create the document with a star in it: it would have no access rule of its own.
          if (!exists) {
            outcome.documentWasGone = true;
            return false;
          }
          if (recallStatements(store, new Set([item])).length > 0) return false;
          const subject = namedNode(`${documentUri}#star-${crypto.randomUUID()}`);
          store.addQuads([
            quad(subject, RDF_TYPE, BOOKMARK),
            quad(subject, RECALLS, namedNode(item)),
            quad(subject, CREATED, literal(now.toISOString(), XSD_DATE_TIME)),
          ]);
        },
        UPDATE_OPTIONS,
      );
      if (!outcome.documentWasGone) return;
      privateDocuments.delete(`${documentUri} ${ownerWebId}`);
    }
    throw new Error(`${documentUri} disappeared while the star was written`);
  });
}

/**
 * Arguments of {@link unstarItem}.
 *
 * @public
 */
export interface UnstarItemArgs {
  documentUri: string;
  itemUri: string;
  fetch: FetchFn;
}

/**
 * Removes the star of an item: every bookmark that recalls it, and nothing
 * else. Does nothing when the document does not exist or holds no star of
 * the item.
 *
 * @throws whatever `updateRdfDocument` throws.
 *
 * @public
 */
export function unstarItem({ documentUri, itemUri, fetch }: UnstarItemArgs): Promise<void> {
  const items = new Set([starKey(itemUri)]);
  return enqueue(documentUri, () =>
    updateRdfDocument(
      documentUri,
      fetch,
      (store, { exists }) => (exists && removeRecalls(store, items) > 0 ? undefined : false),
      UPDATE_OPTIONS,
    ),
  );
}

/** Whether the Pod says the resource is gone (404 or 410). Any other answer, or none, is not proof. */
async function isGone(uri: string, fetch: FetchFn): Promise<boolean> {
  try {
    const response = await fetch(uri, { method: "HEAD", cache: "no-store" });
    return response.status === 404 || response.status === 410;
  } catch {
    return false;
  }
}

/**
 * Arguments of {@link forgetStarsOfDeletedItem}.
 *
 * @public
 */
export interface ForgetStarsArgs {
  documentUri: string;
  /** The address the item had: a file, a file's container, or a folder. */
  itemUri: string;
  fetch: FetchFn;
}

/**
 * After an item was deleted for good, removes its star and the stars of
 * everything that was inside it, if it was a folder.
 *
 * @remarks
 * Only stars whose item the Pod reports as gone (404 or 410) are removed:
 * an item that was created again at the same address since, or one that
 * cannot be checked right now, keeps its star.
 *
 * @returns The items whose star was removed.
 *
 * @public
 */
export async function forgetStarsOfDeletedItem({ documentUri, itemUri, fetch }: ForgetStarsArgs): Promise<string[]> {
  const root = starKey(itemUri);
  const covers = (uri: string) => uri === root || (root.endsWith("/") && uri.startsWith(root));
  const candidates = (await readStars(documentUri, fetch)).map((star) => star.itemUri).filter(covers);
  if (candidates.length === 0) return [];
  const checks = await Promise.all(candidates.map(async (uri) => ((await isGone(uri, fetch)) ? uri : null)));
  const gone = checks.filter((uri): uri is string => uri !== null);
  if (gone.length === 0) return [];
  const items = new Set(gone);
  await enqueue(documentUri, () =>
    updateRdfDocument(
      documentUri,
      fetch,
      (store, { exists }) => (exists && removeRecalls(store, items) > 0 ? undefined : false),
      UPDATE_OPTIONS,
    ),
  );
  return gone;
}

/**
 * Test-only: forgets which documents were made private and drops the write queues.
 *
 * @internal
 */
export function __resetStarredItemsForTests(): void {
  privateDocuments.clear();
  writeQueues.clear();
}
