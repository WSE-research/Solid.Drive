/**
 * DCAT catalog operations for Solid pods.
 *
 * @packageDocumentation
 * Provides CRUD operations for DCAT catalogs stored as Turtle documents.
 *
 * @remarks
 * A catalog is read asking for Turtle and accepting JSON-LD
 * ({@link readCatalog}). Its rows are the `dcat:dataset` links of the
 * catalog itself, the subject named by the catalog's own URI; links of any
 * other subject in the same document are not rows.
 *
 * Catalog mutations load the document into an N3 store and update it in
 * memory, but only a document that was read completely: one that could
 * not be loaded, that is damaged (part of it is not valid RDF), or that
 * holds text but no statement at all is not written to, and the write
 * throws a {@link CatalogReadError} instead. The change is written with
 * `updateRdfDocument`: as an N3 Patch naming only the added and removed
 * statements when the server supports it, otherwise as a whole-document
 * PUT that always carries a precondition and re-reads, re-applies, and
 * retries on 412. Either way a concurrent writer's rows are neither lost
 * nor brought back.
 */

import { Lexer as N3Lexer, Parser as N3Parser, Store as N3Store, DataFactory } from "n3";
import type { Quad, Term } from "n3";
import type { FetchFn, CatalogEntry } from "@/types";
import type { ProfileFacts } from "@/infrastructure/solid/profileFacts";
import { isInsideStorage } from "@/infrastructure/solid/storageScope";
import { isSharedCatalogFile } from "@/infrastructure/solid/sharedCatalog";
import { serializeTurtle } from "@/infrastructure/solid/rdfUtils";
import { appendTombstones, readTombstonedTags } from "@/infrastructure/solid/catalogTombstones";
import { RDF_DOCUMENT_ACCEPT, RdfDocumentReadError, updateRdfDocument } from "@/infrastructure/solid/rdfDocumentUpdate";
import type { ParsedRdfDocument } from "@/infrastructure/solid/rdfDocumentUpdate";
import { generateEntryTag, isValidEntryTag } from "@/infrastructure/solid/entryTag";
import {
  DEFAULT_CATALOG_FILENAME,
  RDF_NAMESPACES,
  RDF_TYPE_URI,
  CONTENT_TYPES,
  SOLID_DRIVE_SPECIFICATION_URI,
  SYSTEM_FILES,
} from "@/config";

const { namedNode, literal, quad } = DataFactory;

/**
 * Throws if `uri` contains `>` or whitespace, either of which could break
 * an angle-bracket IRI token in a SPARQL or Turtle string.
 *
 * @param uri - The URI to validate
 * @throws Error if the URI contains unsafe characters
 *
 * @internal
 */
function assertSafeUri(uri: string): void {
  if (/[>\s]/.test(uri)) throw new Error(`Unsafe URI rejected for SPARQL interpolation: "${uri}"`);
}

const DISTRIBUTION_FRAGMENT = "#dist";

/**
 * Why a catalog cannot be used as it is: the server did not answer with
 * it (`unreadable`), part of it is not valid RDF (`damaged`), or it holds
 * text but no RDF statement at all, such as plain text or only comments
 * (`not-a-catalog`).
 *
 * @public
 */
export type CatalogReadFailure = "unreadable" | "damaged" | "not-a-catalog";

/**
 * Thrown when a catalog cannot be read completely, by a write that
 * therefore did not happen and by {@link readCatalog}'s callers that need
 * every row.
 *
 * @public
 */
export class CatalogReadError extends Error {
  readonly failure: CatalogReadFailure;
  readonly documentUri: string;

  constructor(failure: CatalogReadFailure, documentUri: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "CatalogReadError";
    this.failure = failure;
    this.documentUri = documentUri;
  }
}

const CATALOG_PREFIXES = {
  dcat: RDF_NAMESPACES.DCAT,
  dcterms: RDF_NAMESPACES.DCTERMS,
  xsd: RDF_NAMESPACES.XSD,
};

const RDF_TYPE = namedNode(RDF_TYPE_URI);
const DCAT_CATALOG_CLASS = namedNode(`${RDF_NAMESPACES.DCAT}Catalog`);
const DCAT_DATASET = namedNode(`${RDF_NAMESPACES.DCAT}dataset`);
const DCAT_DATASET_CLASS = namedNode(`${RDF_NAMESPACES.DCAT}Dataset`);
const DCAT_DISTRIBUTION = namedNode(`${RDF_NAMESPACES.DCAT}distribution`);
const DCAT_DISTRIBUTION_CLASS = namedNode(`${RDF_NAMESPACES.DCAT}Distribution`);
const DCAT_ACCESS_URL = namedNode(`${RDF_NAMESPACES.DCAT}accessURL`);
const DCAT_MEDIA_TYPE = namedNode(`${RDF_NAMESPACES.DCAT}mediaType`);
const DCAT_BYTE_SIZE = namedNode(`${RDF_NAMESPACES.DCAT}byteSize`);
const DCTERMS_CONFORMS_TO = namedNode(`${RDF_NAMESPACES.DCTERMS}conformsTo`);
const DCTERMS_TITLE = namedNode(`${RDF_NAMESPACES.DCTERMS}title`);
const DCTERMS_DESCRIPTION = namedNode(`${RDF_NAMESPACES.DCTERMS}description`);
const DCTERMS_MODIFIED = namedNode(`${RDF_NAMESPACES.DCTERMS}modified`);
const DCTERMS_PUBLISHER = namedNode(`${RDF_NAMESPACES.DCTERMS}publisher`);
const XSD_DATE_TIME = namedNode(`${RDF_NAMESPACES.XSD}dateTime`);
const XSD_INTEGER = namedNode(`${RDF_NAMESPACES.XSD}integer`);
const SD_HAS_PARENT = namedNode(`${RDF_NAMESPACES.SOLID_DRIVE_CATALOG}hasParent`);
const SD_TAG = namedNode(`${RDF_NAMESPACES.SOLID_DRIVE_CATALOG}tag`);
const SOLID_DRIVE_SPECIFICATION = namedNode(SOLID_DRIVE_SPECIFICATION_URI);
const RDFS_LABEL = namedNode("http://www.w3.org/2000/01/rdf-schema#label");
const RDFS_COMMENT = namedNode("http://www.w3.org/2000/01/rdf-schema#comment");
const DCTERMS_CREATED = namedNode(`${RDF_NAMESPACES.DCTERMS}created`);
const DCTERMS_ISSUED = namedNode(`${RDF_NAMESPACES.DCTERMS}issued`);
const DCTERMS_CREATOR = namedNode(`${RDF_NAMESPACES.DCTERMS}creator`);

/**
 * What a catalog of an earlier version may state about itself besides its
 * type and its rows: a name, a description, a comment, a creation, issue,
 * or modification time, a creator, as SolidOS or a hand edit adds them.
 */
const DESCRIPTIVE_CATALOG_PREDICATES = [DCTERMS_TITLE, DCTERMS_DESCRIPTION, RDFS_LABEL, RDFS_COMMENT, DCTERMS_MODIFIED, DCTERMS_CREATED, DCTERMS_ISSUED, DCTERMS_CREATOR];

/**
 * What Solid.Drive (and Solid.Sync) state about a row, besides the link to
 * its distribution: the description predicates and the folder and file
 * classes.
 */
const ROW_PREDICATES = [DCTERMS_CONFORMS_TO, DCTERMS_TITLE, DCTERMS_DESCRIPTION, DCTERMS_MODIFIED, DCTERMS_PUBLISHER, SD_HAS_PARENT, SD_TAG];

/** What Solid.Drive states about a distribution, and the link to it. */
const DISTRIBUTION_PREDICATES = [DCAT_DISTRIBUTION, DCAT_ACCESS_URL, DCAT_MEDIA_TYPE, DCAT_BYTE_SIZE];

/**
 * An IRI with the case of its scheme and host and a default port
 * normalised, the way `URL` writes it; an IRI that is no URL as it is.
 * `http:` and `https:` stay apart.
 *
 * @internal
 */
function normalisedIri(iri: string): string {
  try {
    return new URL(iri).href;
  } catch {
    return iri;
  }
}

/**
 * The subjects in `store` that name the catalog: its address as the app
 * reads it, and the same address with another host case or an explicit
 * default port, as another writer may have spelled it.
 *
 * @internal
 */
function catalogSubjects(store: N3Store, catalogUri: string): Term[] {
  const normalised = normalisedIri(catalogUri);
  return store.getSubjects(null, null, null).filter((subject) => subject.termType === "NamedNode" && normalisedIri(subject.value) === normalised);
}

/**
 * Moves what `store` states about the catalog under another spelling of
 * its address (see {@link catalogSubjects}) to the address the app uses,
 * so that every row is found and changed under one subject. In a write,
 * the statements under the other spelling are deleted and written again
 * under this one.
 *
 * @internal
 */
function gatherCatalogStatements(store: N3Store, catalogUri: string): void {
  const catalog = namedNode(catalogUri);
  for (const subject of catalogSubjects(store, catalogUri)) {
    if (subject.equals(catalog)) continue;
    for (const statement of store.getQuads(subject, null, null, null)) {
      store.removeQuad(statement);
      store.addQuad(quad(catalog, statement.predicate, statement.object, statement.graph));
    }
  }
}

/**
 * Turtle for a new, empty catalog, typed `dcat:Catalog` and carrying the
 * Solid.Drive marker like every catalog this module writes. Declares an
 * explicit `@base` so the document identifies itself even when read
 * outside its own retrieval context (copied, cached, or parsed without a
 * baseUri).
 *
 * @param catalogUri - The catalog's own URI, used as its base address
 *
 * @public
 */
export function buildEmptyCatalogTurtle(catalogUri: string): string {
  return `@base <${catalogUri}> .
@prefix dcat: <${RDF_NAMESPACES.DCAT}> .
@prefix dcterms: <${RDF_NAMESPACES.DCTERMS}> .

<> a dcat:Catalog ;
  dcterms:conformsTo <${SOLID_DRIVE_SPECIFICATION_URI}> .
`;
}

/**
 * Marks a catalog entry as a folder, using this project's own vocabulary.
 *
 * @public
 */
export const FOLDER_CLASS_URI = `${RDF_NAMESPACES.SOLID_DRIVE_CATALOG}Folder`;

/**
 * Marks a catalog entry as a file, using this project's own vocabulary.
 * Nothing routes on it the way {@link FOLDER_CLASS_URI} does, since every
 * non-folder entry is already treated as a file.
 *
 * @public
 */
export const FILE_CLASS_URI = `${RDF_NAMESPACES.SOLID_DRIVE_CATALOG}File`;

/**
 * The `dcterms:conformsTo` value folders were marked with before this
 * project had its own vocabulary. Catalogs written by earlier versions of
 * this app still use it; {@link isFolderEntry} treats both as folders.
 *
 * @public
 */
export const LEGACY_FOLDER_CLASS_URI = `${RDF_NAMESPACES.LDP}Container`;

/**
 * True when a catalog entry represents a folder, whether it was written
 * with the current {@link FOLDER_CLASS_URI} or the
 * {@link LEGACY_FOLDER_CLASS_URI} marker used before this vocabulary
 * existed.
 *
 * @public
 */
export function isFolderEntry(entry: CatalogEntry): boolean {
  return entry.conformsTo === FOLDER_CLASS_URI || entry.conformsTo === LEGACY_FOLDER_CLASS_URI;
}

/**
 * Returns a user's catalog URI: the profile-linked catalog (`dcat:catalog`)
 * if there is one inside the storage root, otherwise the default location
 * under the storage root.
 *
 * @remarks
 * The catalog decides which files the app lists, where it records
 * uploads, and which containers a share or an approved request touches,
 * so its address is taken from two sources only: the user's own profile
 * document (`profile` comes from `readProfileFacts`, never from LDO's
 * merged view of every loaded document) and the storage root. A link
 * that points outside the storage root is ignored.
 *
 * The address comes back in normal form (scheme and host in lower case, no
 * default port, dot segments resolved, as `URL` writes it), whatever way
 * the profile spells it. Solid.Sync does the same: `resolveCatalogUrl` in
 * `lib/services/solid/solid_drive/solid_drive_catalog.dart` returns
 * `Uri.parse(profileDocUrl).resolve(linked).toString()`, and its row
 * removal (`removeFromCatalog`, same file) deletes with
 * `DELETE WHERE { <catalog> dcat:dataset <row> ... }` under that spelling.
 * Every write moves the catalog's statements to the address returned here
 * ({@link gatherCatalogStatements}), so a spelling that differed would put
 * the rows where Solid.Sync's removal finds nothing.
 *
 * @param profile - Facts from the user's own profile document
 * @param storageRoot - The user's pod storage root URI
 * @returns The resolved catalog URI in normal form, or undefined if no storage root
 *
 * @public
 */
export function resolveCatalogUri(
  profile: ProfileFacts | undefined | null,
  storageRoot: string | undefined
): string | undefined {
  if (!storageRoot) return undefined;
  const fromProfile = profile?.catalog;
  if (fromProfile && isInsideStorage(fromProfile, storageRoot)) return normalisedIri(fromProfile);
  return normalisedIri(`${storageRoot}${DEFAULT_CATALOG_FILENAME}`);
}

/**
 * Queues every {@link withCatalogStore} call by `catalogUri`, so writes to
 * the same document never overlap.
 *
 * @remarks
 * A GET/PUT round trip has no server-side precondition (no ETag or
 * If-Match). If two writes to the same document overlap, both read the
 * same starting state, and whichever PUT lands second silently wins,
 * discarding the first write, even though both report success. Queuing
 * per `catalogUri` closes that gap for every writer this client issues:
 * the next GET only starts once the previous PUT has landed.
 *
 * This only covers writers within this client. Writers elsewhere (another
 * tab, another device, another app such as Solid.Sync) are covered by
 * {@link performCatalogWrite}, which patches or writes conditionally.
 *
 * @internal
 */
const catalogWriteQueues = new Map<string, Promise<void>>();

/**
 * A queued mutation. Returning false cancels the write instead of doing
 * it, so a check made partway through the mutation still holds by the
 * time the write would happen.
 *
 * @internal
 */
type CatalogMutation = (store: N3Store) => void | false | Promise<void | false>;

/**
 * Runs `mutate` in the queue of `catalogUri`, and then `afterWrite`, if
 * given, once the write succeeded, still in the same place in the queue.
 *
 * @internal
 */
async function withCatalogStore(
  catalogUri: string,
  fetch: FetchFn,
  mutate: CatalogMutation,
  afterWrite?: () => Promise<void>,
): Promise<void> {
  const previous = catalogWriteQueues.get(catalogUri) ?? Promise.resolve();
  const queued = previous.catch(() => {}).then(async () => {
    await performCatalogWrite(catalogUri, fetch, mutate);
    if (afterWrite) await afterWrite();
  });
  const settled = queued.catch(() => {});
  catalogWriteQueues.set(catalogUri, settled);
  // Drop the entry once this write settles, unless a later write has
  // already replaced it in the map.
  void settled.then(() => {
    if (catalogWriteQueues.get(catalogUri) === settled) catalogWriteQueues.delete(catalogUri);
  });
  return queued;
}

/**
 * Parses a catalog for a write. Only a document read completely is
 * written to: a write built from the part before a damaged line would
 * drop every row after it, and a document with text but no statement
 * (plain text, only comments) would lose that text. A document that is
 * not a Solid.Drive catalog, such as another app's catalog or an address
 * book, is not written to either.
 *
 * @throws {@link CatalogReadError} for a damaged document or one that is
 * not a Solid.Drive catalog.
 *
 * @internal
 */
async function parseCatalogForWrite(text: string, catalogUri: string, contentType: string | null): Promise<ParsedRdfDocument> {
  const parsed = await parseCatalogDocument(text, contentType, catalogUri);
  if (parsed.error) throw parsed.error;
  return { quads: parsed.quads };
}

/**
 * Gives the catalog in `store` its type and the Solid.Drive marker where
 * either is missing: in a new catalog, and in one that an earlier version
 * wrote (see {@link parseCatalogDocument}). The store ignores a statement
 * it already holds.
 *
 * @internal
 */
function markCatalog(store: N3Store, catalogUri: string): void {
  const catalog = namedNode(catalogUri);
  store.addQuad(quad(catalog, RDF_TYPE, DCAT_CATALOG_CLASS));
  store.addQuad(quad(catalog, DCTERMS_CONFORMS_TO, SOLID_DRIVE_SPECIFICATION));
}

/**
 * Reads a catalog into an N3 store, mutates it, and writes the change back
 * through {@link updateRdfDocument}. A 404 GET starts from an empty store,
 * so this doubles as "create the catalog if it doesn't exist yet". Every
 * catalog it writes is typed `dcat:Catalog` and carries the Solid.Drive
 * marker; a catalog that an earlier version wrote gets both with its next
 * write. A mutation that cancels writes nothing, the marker included.
 * Only ever called through {@link withCatalogStore}'s queue, never
 * directly.
 *
 * @internal
 */
async function performCatalogWrite(
  catalogUri: string,
  fetch: FetchFn,
  mutate: CatalogMutation
): Promise<void> {
  try {
    await updateRdfDocument(
      catalogUri,
      fetch,
      async (store) => {
        gatherCatalogStatements(store, catalogUri);
        markCatalog(store, catalogUri);
        return mutate(store);
      },
      {
        parse: parseCatalogForWrite,
        serialize: (quads) => serializeTurtle(quads, CATALOG_PREFIXES),
      },
    );
  } catch (error) {
    if (error instanceof RdfDocumentReadError) {
      throw new CatalogReadError("unreadable", catalogUri, error.message, { cause: error });
    }
    throw error;
  }
}

/**
 * Changes the catalog's statements in place, through the same write as
 * every other change this module makes.
 *
 * @remarks
 * The change waits for earlier writes to the same catalog, starts from a
 * read that accepts Turtle and JSON-LD, is refused with
 * {@link CatalogReadError} for a catalog that could not be read
 * completely, and is written as an N3 Patch or a conditional `PUT` (see
 * `updateRdfDocument`). For a catalog that does not exist, `mutate` gets a
 * store that holds only the catalog's type. `mutate` returns false to write
 * nothing; it may run more than once, each time on a fresh read.
 *
 * @param catalogUri - URI of the catalog resource
 * @param fetch - Authenticated fetch function
 * @param mutate - Changes the store
 * @throws {@link CatalogReadError} when the catalog is unreadable, damaged, or not a catalog, and the errors of `updateRdfDocument` when the write is refused
 *
 * @public
 */
export async function changeCatalog(catalogUri: string, fetch: FetchFn, mutate: (store: N3Store) => void | false): Promise<void> {
  await withCatalogStore(catalogUri, fetch, mutate);
}

/**
 * Parameters for {@link appendToCatalog}.
 *
 * @public
 */
export interface AppendFileEntryParams {
  /** URI of the catalog resource */
  catalogUri: string;
  /** URI identifying this dataset instance */
  instanceUri: string;
  /** URI of the actual data file */
  binaryUri: string;
  /** URI of the class this dataset conforms to */
  classUri: string;
  /** URI of the folder this file lives in, empty to omit the link */
  parentUri: string;
  /** MIME type of the distribution */
  mediaType: string;
  /** Size of the distribution in bytes */
  byteSize: number;
  /** Human-readable title for the dataset */
  title: string;
  /** Description of the dataset, empty for none */
  description: string;
  /** ISO 8601 datetime of last modification */
  modified: string;
  /** WebID of the publisher */
  publisherWebId: string;
  /** Authenticated fetch function */
  fetch: FetchFn;
  /** Unique id for the entry; omit to mint a fresh one, or pass an existing one to check it against the tombstone log */
  tag?: string;
}

/**
 * Result of {@link appendToCatalog} and {@link appendFolderToCatalog}.
 *
 * @public
 */
export interface AppendEntryResult {
  /** True when the given tag was already tombstoned and nothing was written */
  suppressed: boolean;
}

/**
 * Picks the tag a new entry gets written with, or says it should be
 * suppressed instead. A fresh tag can't already be tombstoned, so only a
 * caller-supplied tag is checked against the log.
 *
 * @remarks
 * Called from inside a queued {@link withCatalogStore} mutation, so this
 * check and the eventual write serialize against every other queued
 * write to the same catalog, including whichever one tombstoned this
 * exact tag.
 *
 * @internal
 */
async function resolveEntryTag(
  catalogUri: string,
  givenTag: string | undefined,
  fetch: FetchFn,
): Promise<{ tag: string } | { suppressed: true }> {
  if (!givenTag) return { tag: generateEntryTag() };

  const tombstones = await readTombstonedTags(catalogUri, fetch);
  if (tombstones.has(givenTag)) return { suppressed: true };
  return { tag: givenTag };
}

/**
 * Adds a dataset entry to the catalog.
 *
 * @public
 */
export async function appendToCatalog(params: AppendFileEntryParams): Promise<AppendEntryResult> {
  const {
    catalogUri, instanceUri, binaryUri, classUri, parentUri,
    mediaType, byteSize, title, description, modified, publisherWebId, fetch, tag: givenTag,
  } = params;
  if (givenTag !== undefined && !isValidEntryTag(givenTag)) {
    throw new Error(`Invalid catalog entry tag: "${givenTag}"`);
  }

  let suppressed = false;
  await withCatalogStore(catalogUri, fetch, async (store) => {
    const resolved = await resolveEntryTag(catalogUri, givenTag, fetch);
    if ("suppressed" in resolved) {
      suppressed = true;
      return false;
    }

    const catalog = namedNode(catalogUri);
    const instance = namedNode(instanceUri);
    const distribution = namedNode(`${instanceUri}${DISTRIBUTION_FRAGMENT}`);
    const fileClass = namedNode(FILE_CLASS_URI);

    store.addQuad(quad(catalog, DCAT_DATASET, instance));
    store.addQuad(quad(instance, RDF_TYPE, DCAT_DATASET_CLASS));
    store.addQuad(quad(instance, RDF_TYPE, fileClass));
    store.addQuad(quad(instance, DCTERMS_CONFORMS_TO, namedNode(classUri)));
    store.addQuad(quad(instance, DCTERMS_TITLE, literal(title)));
    if (description.trim()) {
      store.addQuad(quad(instance, DCTERMS_DESCRIPTION, literal(description)));
    }
    store.addQuad(quad(instance, DCTERMS_MODIFIED, literal(modified, XSD_DATE_TIME)));
    store.addQuad(quad(instance, DCTERMS_PUBLISHER, namedNode(publisherWebId)));
    if (parentUri) {
      store.addQuad(quad(instance, SD_HAS_PARENT, namedNode(parentUri)));
    }
    store.addQuad(quad(instance, SD_TAG, literal(resolved.tag)));
    store.addQuad(quad(instance, DCAT_DISTRIBUTION, distribution));
    store.addQuad(quad(distribution, RDF_TYPE, DCAT_DISTRIBUTION_CLASS));
    store.addQuad(quad(distribution, DCAT_ACCESS_URL, namedNode(binaryUri)));
    store.addQuad(quad(distribution, DCAT_MEDIA_TYPE, literal(mediaType)));
    store.addQuad(quad(distribution, DCAT_BYTE_SIZE, literal(String(byteSize), XSD_INTEGER)));
  });
  return { suppressed };
}

/**
 * Parameters for {@link appendFolderToCatalog}.
 *
 * @public
 */
export interface AppendFolderEntryParams {
  /** URI of the catalog resource */
  catalogUri: string;
  /** URI of the folder container this dataset describes */
  folderUri: string;
  /** URI of the folder this folder lives in, empty to omit the link */
  parentUri: string;
  /** Human-readable title for the folder (the name the user typed) */
  title: string;
  /** ISO 8601 datetime the folder was created */
  modified: string;
  /** WebID of the folder's creator */
  publisherWebId: string;
  /** Authenticated fetch function */
  fetch: FetchFn;
  /** Unique id for the entry; omit to mint a fresh one, or pass an existing one to check it against the tombstone log */
  tag?: string;
}

/**
 * Adds a folder's dataset entry to the catalog.
 *
 * @remarks
 * Unlike {@link appendToCatalog}, a folder has no binary to point to, so
 * no `dcat:Distribution` is written. The folder's own URI is used as the
 * dataset URI. The entry carries both `dcterms:conformsTo` (matching how
 * file entries declare their type) and `rdf:type` (real class membership,
 * per the vocabulary's own class modelling). `sd:hasParent` is omitted
 * for an empty `parentUri`, a folder with nothing above it such as a
 * trash item, the same as {@link appendToCatalog} already does for files.
 *
 * @public
 */
export async function appendFolderToCatalog(params: AppendFolderEntryParams): Promise<AppendEntryResult> {
  const { catalogUri, folderUri, parentUri, title, modified, publisherWebId, fetch, tag: givenTag } = params;
  if (givenTag !== undefined && !isValidEntryTag(givenTag)) {
    throw new Error(`Invalid catalog entry tag: "${givenTag}"`);
  }

  let suppressed = false;
  await withCatalogStore(catalogUri, fetch, async (store) => {
    const resolved = await resolveEntryTag(catalogUri, givenTag, fetch);
    if ("suppressed" in resolved) {
      suppressed = true;
      return false;
    }

    const catalog = namedNode(catalogUri);
    const folder = namedNode(folderUri);
    const folderClass = namedNode(FOLDER_CLASS_URI);

    store.addQuad(quad(catalog, DCAT_DATASET, folder));
    store.addQuad(quad(folder, RDF_TYPE, DCAT_DATASET_CLASS));
    store.addQuad(quad(folder, RDF_TYPE, folderClass));
    store.addQuad(quad(folder, DCTERMS_CONFORMS_TO, folderClass));
    store.addQuad(quad(folder, DCTERMS_TITLE, literal(title)));
    store.addQuad(quad(folder, DCTERMS_MODIFIED, literal(modified, XSD_DATE_TIME)));
    store.addQuad(quad(folder, DCTERMS_PUBLISHER, namedNode(publisherWebId)));
    if (parentUri) {
      store.addQuad(quad(folder, SD_HAS_PARENT, namedNode(parentUri)));
    }
    store.addQuad(quad(folder, SD_TAG, literal(resolved.tag)));
  });
  return { suppressed };
}

/**
 * Parameters for {@link ensureCatalogRootEntry}.
 *
 * @public
 */
export interface EnsureCatalogRootEntryParams {
  /** URI of the catalog resource */
  catalogUri: string;
  /** URI of the pod's top storage container */
  storageRootUri: string;
  /** WebID of the pod owner */
  publisherWebId: string;
  /** Authenticated fetch function */
  fetch: FetchFn;
}

/**
 * Registers the pod's storage root as its own catalog entry, with no
 * `sd:hasParent` link. This is the terminator every folder path walk
 * reaches.
 *
 * @remarks
 * Safe to call on every app start: quads are deduplicated by the N3 store,
 * so re-adding the same triples on a repeat call is a true no-op.
 *
 * @public
 */
export async function ensureCatalogRootEntry(params: EnsureCatalogRootEntryParams): Promise<void> {
  const { catalogUri, storageRootUri, publisherWebId, fetch } = params;

  await withCatalogStore(catalogUri, fetch, (store) => {
    const catalog = namedNode(catalogUri);
    const root = namedNode(storageRootUri);
    const folderClass = namedNode(FOLDER_CLASS_URI);

    store.addQuad(quad(catalog, DCAT_DATASET, root));
    store.addQuad(quad(root, RDF_TYPE, DCAT_DATASET_CLASS));
    store.addQuad(quad(root, RDF_TYPE, folderClass));
    store.addQuad(quad(root, DCTERMS_CONFORMS_TO, folderClass));
    store.addQuad(quad(root, DCTERMS_PUBLISHER, namedNode(publisherWebId)));
  });
}

/**
 * Parameters for {@link setCatalogEntryDescription}.
 *
 * @public
 */
export interface SetCatalogEntryDescriptionParams {
  /** URI of the catalog resource */
  catalogUri: string;
  /** URI of the row (dataset) to describe; for a file, its `index.ttl` */
  instanceUri: string;
  /** The new description; blank removes it */
  description: string;
  /** Authenticated fetch function */
  fetch: FetchFn;
}

/**
 * Result of {@link setCatalogEntryDescription}.
 *
 * @public
 */
export interface SetCatalogEntryDescriptionResult {
  /** False when the catalog does not list the row, so nothing was written */
  updated: boolean;
}

/**
 * Sets the `dcterms:description` of an existing catalog row, replacing
 * every value it had, or removes it when the description is blank.
 *
 * @remarks
 * Only a row the catalog lists is changed. When the catalog or the row is
 * missing (never listed, or removed in the meantime by a delete in another
 * tab or app), nothing is written and `updated` is false, so a late save
 * never leaves a description behind for a row that is gone. The check and
 * the change run in one queued, conflict-safe write, like every other
 * mutation here.
 *
 * @public
 */
export async function setCatalogEntryDescription(
  params: SetCatalogEntryDescriptionParams,
): Promise<SetCatalogEntryDescriptionResult> {
  const { catalogUri, instanceUri, description, fetch } = params;
  const text = description.trim();

  let updated = false;
  await withCatalogStore(catalogUri, fetch, (store) => {
    // The mutation runs again on a retry, against the catalog read again.
    updated = false;
    const instance = namedNode(instanceUri);
    if (store.countQuads(namedNode(catalogUri), DCAT_DATASET, instance, null) === 0) return false;

    store.removeQuads(store.getQuads(instance, DCTERMS_DESCRIPTION, null, null));
    if (text) store.addQuad(quad(instance, DCTERMS_DESCRIPTION, literal(text)));
    updated = true;
  });
  return { updated };
}

/**
 *  Removes a dataset and its distribution metadata from a DCAT catalog.
 *
 * @remarks
 * Returns without modification when the catalog does not exist (`404` or
 * `410`): there is no row to remove. Any other failed check (`401`,
 * `403`, `5xx`) throws, like a failed read or write, so that a caller
 * never takes a row that is still listed for removed. The catalog
 * is updated through a single read and write, so all related triples are
 * removed together. If the entry carried an OR-set tag, that tag is
 * tombstoned once the catalog write succeeded, so a stale re-add of it
 * gets suppressed instead of resurrecting the entry. A write that is
 * refused or fails tombstones nothing, so the log never names a row the
 * catalog still lists. A row whose tag is not a UUID is removed like an
 * untagged row, since the log can only name UUIDs. If appending the tag
 * fails after the row was removed, the call throws although the row is
 * gone. Tombstoning happens in the same place in the
 * write queue as the removal, so a concurrent add from this client that
 * checks this exact tag runs entirely before or entirely after both.
 *
 * @param catalogUri - URI of the catalog resource.
 * @param instanceUri - URI of the dataset to remove.
 * @param fetch - Authenticated Solid fetch function.
 *
 * @public
 */
export async function removeFromCatalog(
  catalogUri: string,
  instanceUri: string,
  fetch: FetchFn
): Promise<void> {
  const headResponse = await fetch(catalogUri, { method: "HEAD" });
  if (headResponse.status === 404 || headResponse.status === 410) return;
  if (!headResponse.ok) {
    throw new Error(`Failed to read ${catalogUri}: ${headResponse.status} ${headResponse.statusText}`);
  }

  // The mutation runs again when a concurrent write forces a retry, so the
  // tag is the one the last attempt, the one that was written, removed.
  let removedTag = "";
  await withCatalogStore(
    catalogUri,
    fetch,
    (store) => {
      const catalog = namedNode(catalogUri);
      const instance = namedNode(instanceUri);
      const distribution = namedNode(`${instanceUri}${DISTRIBUTION_FRAGMENT}`);

      removedTag = store.getObjects(instance, SD_TAG, null)[0]?.value ?? "";
      store.removeQuads(store.getQuads(catalog, DCAT_DATASET, instance, null));
      store.removeQuads(store.getQuads(instance, null, null, null));
      store.removeQuads(store.getQuads(distribution, null, null, null));
    },
    async () => {
      // A tag that is not a UUID cannot be logged (`urn:uuid:<tag>`): the
      // row is treated like an untagged one, which the log cannot suppress.
      if (isValidEntryTag(removedTag)) await appendTombstones(catalogUri, [removedTag], fetch);
    },
  );
}

/**
 * Returns the filename at the end of a URI, decoded if it's valid,
 * otherwise as-is.
 *
 * @public
 */
export function resourceFileName(uri: string): string {
  const tail = uri.split("/").pop() ?? "";
  try {
    return decodeURIComponent(tail);
  } catch {
    return tail;
  }
}

/**
 * True when a dataset URI points at a user file, not an internal
 * bookkeeping resource like the catalog itself, an ACL/meta file, or a
 * per-contact shared catalog. Keeps those from ever showing up as
 * catalog entries.
 *
 * @internal
 */
function isUserVisibleDatasetUri(uri: string): boolean {
  const fileName = resourceFileName(uri);
  return !SYSTEM_FILES.has(fileName) && !isSharedCatalogFile(fileName);
}

/**
 * Normalizes a `dcterms:conformsTo` value to a usable class URI. A real
 * type is a vocabulary term, not a pod resource, so a `.ttl` file
 * reference (catalog, ACL, shared-catalog) gets dropped to an empty
 * string instead of becoming a junk filter chip.
 *
 * @internal
 */
function sanitizeClassUri(uri: string): string {
  if (!uri) return "";
  const fileName = resourceFileName(uri);
  if (fileName.endsWith(".ttl") || SYSTEM_FILES.has(fileName) || isSharedCatalogFile(fileName)) {
    return "";
  }
  return uri;
}

/**
 * Builds catalog entries from already-parsed quads: one per `dcat:dataset`
 * link of the catalog itself, `catalogUri`. A link of any other subject in
 * the same document is not a row of this catalog.
 *
 * @internal
 */
function entriesFromQuads(quads: Quad[], catalogUri: string): CatalogEntry[] {
  const store = new N3Store(quads);
  const DCAT = RDF_NAMESPACES.DCAT;
  const DCTERMS = RDF_NAMESPACES.DCTERMS;
  const HAS_PARENT = `${RDF_NAMESPACES.SOLID_DRIVE_CATALOG}hasParent`;
  const TAG = `${RDF_NAMESPACES.SOLID_DRIVE_CATALOG}tag`;

  const datasetUris = [...new Set(
    catalogSubjects(store, catalogUri)
      .flatMap((catalog) => store.getObjects(catalog, `${DCAT}dataset`, null))
      .filter((term) => term.termType === "NamedNode")
      .map((term) => term.value),
  )].filter(isUserVisibleDatasetUri);

  // An empty subject would match every subject in the store, so a value is
  // only looked up for a node that is really there.
  const queryFirstValue = (subject: string, predicate: string) =>
    subject ? store.getObjects(namedNode(subject), predicate, null)[0]?.value ?? "" : "";

  return datasetUris.map((datasetUri) => {
    // A distribution described with a blank node has no address to look
    // its data up by; a named one, if the row also has one, is used.
    const distUri = store
      .getObjects(namedNode(datasetUri), `${DCAT}distribution`, null)
      .find((term) => term.termType === "NamedNode")?.value ?? "";
    return {
      uri: datasetUri,
      tag: queryFirstValue(datasetUri, TAG) || undefined,
      conformsTo: sanitizeClassUri(queryFirstValue(datasetUri, `${DCTERMS}conformsTo`)),
      title: queryFirstValue(datasetUri, `${DCTERMS}title`),
      description: queryFirstValue(datasetUri, `${DCTERMS}description`),
      modified: queryFirstValue(datasetUri, `${DCTERMS}modified`),
      publisher: queryFirstValue(datasetUri, `${DCTERMS}publisher`),
      mediaType: queryFirstValue(distUri, `${DCAT}mediaType`),
      byteSize: parseInt(queryFirstValue(distUri, `${DCAT}byteSize`) || "0", 10),
      accessURL: queryFirstValue(distUri, `${DCAT}accessURL`),
      parentUri: queryFirstValue(datasetUri, HAS_PARENT),
    };
  });
}

/**
 * Wraps a Turtle parse failure in a message that names the offending
 * document and points at the fix, instead of surfacing N3's bare text on its own.
 *
 * @internal
 */
function catalogParseError(documentUri: string, cause: unknown): Error {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new Error(
    `${documentUri} contains invalid RDF and could not be read completely (${detail}). ` +
    `Open the document and fix or remove the offending line.`
  );
}

/** Pulls the 1-indexed line number out of an N3 parse error's own message.*/
function parseErrorLine(message: string): number | null {
  const match = /on line (\d+)/.exec(message);
  return match ? parseInt(match[1], 10) : null;
}

/**
 * Upper bound on truncate-and-retry passes in {@link parseQuadsRecovering},
 * so a document that fails at every single line still terminates quickly
 * instead of retrying once per line.
 */
const MAX_RECOVERY_ATTEMPTS = 20;

/**
 * Parses Turtle text, salvaging as much as it can when the document is
 * malformed.
 *
 * @remarks
 * N3 gives up on the whole document at its first syntax error, even
 * though only one line is actually bad. Its error names that line, so
 * this truncates the text just before it and retries, up to
 * {@link MAX_RECOVERY_ATTEMPTS} times, until something parses or
 * truncating stops helping. Everything it returns is a real, valid
 * prefix of the document; nothing is guessed at.
 *
 * @returns The parsed quads, plus the original parse error if truncation
 * was needed, so a caller can tell "nothing here" apart from "some of
 * this was unreadable."
 *
 * @internal
 */
function parseQuadsRecovering(turtleText: string, baseUri: string): { quads: Quad[]; error: Error | null } {
  let text = turtleText;
  let firstError: unknown = null;

  for (let attempt = 0; attempt < MAX_RECOVERY_ATTEMPTS; attempt++) {
    try {
      const quads = new N3Parser({ baseIRI: baseUri }).parse(text);
      return { quads, error: firstError ? catalogParseError(baseUri, firstError) : null };
    } catch (error) {
      firstError ??= error;
      const line = parseErrorLine(error instanceof Error ? error.message : String(error));
      if (line === null || line <= 1) break;

      const lines = text.split("\n");
      if (line - 1 >= lines.length) break;
      const truncated = lines.slice(0, line - 1).join("\n");
      if (truncated === text) break;
      text = truncated;
    }
  }

  return { quads: [], error: catalogParseError(baseUri, firstError) };
}

/**
 * Parses DCAT catalog entries out of Turtle text using the N3 parser.
 * Malformed Turtle comes back as an empty catalog instead of throwing,
 * matching every other read-only catalog consumer in the app. A caller
 * that wants to recover what it can from a malformed document, and know
 * about the parts it couldn't, should use {@link parseCatalogRecovering}
 * instead.
 *
 * @param turtleText - Raw Turtle content of the catalog
 * @param baseUri - The catalog's own URI: the base for relative IRIs, and the subject whose `dcat:dataset` links are its rows
 * @returns Array of parsed catalog entries
 *
 * @public
 */
export function parseCatalog(turtleText: string, baseUri: string): CatalogEntry[] {
  let quads;
  try {
    quads = new N3Parser({ baseIRI: baseUri }).parse(turtleText);
  } catch {
    return [];
  }
  return entriesFromQuads(quads, baseUri);
}

/**
 * Result of {@link parseCatalogRecovering}.
 *
 * @public
 */
export interface ParseCatalogRecoveringResult {
  /** Every entry recovered: the whole document when it parses cleanly, or its longest valid prefix otherwise. */
  entries: CatalogEntry[];
  /** Set when the document needed truncating to parse at all, or couldn't be read at all. Null on a clean parse. */
  error: Error | null;
}

/**
 * Same parse as {@link parseCatalog}, but recovers entries from a
 * malformed document instead of giving up on the whole thing.
 *
 * @remarks
 * `useCatalog` uses this so a document corrupted partway through still
 * shows every entry that came before the corruption, with `error` set
 * so the caller can still say something's wrong, instead of either
 * silently rendering nothing (indistinguishable from a pod that's
 * genuinely empty) or refusing to show anything at all.
 *
 * @param turtleText - Raw Turtle content of the catalog
 * @param baseUri - Base URI for resolving relative IRIs and naming the document in `error`
 *
 * @public
 */
export function parseCatalogRecovering(turtleText: string, baseUri: string): ParseCatalogRecoveringResult {
  const { quads, error } = parseQuadsRecovering(turtleText, baseUri);
  return { entries: entriesFromQuads(quads, baseUri), error };
}

/** The media type of a `Content-Type` value, without parameters, in lower case. */
function mediaTypeOf(contentType: string | null): string {
  return (contentType ?? "").split(";")[0].trim().toLowerCase();
}

/**
 * Parses JSON-LD, keeping every statement read before an error. The
 * parser is loaded only when a catalog actually comes as JSON-LD.
 *
 * @remarks
 * Two settings keep the read from changing what the owner stored. The
 * parser never loads a context from a URL: the catalog's content must not
 * make the app request an address it names, and a context that cannot be
 * loaded would leave the catalog read without the terms it defines. A
 * document that needs one is reported in `remoteContext`, with the
 * address, and nothing else of it is read. And values that are not valid
 * are errors (`strictValues`), not silently left out, so that a later
 * whole-document write cannot store the catalog without them.
 *
 * @internal
 */
async function parseJsonLdRecovering(text: string, baseUri: string): Promise<{ quads: Quad[]; error: Error | null; remoteContext: string | null }> {
  const { JsonLdParser } = await import("jsonld-streaming-parser");
  const quads: Quad[] = [];
  let remoteContext: string | null = null;
  const documentLoader = {
    load: async (url: string): Promise<never> => {
      remoteContext ??= url;
      throw new Error(`The JSON-LD context ${url} is not loaded.`);
    },
  };
  const error = await new Promise<Error | null>((resolve) => {
    const parser = new JsonLdParser({ baseIRI: baseUri, documentLoader, strictValues: true });
    parser.on("data", (parsed: Quad) => quads.push(DataFactory.fromQuad(parsed) as Quad));
    parser.on("error", (cause: unknown) => resolve(catalogParseError(baseUri, cause)));
    parser.on("end", () => resolve(null));
    parser.write(text);
    parser.end();
  });
  return { quads: remoteContext ? [] : quads, error, remoteContext };
}

/**
 * A catalog document as {@link parseCatalogDocument} read it.
 *
 * @public
 */
export interface ParsedCatalogDocument {
  /** Every statement that could be read: all of them, or those before the part that is not valid RDF. */
  quads: Quad[];
  /** Why the document cannot be used as it is, or null when it was read completely. */
  failure: CatalogReadFailure | null;
  /** A {@link CatalogReadError} with `failure`, or null. */
  error: CatalogReadError | null;
  /** Whether the catalog carries the Solid.Drive marker. */
  marked: boolean;
  /**
   * Whether a catalog that is not marked yet holds a comment in its Turtle,
   * which any write lets the server drop (it re-serializes the document).
   * Only checked for such a catalog: false for a marked one, for JSON-LD,
   * and for a document that cannot be used.
   */
  hasComments: boolean;
}

/**
 * True when Turtle holds a comment, or cannot be split into tokens, in
 * which case it may hold one.
 *
 * @internal
 */
function hasTurtleComment(text: string): boolean {
  try {
    return new N3Lexer({ comments: true }).tokenize(text).some((token) => token.type === "comment");
  } catch {
    return true;
  }
}

/**
 * True when JSON-LD holds no node: white space, an empty array, or objects
 * with nothing but a `@context` and perhaps an empty `@graph`.
 *
 * @internal
 */
function isEmptyJsonLd(text: string): boolean {
  if (!text.trim()) return true;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return false;
  }
  const isEmptyNode = (node: unknown): boolean =>
    typeof node === "object" && node !== null && !Array.isArray(node) &&
    Object.entries(node).every(([key, member]) => key === "@context" || (key === "@graph" && Array.isArray(member) && member.length === 0));
  return Array.isArray(value) ? value.every(isEmptyNode) : isEmptyNode(value);
}

/**
 * True when a document without statements has nothing a write would lose:
 * white space and, in Turtle, `@prefix` and `@base` declarations (what a
 * serializer writes for an empty graph); in JSON-LD, an empty array or an
 * object with only a `@context` ({@link isEmptyJsonLd}). A comment or
 * anything else is the owner's text.
 *
 * @internal
 */
function isEmptyDocument(text: string, isJsonLd: boolean, parseError: Error | null): boolean {
  if (parseError) return false;
  if (isJsonLd) return isEmptyJsonLd(text);
  return !hasTurtleComment(text);
}

/**
 * How a document read completely stands as a catalog: it carries the
 * Solid.Drive marker, it is one that an earlier version of Solid.Drive
 * (or Solid.Sync) wrote before there was a marker, or it is not a
 * Solid.Drive catalog.
 *
 * @remarks
 * The catalog's address counts in every spelling that differs only in
 * host case or an explicit default port ({@link catalogSubjects}); `http:`
 * and `https:` do not count as one. A document without the marker counts
 * as written by an earlier version when its own IRI is a catalog (typed
 * `dcat:Catalog`, or listing rows with `dcat:dataset`), the document
 * describes no other catalog, and it states nothing about the catalog but
 * that type, its rows, and a title, description, label, or modification
 * time ({@link DESCRIPTIVE_CATALOG_PREDICATES}). Every version wrote its
 * catalog that way; another app's DCAT catalog usually has a subject of
 * its own or a publisher, and an address book has neither. So does an
 * untyped document that holds nothing but what Solid.Drive states about
 * distributions: what an earlier version, which wrote no type, left after
 * the last row was removed. An empty document is a catalog that nothing
 * was written to yet.
 *
 * @internal
 */
function catalogStanding(quads: Quad[], catalogUri: string): "marked" | "earlier-version" | "foreign" {
  const store = new N3Store(quads);
  gatherCatalogStatements(store, catalogUri);
  const catalog = namedNode(catalogUri);
  if (store.has(quad(catalog, DCTERMS_CONFORMS_TO, SOLID_DRIVE_SPECIFICATION))) return "marked";
  if (quads.length === 0) return "earlier-version";
  const typed = store.has(quad(catalog, RDF_TYPE, DCAT_CATALOG_CLASS));
  const hasRows = store.countQuads(catalog, DCAT_DATASET, null, null) > 0;
  if (!typed && !hasRows) {
    // Only what Solid.Drive wrote, and something of the DCAT kind among it: descriptions alone are anyone's.
    const statements = store.getQuads(null, null, null, null);
    const isOwn = statements.every(isRowOrDistributionStatement) && statements.some((statement) => isDistributionStatement(statement) || statement.predicate.equals(RDF_TYPE));
    return isOwn ? "earlier-version" : "foreign";
  }
  const onlyOwnStatements = store.getQuads(catalog, null, null, null).every(
    (statement) =>
      statement.predicate.equals(DCAT_DATASET) ||
      (statement.predicate.equals(RDF_TYPE) && statement.object.equals(DCAT_CATALOG_CLASS)) ||
      DESCRIPTIVE_CATALOG_PREDICATES.some((predicate) => statement.predicate.equals(predicate)),
  );
  const otherCatalog = [...store.getSubjects(RDF_TYPE, DCAT_CATALOG_CLASS, null), ...store.getSubjects(DCAT_DATASET, null, null)]
    .some((subject) => !subject.equals(catalog));
  return onlyOwnStatements && !otherCatalog ? "earlier-version" : "foreign";
}

/**
 * True for a statement of the kind Solid.Drive makes about a distribution:
 * its type, address, media type, or size, or the link of a row to it.
 *
 * @internal
 */
function isDistributionStatement(statement: Quad): boolean {
  if (statement.predicate.equals(RDF_TYPE)) return statement.object.equals(DCAT_DISTRIBUTION_CLASS);
  return DISTRIBUTION_PREDICATES.some((predicate) => statement.predicate.equals(predicate));
}

/**
 * True for a statement of the kind Solid.Drive makes about a row that is
 * no longer linked from the catalog (its `dcat:dataset` link was removed,
 * its own statements were not): its class (`dcat:Dataset` and the folder
 * and file classes) and its description ({@link ROW_PREDICATES}), besides
 * what {@link isDistributionStatement} accepts.
 *
 * @internal
 */
function isRowOrDistributionStatement(statement: Quad): boolean {
  if (isDistributionStatement(statement)) return true;
  if (statement.predicate.equals(RDF_TYPE)) {
    return statement.object.equals(DCAT_DATASET_CLASS) || statement.object.value.startsWith(RDF_NAMESPACES.SOLID_DRIVE_CATALOG);
  }
  return ROW_PREDICATES.some((predicate) => statement.predicate.equals(predicate));
}

/**
 * The prefixes a catalog is written with. A rest of a document that lost
 * its own declaration of one (a broken `@prefix` line) is read with these
 * ({@link hasCatalogStatementsAfterDamage}).
 */
const RECOVERY_PREFIXES = `@prefix dcat: <${RDF_NAMESPACES.DCAT}> .
@prefix dcterms: <${RDF_NAMESPACES.DCTERMS}> .
@prefix xsd: <${RDF_NAMESPACES.XSD}> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix sd: <${RDF_NAMESPACES.SOLID_DRIVE_CATALOG}> .
`;

/**
 * True when Turtle of which nothing before the first error parses still
 * holds statements about the catalog after it, under any spelling of its
 * address that {@link catalogSubjects} accepts: the catalog is damaged at
 * its start (a broken first statement, a stray line before the rest, a
 * broken `@prefix` or `@base` line), not a document of another kind.
 * Skips one line after another from the line the error names, and again
 * from the line before it (an unfinished declaration is reported at the
 * next line), keeping the lines before for their prefixes and declaring
 * the usual prefixes in case the skipped line was a declaration, up to
 * {@link MAX_RECOVERY_ATTEMPTS} lines.
 *
 * @internal
 */
function hasCatalogStatementsAfterDamage(text: string, catalogUri: string): boolean {
  let errorLine: number | null = null;
  try {
    new N3Parser({ baseIRI: catalogUri }).parse(text);
  } catch (error) {
    errorLine = parseErrorLine(error instanceof Error ? error.message : String(error));
  }
  if (errorLine === null) return false;
  const lines = text.split("\n");
  const catalog = normalisedIri(catalogUri);
  const aboutCatalog = (q: Quad) =>
    q.subject.termType === "NamedNode" &&
    normalisedIri(q.subject.value) === catalog &&
    (q.predicate.equals(DCAT_DATASET) || (q.predicate.equals(RDF_TYPE) && q.object.equals(DCAT_CATALOG_CLASS)));
  // The first line to skip: the one the error names, or the one before it.
  for (const firstSkipped of [errorLine, errorLine - 1]) {
    if (firstSkipped < 1) continue;
    const lastSkipped = Math.min(lines.length, firstSkipped + MAX_RECOVERY_ATTEMPTS);
    for (let skippedUpTo = firstSkipped; skippedUpTo <= lastSkipped; skippedUpTo++) {
      const rest = `${RECOVERY_PREFIXES}${[...lines.slice(0, firstSkipped - 1), ...lines.slice(skippedUpTo)].join("\n")}`;
      const { quads } = parseQuadsRecovering(rest, catalogUri);
      if (quads.some(aboutCatalog)) return true;
    }
  }
  return false;
}

/**
 * True when JSON-LD that yields no statement at all still names a DCAT
 * catalog or its rows (`dcat:Catalog`, `dcat:dataset`, or their full
 * IRIs), so that it is a catalog cut short or broken, not a document of
 * another kind. The text is searched, not parsed: it cannot be read.
 *
 * @internal
 */
function mentionsCatalogTerms(text: string): boolean {
  return /(?:dcat:|www\.w3\.org\/ns\/dcat#)(?:Catalog|dataset)\b/.test(text);
}

/**
 * Parses a catalog document as the server sent it: JSON-LD when its
 * `Content-Type` says so, Turtle otherwise (also when there is none).
 *
 * @remarks
 * A document without statements is an empty catalog when nothing in it
 * would be lost by a write (white space, prefix declarations). One with
 * text but no statement, such as plain text or only comments, is
 * `not-a-catalog`. One of which only a leading part parses is `damaged`,
 * and `quads` holds that part. So is Turtle that is broken from its first
 * statement on but states rows or the type of the catalog further down
 * ({@link hasCatalogStatementsAfterDamage}); `quads` is then empty. A
 * document read completely is `not-a-catalog` too unless it carries the
 * Solid.Drive marker
 * (`<catalog> dcterms:conformsTo <https://purl.org/solid-drive/spec>`) or
 * an earlier version of Solid.Drive wrote it: another app's catalog or an
 * address book is not used as the catalog.
 *
 * @param text - The document's body
 * @param contentType - Its `Content-Type`, or null
 * @param catalogUri - The catalog's own URI, the base for relative IRIs
 *
 * @public
 */
export async function parseCatalogDocument(text: string, contentType: string | null, catalogUri: string): Promise<ParsedCatalogDocument> {
  const isJsonLd = mediaTypeOf(contentType) === CONTENT_TYPES.JSON_LD;
  const { quads, error: parseError, remoteContext } = isJsonLd
    ? await parseJsonLdRecovering(text, catalogUri)
    : { ...parseQuadsRecovering(text, catalogUri), remoteContext: null };
  if (remoteContext) {
    const detail = `${catalogUri} uses the JSON-LD context ${remoteContext}, which Solid.Drive does not load. Store the catalog as Turtle, or with the context inside the document.`;
    return { quads: [], failure: "unreadable", error: new CatalogReadError("unreadable", catalogUri, `Could not read ${catalogUri}: ${detail}`), marked: false, hasComments: false };
  }
  const damagedFromStart =
    quads.length === 0 && parseError !== null && (isJsonLd ? mentionsCatalogTerms(text) : hasCatalogStatementsAfterDamage(text, catalogUri));
  if (quads.length === 0 && !damagedFromStart && !isEmptyDocument(text, isJsonLd, parseError)) {
    const detail = parseError ? parseError.message : `${catalogUri} holds text but no RDF statement.`;
    return {
      quads,
      failure: "not-a-catalog",
      error: new CatalogReadError("not-a-catalog", catalogUri, `${catalogUri} is not a Solid.Drive catalog: ${detail}`),
      marked: false,
      hasComments: false,
    };
  }
  if (parseError) {
    return {
      quads,
      failure: "damaged",
      error: new CatalogReadError("damaged", catalogUri, parseError.message, { cause: parseError }),
      marked: false,
      hasComments: false,
    };
  }
  const standing = catalogStanding(quads, catalogUri);
  if (standing === "foreign") {
    const detail = `${catalogUri} is not a Solid.Drive catalog: it does not state dcterms:conformsTo <${SOLID_DRIVE_SPECIFICATION_URI}>, and no earlier version of Solid.Drive wrote it.`;
    return { quads, failure: "not-a-catalog", error: new CatalogReadError("not-a-catalog", catalogUri, detail), marked: false, hasComments: false };
  }
  const marked = standing === "marked";
  return { quads, failure: null, error: null, marked, hasComments: !marked && !isJsonLd && hasTurtleComment(text) };
}

/**
 * A catalog as {@link readCatalog} read it.
 *
 * @public
 */
export interface CatalogRead {
  /** False when there is no document at the catalog's address (404 or 410). */
  exists: boolean;
  /** The rows that could be read: all of them, or those before the part that is not valid RDF. */
  entries: CatalogEntry[];
  /** Why the catalog cannot be used as it is, or null when it was read completely or does not exist. */
  failure: CatalogReadFailure | null;
  /** A {@link CatalogReadError} with `failure`, or null. */
  error: CatalogReadError | null;
  /** Whether the catalog carries the Solid.Drive marker; false when it does not exist or could not be read. */
  marked: boolean;
  /** Whether a catalog without the marker holds a comment (see {@link ParsedCatalogDocument}). */
  hasComments: boolean;
  /**
   * True when the catalog is `unreadable` because its Pod could not be
   * reached: the request failed, or the server answered with a server error
   * (5xx). Absent otherwise, also when the server refused the request.
   */
  unreachable?: boolean;
}

/**
 * Fetches a catalog past the HTTP cache, asking for Turtle and accepting
 * JSON-LD, and reads its rows. Never throws.
 *
 * @remarks
 * A document that is not there (404 or 410) is a catalog without rows.
 * When the request fails or the server answers with another error, the
 * catalog is `unreadable` and has no rows; `unreachable` says when that is
 * because the Pod could not be reached (the request failed, or a 5xx).
 * Otherwise the rows are those {@link parseCatalogDocument} could read,
 * with its `failure`; a document that is not a Solid.Drive catalog has none.
 *
 * @public
 */
export async function readCatalog(catalogUri: string, fetch: FetchFn): Promise<CatalogRead> {
  const unreadable = (detail: string, unreachable: boolean, cause?: unknown): CatalogRead => ({
    exists: true,
    entries: [],
    failure: "unreadable",
    error: new CatalogReadError("unreadable", catalogUri, `Could not read ${catalogUri}: ${detail}`, { cause }),
    marked: false,
    hasComments: false,
    ...(unreachable ? { unreachable: true } : {}),
  });
  let response: Response;
  let text: string;
  try {
    response = await fetch(catalogUri, { cache: "no-store", headers: { Accept: RDF_DOCUMENT_ACCEPT } });
    if (response.status === 404 || response.status === 410) return { exists: false, entries: [], failure: null, error: null, marked: false, hasComments: false };
    if (!response.ok) return unreadable(`${response.status} ${response.statusText}`, response.status >= 500);
    text = await response.text();
  } catch (cause) {
    return unreadable(cause instanceof Error ? cause.message : String(cause), true, cause);
  }
  const parsed = await parseCatalogDocument(text, response.headers?.get?.("Content-Type") ?? null, catalogUri);
  const entries = parsed.failure === "not-a-catalog" ? [] : entriesFromQuads(parsed.quads, catalogUri);
  return { exists: true, entries, failure: parsed.failure, error: parsed.error, marked: parsed.marked, hasComments: parsed.hasComments };
}

/**
 * Links a catalog to the user's profile via `dcat:catalog`.
 *
 * @remarks
 * A single-triple SPARQL PATCH rather than the GET/PUT round-trip used
 * elsewhere in this module: the WebID profile document is a shared,
 * ecosystem-wide resource that other apps also write to, so a surgical
 * one-triple insert is safer than reading, rewriting, and putting back
 * the whole document.
 *
 * The statement is made about the WebID, in the WebID's own document,
 * which is where {@link resolveCatalogUri} reads it back. Earlier versions
 * wrote it about the profile document instead (`<card> dcat:catalog`);
 * `readProfileFacts` reads that statement when the WebID has none, so a
 * profile that holds only that one is not linked a second time. It is
 * left alone.
 *
 * @param catalogUri - URI of the catalog to link
 * @param webId - User's WebID
 * @param fetch - Authenticated fetch function
 *
 * @public
 */
export async function linkCatalogToProfile(
  catalogUri: string,
  webId: string,
  fetch: FetchFn
): Promise<void> {
  const profileDocUri = webId.split("#")[0];
  assertSafeUri(catalogUri);
  assertSafeUri(webId);

  const sparqlUpdate = `PREFIX dcat: <${RDF_NAMESPACES.DCAT}>

INSERT DATA {
  <${webId}> dcat:catalog <${catalogUri}> .
}`.trim();

  const response = await fetch(profileDocUri, {
    method: "PATCH",
    headers: { "Content-Type": CONTENT_TYPES.SPARQL_UPDATE },
    body: sparqlUpdate,
  });
  if (!response.ok) {
    throw new Error(`Failed to link catalog to profile: ${response.status} ${response.statusText}`);
  }
}
