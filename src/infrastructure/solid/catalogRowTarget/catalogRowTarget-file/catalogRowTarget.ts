/**
 * @packageDocumentation
 * Decides what a row of the owner's catalog stands for, and whether
 * Solid.Drive may act on it: move it to the Recycle Bin, delete it, share
 * it, open it to an access request, download it, or write its
 * description.
 *
 * A row is data in a document that other apps can write too, so its URI
 * can name anything: a file in another app's folder, the profile, the
 * catalog itself. Every action on a row resolves it here first and acts
 * only on the target this module returns; a row it refuses is not acted
 * on at all.
 *
 * The rule follows the layout Solid.Drive writes. An upload stores a file
 * in a container of its own, `<folder>/<name>/`, with the binary and an
 * `index.ttl`, and lists it with the row `<folder>/<name>/index.ttl`. A
 * new folder is a container `<folder>/<name>/` listed with a row of the
 * same URI. Both lie below the storage root. Nothing else is a file or
 * folder of the owner, and of those, nothing that is or holds what the
 * Pod or the app needs.
 */

import { APP_CONTAINER_PATH, DEFAULT_CATALOG_FILENAME, INDEX_FILE, TRASH_CONTAINER_NAME } from "@/config";
import { isSafeIri } from "@/infrastructure/solid/rdfUtils";

/**
 * What the rule has to know about the owner. Every field may be missing
 * while it is being loaded; without a storage root no row is accepted.
 *
 * @public
 */
export interface RowTargetContext {
  /** The owner's storage root. */
  storageRootUri?: string | null;
  /** The owner's WebID; its document is the profile. */
  webId?: string | null;
  /** The owner's catalog. The default location below the storage root is protected even without it. */
  catalogUri?: string | null;
}

/**
 * Why a row is not acted on.
 *
 * @public
 */
export type RowTargetProblem =
  /** The storage root is not known yet, so nothing can be checked. */
  | "storageUnknown"
  /** The row points outside the storage root, or is not an `http(s)` URL. */
  | "outsideStorage"
  /** The row points at the storage root itself. */
  | "storageRoot"
  /** The row is not `<folder>/<name>/index.ttl` or `<folder>/<name>/` (another app wrote it, or it carries a query, a fragment, or a `.`, `..`, or empty path segment). */
  | "notInLayout"
  /** The row names a resource whose own name ends in `.acl` or `.meta`. */
  | "accessRule"
  /** Its target is or holds the profile document. */
  | "profile"
  /** Its target is or holds the catalog. */
  | "catalog"
  /** Its target is, holds, or lies in the Recycle Bin. */
  | "trash"
  /** Its target is, holds, or lies in the inbox. */
  | "inbox"
  /** Its target is, holds, or lies in the settings. */
  | "settings"
  /** Its target is or holds the app's own container. */
  | "appData"
  /**
   * A file row whose container holds more than the file: something besides
   * `index.ttl` and the row's own binary, or a container. Found by listing
   * the container (see {@link holdsOnlyTheFile}), not from the row alone.
   */
  | "notOneFile";

/**
 * What a row stands for.
 *
 * @public
 */
export type RowTarget =
  /** A file: the container of its own, which holds the binary and `metadataUri`. */
  | { kind: "file"; rowUri: string; containerUri: string; metadataUri: string }
  /** A folder: the container the row names. */
  | { kind: "folder"; rowUri: string; containerUri: string };

/**
 * Result of {@link resolveCatalogRowTarget}.
 *
 * @public
 */
export type RowTargetResult = { ok: true; target: RowTarget } | { ok: false; problem: RowTargetProblem };

/**
 * The failure reason a service returns when it refuses a row, by
 * problem. English, like every other service reason; the UI shows the
 * translated text `catalogRowTarget.<problem>` instead, which it finds
 * through {@link rowTargetProblemOfReason}.
 *
 * @public
 */
export const ROW_TARGET_REASONS: Readonly<Record<RowTargetProblem, string>> = {
  storageUnknown: "The Pod storage is not known yet, so nothing was changed.",
  outsideStorage: "This entry points outside your Pod storage, so nothing was changed.",
  storageRoot: "This entry points at the root of your Pod storage, so nothing was changed.",
  notInLayout: "This entry does not stand for a file or folder that Solid.drive stores, so nothing was changed.",
  accessRule: "This entry points at an access rule or a description document, so nothing was changed.",
  profile: "This entry points at your profile, so nothing was changed.",
  catalog: "This entry points at the catalog of your files, so nothing was changed.",
  trash: "This entry points at the Recycle bin, so nothing was changed.",
  inbox: "This entry points at your inbox, so nothing was changed.",
  settings: "This entry points at your settings, so nothing was changed.",
  appData: "This entry points at the folder where Solid.drive keeps its own data, so nothing was changed.",
  notOneFile: "This entry stands for a folder that holds more than one file, so nothing was changed.",
};

/**
 * Maps a service's failure reason back to the problem that caused it.
 *
 * @returns The problem, or null when the reason is not a refusal of a row.
 *
 * @public
 */
export function rowTargetProblemOfReason(reason: string): RowTargetProblem | null {
  const problems = Object.keys(ROW_TARGET_REASONS) as RowTargetProblem[];
  return problems.find((problem) => ROW_TARGET_REASONS[problem] === reason) ?? null;
}

/** Where Solid servers keep the inbox and the preferences, below the storage root. */
const INBOX_CONTAINER_NAME = "inbox/";
const SETTINGS_CONTAINER_NAME = "settings/";
/** Names of the auxiliary resources a server keeps next to a resource. */
const AUXILIARY_SUFFIXES = [".acl", ".meta"];
/** A path segment that a URL parser reads as `.` or `..`, also percent-encoded. */
const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i;

/** @internal */
function asContainer(uri: string): string {
  return uri.endsWith("/") ? uri : `${uri}/`;
}

/** @internal */
function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Brings a URI into one form for comparison: no fragment and no query,
 * scheme and host in lower case, a default port dropped, dot segments
 * resolved, and every path segment percent-encoded the same way. Null for
 * anything that is not an `http(s)` URL without user name or password.
 *
 * @internal
 */
function toComparable(uri: string): string | null {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  const path = url.pathname
    .split("/")
    .map((segment) => encodeURIComponent(decodeSegment(segment)))
    .join("/");
  return `${url.protocol}//${url.host}${path}`;
}

/**
 * True when a URI is written the way the app writes one: a safe `http(s)`
 * IRI without a query, a fragment, a `.` or `..` segment, or an empty
 * segment anywhere but at the end of a container.
 *
 * @internal
 */
function isPlainlyWritten(uri: string): boolean {
  if (!isSafeIri(uri) || /[?#]/.test(uri)) return false;
  const path = /^https?:\/\/[^/]*(\/.*)?$/i.exec(uri)?.[1] ?? "/";
  const segments = path.slice(1).split("/");
  const lastIndex = segments.length - 1;
  return segments.every((segment, index) => !DOT_SEGMENT.test(segment) && (segment !== "" || index === lastIndex));
}

/** True when the container `container` is `resource` or holds it. Both comparable. @internal */
function isOrHolds(container: string, resource: string): boolean {
  return resource === container || resource.startsWith(asContainer(container));
}

/**
 * A place a row's target must stay clear of. `inside` marks those whose
 * content is not the owner's files either; `foldCase` marks the containers
 * the app finds by name, which a server on a case-insensitive file system
 * also serves under another case (`Trash/` is `trash/` there).
 *
 * @internal
 */
interface ReservedPlace {
  problem: RowTargetProblem;
  uri: string;
  inside: boolean;
  foldCase: boolean;
}

/**
 * The places a row's target must stay clear of, most specific first.
 *
 * @internal
 */
function reservedPlaces(root: string, context: RowTargetContext): ReservedPlace[] {
  const places: Array<Omit<ReservedPlace, "uri"> & { uri: string | null }> = [
    { problem: "profile", uri: context.webId ? toComparable(context.webId) : null, inside: false, foldCase: false },
    { problem: "catalog", uri: context.catalogUri ? toComparable(context.catalogUri) : null, inside: false, foldCase: false },
    { problem: "catalog", uri: `${root}${DEFAULT_CATALOG_FILENAME}`, inside: false, foldCase: false },
    { problem: "trash", uri: `${root}${TRASH_CONTAINER_NAME}`, inside: true, foldCase: true },
    { problem: "inbox", uri: `${root}${INBOX_CONTAINER_NAME}`, inside: true, foldCase: true },
    { problem: "settings", uri: `${root}${SETTINGS_CONTAINER_NAME}`, inside: true, foldCase: true },
    { problem: "appData", uri: `${root}${APP_CONTAINER_PATH}`, inside: false, foldCase: true },
  ];
  return places.filter((place): place is ReservedPlace => place.uri !== null);
}

/**
 * The reserved place that `target` (comparable) is, holds, or, where that
 * counts, lies in, and whether it only lies in it; null when it is clear
 * of all of them.
 *
 * @internal
 */
function reservedMatchOf(target: string, root: string, context: RowTargetContext): { problem: RowTargetProblem; onlyLiesIn: boolean } | null {
  for (const place of reservedPlaces(root, context)) {
    const [candidate, placeUri] = place.foldCase ? [target.toLowerCase(), place.uri.toLowerCase()] : [target, place.uri];
    const holds = candidate.endsWith("/") ? isOrHolds(candidate, placeUri) : candidate === placeUri;
    const liesIn = place.inside && candidate.startsWith(asContainer(placeUri));
    if (holds || liesIn) return { problem: place.problem, onlyLiesIn: !holds };
  }
  return null;
}

/**
 * Resolves a catalog row to the owner's file or folder it stands for.
 *
 * @remarks
 * A row is accepted only when all of these hold:
 *
 * 1. Its URI is written the way the app writes one: an `http(s)` IRI
 *    without query, fragment, `.`/`..` segment, or empty segment.
 * 2. It lies strictly below the storage root (same origin, normalised
 *    path).
 * 3. It is `<folder>/<name>/index.ttl` (a file, whose own container is
 *    `<folder>/<name>/`) or `<folder>/<name>/` (a folder), with at least
 *    one segment below the root.
 * 4. The resource it names is no auxiliary resource: its own name does
 *    not end in `.acl` or `.meta` (a container of such a name is an
 *    ordinary container).
 * 5. Its target container is not and does not hold the profile document
 *    (so neither the profile's container), the catalog, or the app's own
 *    container `my-solid-app/`, and is not, does not hold, and does not
 *    lie in `trash/`, `inbox/`, or `settings/` at the storage root.
 *
 * URIs are compared in one normalised form, so another spelling of a
 * reserved place is still recognised. The names of `trash/`, `inbox/`,
 * `settings/`, and `my-solid-app/` are compared without regard to case,
 * as a server on a case-insensitive file system serves them.
 *
 * A file row is accepted from its URI alone. Whether its container really
 * holds one file is told by listing it ({@link holdsOnlyTheFile}), which
 * every action that grants access to the container or moves it does
 * first.
 *
 * @param rowUri - The row's URI, the object of `dcat:dataset`
 * @param context - What is known about the owner
 *
 * @public
 */
export function resolveCatalogRowTarget(rowUri: string, context: RowTargetContext): RowTargetResult {
  return resolveRow(rowUri, context, false);
}

/**
 * {@link resolveCatalogRowTarget}, optionally without refusing a target
 * for only lying in the inbox or the settings.
 *
 * @internal
 */
function resolveRow(rowUri: string, context: RowTargetContext, allowInsideInboxAndSettings: boolean): RowTargetResult {
  if (!context.storageRootUri) return { ok: false, problem: "storageUnknown" };
  const root = toComparable(asContainer(context.storageRootUri));
  const row = toComparable(rowUri);
  if (root === null || row === null || !row.startsWith(root)) return { ok: false, problem: "outsideStorage" };
  if (row === root) return { ok: false, problem: "storageRoot" };

  // A row named for a file's `index.ttl` is checked as the container it
  // stands for; any other row as the resource it names.
  const isFileRow = row.endsWith(`/${INDEX_FILE}`);
  const targetContainer = isFileRow ? row.slice(0, -INDEX_FILE.length) : row;
  if (targetContainer === root) return { ok: false, problem: "storageRoot" };
  const reserved = reservedMatchOf(targetContainer, root, context);
  const allowed = allowInsideInboxAndSettings && reserved?.onlyLiesIn && (reserved.problem === "inbox" || reserved.problem === "settings");
  if (reserved && !allowed) return { ok: false, problem: reserved.problem };

  // Only the resource the row names can be an auxiliary resource: a
  // container whose name ends in `.acl` or `.meta` is an ordinary
  // container (Community Solid Server serves `x.acl/` with an access rule
  // of its own, and refuses only a document of that name).
  const lastSegment = decodeSegment(row.slice(row.lastIndexOf("/") + 1));
  if (AUXILIARY_SUFFIXES.some((suffix) => lastSegment.endsWith(suffix))) {
    return { ok: false, problem: "accessRule" };
  }

  // The checks above ran on the normalised form; the target is named in
  // the row's own spelling, so that spelling has to be a plain one too.
  const isWrittenPlainly = isPlainlyWritten(rowUri);
  const isFolderRow = row.endsWith("/");
  const namesIndexAsWritten = rowUri.endsWith(`/${INDEX_FILE}`);
  if (!isWrittenPlainly || (isFileRow ? !namesIndexAsWritten : !isFolderRow)) {
    return { ok: false, problem: "notInLayout" };
  }

  if (isFileRow) {
    const containerUri = rowUri.slice(0, -INDEX_FILE.length);
    return { ok: true, target: { kind: "file", rowUri, containerUri, metadataUri: rowUri } };
  }
  return { ok: true, target: { kind: "folder", rowUri, containerUri: rowUri } };
}

/**
 * True when `result` accepted the row and its target is the container
 * `containerUri`, whatever the spelling. An action that starts from a
 * container (a selection, a share dialog) checks with this that the row
 * it holds stands for exactly that container.
 *
 * @public
 */
export function isTargetContainer(result: RowTargetResult, containerUri: string): boolean {
  if (!result.ok) return false;
  const target = toComparable(result.target.containerUri);
  return target !== null && target === toComparable(containerUri);
}

/**
 * The binary of a file row: the row's `accessURL` when it lies directly
 * in the file's own container and is not its `index.ttl`, a container, or
 * an auxiliary resource; undefined otherwise.
 *
 * @remarks
 * The distribution is part of the row and can name any URL. Download,
 * preview, and sharing use the binary only when it is the file's own.
 *
 * @param target - A file target from {@link resolveCatalogRowTarget}
 * @param accessUrl - The row's `dcat:accessURL`
 *
 * @public
 */
export function rowBinaryUri(target: RowTarget, accessUrl: string | null | undefined): string | undefined {
  if (target.kind !== "file" || !accessUrl || !isPlainlyWritten(accessUrl)) return undefined;
  const container = toComparable(target.containerUri);
  const binary = toComparable(accessUrl);
  if (container === null || binary === null || !binary.startsWith(container)) return undefined;
  const name = decodeSegment(binary.slice(container.length));
  const isDirectChild = name !== "" && !name.includes("/");
  const isReserved = name === INDEX_FILE || AUXILIARY_SUFFIXES.some((suffix) => name.endsWith(suffix));
  return isDirectChild && !isReserved ? accessUrl : undefined;
}

/**
 * True when what a file row's container lists is that one file: its
 * `index.ttl` and at most one other resource, which is the row's own
 * binary when the row names one, and no container.
 *
 * @remarks
 * A row is data, and its URI alone cannot tell a file's container from a
 * folder that another app gave an `index.ttl`: a row
 * `private/index.ttl` names `private/`, whatever it holds. Every action
 * that grants access to a file's container or moves it lists the
 * container first and goes on only when this holds. Every file that
 * Solid.drive or Solid.Sync stores passes: its container holds exactly
 * the binary and `index.ttl`. An access rule or description document
 * (`.acl`, `.meta`) that a server lists is not counted: it is no content,
 * and a shared file has one.
 *
 * @param target - A file target from {@link resolveCatalogRowTarget}
 * @param binaryUri - The row's own binary ({@link rowBinaryUri}), if it names one
 * @param children - What the container lists
 *
 * @public
 */
export function holdsOnlyTheFile(target: RowTarget, binaryUri: string | undefined, children: readonly string[]): boolean {
  if (target.kind !== "file") return false;
  const container = toComparable(target.containerUri);
  if (container === null) return false;
  const index = `${container}${INDEX_FILE}`;
  const binary = binaryUri ? toComparable(binaryUri) : null;
  const isAuxiliary = (child: string) =>
    AUXILIARY_SUFFIXES.some((suffix) => decodeSegment(child.slice(child.lastIndexOf("/") + 1)).endsWith(suffix));
  const listed = children.map(toComparable).filter((child) => child === null || !isAuxiliary(child));
  if (listed.some((child) => child === null || child.endsWith("/") || !child.startsWith(container))) return false;
  if (!listed.includes(index)) return false;
  const others = listed.filter((child) => child !== index);
  if (others.length > 1) return false;
  return others.length === 0 || binary === null || others[0] === binary;
}

/**
 * What an action on an item that a user picked may do, given the catalog
 * row found for the item.
 *
 * @public
 */
export type ItemRowCheck =
  | { refusal: null; target: RowTarget | null; binaryUri: string | undefined }
  | { refusal: RowTargetProblem; target: null; binaryUri: undefined };

/**
 * Checks the catalog row found for a picked item (a selection, a search
 * hit) before an action touches the item.
 *
 * @remarks
 * Without a row, there is nothing to check: the action is no row's
 * action, and `refusal` is null with no target. With a row, the row has
 * to stand for exactly `itemUri` under the rule; otherwise `refusal`
 * says why. For an accepted file row, `binaryUri` is the row's binary
 * when it is the file's own (see {@link rowBinaryUri}).
 *
 * @param itemUri - The picked item: a file's or a folder's container, or a plain resource
 * @param row - The catalog row found for the item, if any
 * @param context - What is known about the owner
 *
 * @public
 */
export function checkItemRow(
  itemUri: string,
  row: { uri: string; accessURL?: string } | undefined,
  context: RowTargetContext,
): ItemRowCheck {
  if (!row) return { refusal: null, target: null, binaryUri: undefined };
  const result = resolveCatalogRowTarget(row.uri, context);
  if (!result.ok) return { refusal: result.problem, target: null, binaryUri: undefined };
  if (!isTargetContainer(result, itemUri)) return { refusal: "notInLayout", target: null, binaryUri: undefined };
  return { refusal: null, target: result.target, binaryUri: rowBinaryUri(result.target, row.accessURL) };
}

/**
 * True when a row that the rule refuses may still be removed from the
 * catalog on its own, leaving what it points to as it is.
 *
 * @remarks
 * Removing a row removes the catalog's statements about the row's URI and
 * about its own distribution (see `removeCatalogRow`). A row with a
 * fragment or a query can share its URI with something else the catalog
 * describes (the distribution of another row, the catalog itself), and
 * the storage root's row is the one every folder path ends at; those are
 * never removed on their own.
 *
 * Nor is a row removed that has the app's layout and is refused only for
 * where it lies: in the inbox or the settings, or under the storage root
 * reached with the other scheme (`http` for `https`). Such a row stands
 * for a real file of the owner (one uploaded there, or listed while the
 * Pod was reached over the other scheme), and removing it would hide the
 * file from Solid.drive and from Solid.Sync.
 *
 * @public
 */
export function isRemovableRow(rowUri: string, context: RowTargetContext): boolean {
  const row = toComparable(rowUri);
  if (row === null || /[?#]/.test(rowUri)) return false;
  const root = context.storageRootUri ? toComparable(asContainer(context.storageRootUri)) : null;
  const catalog = context.catalogUri ? toComparable(context.catalogUri) : null;
  if (row === root || row === catalog) return false;
  if (resolveRow(rowUri, context, true).ok) return false;
  const otherScheme = withOtherScheme(rowUri);
  return otherScheme === null || !resolveRow(otherScheme, context, false).ok;
}

/**
 * `uri` with `http` swapped for `https` or the other way round; null for
 * any other scheme.
 *
 * @internal
 */
function withOtherScheme(uri: string): string | null {
  const match = /^(https?):/i.exec(uri);
  if (!match) return null;
  return `${match[1].toLowerCase() === "https" ? "http" : "https"}${uri.slice(match[1].length)}`;
}
