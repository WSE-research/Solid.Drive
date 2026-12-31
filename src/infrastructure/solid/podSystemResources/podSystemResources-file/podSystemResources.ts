/**
 * @packageDocumentation
 * Knows which names directly in the storage root belong to the Pod itself:
 * to the Solid server, to Solid.Drive and Solid.Sync, and by convention to
 * other apps. A user's own file or folder must never take one of their
 * places.
 */

import {
  APP_CONTAINER_PATH,
  CATALOG_TOMBSTONE_LOG_FILENAME,
  DEFAULT_CATALOG_FILENAME,
  INBOX_CONTAINER_NAME,
  PROFILE_CONTAINER_NAME,
  PUBLIC_CONTAINER_NAME,
  SETTINGS_CONTAINER_NAME,
  SYSTEM_FILES,
  TRASH_CONTAINER_NAME,
} from "@/config";
import { segmentsBelowStorage } from "@/infrastructure/solid/storageScope";

/**
 * What a resource in the storage root is for. `windowsShortName` stands for
 * a name like `MY-SOL~1`, which reaches some other folder on a Windows disk.
 *
 * @public
 */
export type PodSystemResourceKind =
  | "profile"
  | "catalog"
  | "trash"
  | "inbox"
  | "settings"
  | "public"
  | "appData"
  | "systemFile"
  | "windowsShortName";

/**
 * What the check has to know about the owner. The WebID and the catalog are
 * optional: without them only the fixed names count.
 *
 * @public
 */
export interface PodSystemContext {
  storageRootUri: string;
  webId?: string | null;
  catalogUri?: string | null;
}

/** @internal */
const withoutSlash = (name: string) => name.replace(/\/$/, "");

/** @internal */
const FIXED_NAMES: ReadonlyArray<readonly [string, PodSystemResourceKind]> = [
  [withoutSlash(PROFILE_CONTAINER_NAME), "profile"],
  [DEFAULT_CATALOG_FILENAME, "catalog"],
  [CATALOG_TOMBSTONE_LOG_FILENAME, "catalog"],
  [withoutSlash(TRASH_CONTAINER_NAME), "trash"],
  [withoutSlash(INBOX_CONTAINER_NAME), "inbox"],
  [withoutSlash(SETTINGS_CONTAINER_NAME), "settings"],
  [withoutSlash(PUBLIC_CONTAINER_NAME), "public"],
  [withoutSlash(APP_CONTAINER_PATH), "appData"],
];

/** @internal */
const OTHER_SYSTEM_FILES = [...SYSTEM_FILES].filter((name) => !FIXED_NAMES.some(([fixedName]) => fixedName === name));

// Windows gives a long name like `my-solid-app` a short one, `MY-SOL~1`,
// that reaches the same folder but is never listed. A name that already
// fits eight letters, a dot and three letters gets no short name.
const FITS_EIGHT_DOT_THREE = /^[a-z0-9!#$%&'()\-@^_`{}~]{1,8}(\.[a-z0-9!#$%&'()\-@^_`{}~]{1,3})?$/;
const SHORT_NAME_SHAPE = /^([^.~]+)~([1-9][0-9]*)(?:\.([^.]+))?$/;
const HASHED_STEM_TAIL = /^[0-9a-f]{4}$/;

/**
 * The kind of Pod resource that `uri` is, or null when it is no such
 * resource.
 *
 * @remarks
 * Only a resource directly in the storage root counts, as a folder or as a
 * document, since Solid lets no folder `x/` stand next to a document `x`.
 * The address is read the way a server that keeps its files on a disk reads
 * it: ASCII letters in any case, in the storage root's path too, a doubled
 * slash as one, and each name percent-decoded. A trailing dot or space, a
 * look-alike letter, or a full-width letter makes a different name.
 *
 * Besides the fixed names, the top folders of the WebID document and of the
 * catalog count when they lie in this storage. To check a name before
 * creating it, pass the address it would get.
 *
 * @param uri - The resource, a container or a document
 * @param context - The storage root, and the owner's WebID and catalog if known
 *
 * @throws Error when the storage root is not a valid address, so that a
 * caller without one cannot mistake "unknown" for "allowed".
 *
 * @public
 */
export function podSystemResourceAt(uri: string, context: PodSystemContext): PodSystemResourceKind | null {
  const names = checkedNamesBelowRoot(uri, context);
  return names?.length === 1 ? kindOfTopLevelName(names[0], context) : null;
}

/**
 * The kind of Pod resource that `uri` is or lies in, or null when it is
 * neither. A Recycle Bin entry, for example, lies in `trash`.
 *
 * @remarks
 * The top-level name below the storage root is compared with the same
 * rules as in {@link podSystemResourceAt}.
 *
 * @throws Error when the storage root is not a valid address.
 *
 * @public
 */
export function podSystemResourceContaining(uri: string, context: PodSystemContext): PodSystemResourceKind | null {
  const names = checkedNamesBelowRoot(uri, context);
  return names?.length ? kindOfTopLevelName(names[0], context) : null;
}

/**
 * The names below the storage root, as {@link namesBelowRoot} reads them.
 *
 * @throws Error when the storage root is not a valid address.
 * @internal
 */
function checkedNamesBelowRoot(uri: string, context: PodSystemContext): string[] | undefined {
  const root = context.storageRootUri;
  if (!namesBelowRoot(root.endsWith("/") ? root : `${root}/`, root)) {
    throw new Error("The storage root is not known, so no name in it can be checked.");
  }
  return namesBelowRoot(uri, root);
}

/** @internal */
function kindOfTopLevelName(name: string, context: PodSystemContext): PodSystemResourceKind | null {
  const names = systemNames(context);
  const kind = names.get(name);
  if (kind) return kind;
  return [...names.keys()].some((systemName) => isWindowsShortNameOf(name, systemName)) ? "windowsShortName" : null;
}

/**
 * Every system name in lower case, with its kind. A fixed name keeps its
 * kind when the WebID's or the catalog's folder has the same name.
 *
 * @internal
 */
function systemNames(context: PodSystemContext): ReadonlyMap<string, PodSystemResourceKind> {
  const topFolderOf = (uri: string | null | undefined) => (uri ? namesBelowRoot(uri, context.storageRootUri)?.[0] : undefined);
  const profileFolder = topFolderOf(context.webId);
  const catalogFolder = topFolderOf(context.catalogUri);
  const entries: Array<readonly [string, PodSystemResourceKind]> = [
    ...FIXED_NAMES.map(([name, kind]) => [lowerAscii(name), kind] as const),
    ...OTHER_SYSTEM_FILES.map((name) => [lowerAscii(name), "systemFile"] as const),
    ...(profileFolder ? [[profileFolder, "profile"] as const] : []),
    ...(catalogFolder ? [[catalogFolder, "catalog"] as const] : []),
  ];
  return entries.reduce(
    (names, [name, kind]) => (names.has(name) ? names : new Map([...names, [name, kind]])),
    new Map<string, PodSystemResourceKind>(),
  );
}

/**
 * Checks whether `name` could be a Windows short (8.3) name for `longName`.
 * For example, Windows may assign `my-sol~1` to `my-solid-app`, use
 * `my-so~10` when ten names share the same prefix, or generate a hashed
 * form such as `mya1b2~5` after the fourth name. Both names must be
 * lower-case.
 *
 * @internal
 */
function isWindowsShortNameOf(name: string, longName: string): boolean {
  const shape = SHORT_NAME_SHAPE.exec(name);
  const form = windowsShortForm(longName);
  if (!shape || !form) return false;
  const [, stem, number, extension = ""] = shape;
  const plainStem = form.stem.slice(0, Math.min(6, 7 - number.length));
  const isHashedStem = stem.length === 6 && stem.startsWith(form.stem.slice(0, 2)) && HASHED_STEM_TAIL.test(stem.slice(2));
  return (stem === plainStem || isHashedStem) && extension === form.extension;
}

/**
 * Returns the stem and extension Windows uses to generate the short name
 * for `longName`, or null if the name already fits the 8.3 format.
 *
 * @internal
 */
function windowsShortForm(longName: string): { stem: string; extension: string } | null {
  if (FITS_EIGHT_DOT_THREE.test(longName)) return null;
  const lastDot = longName.lastIndexOf(".");
  const hasExtension = lastDot > 0;
  const base = hasExtension ? longName.slice(0, lastDot) : longName;
  const extension = hasExtension ? longName.slice(lastDot + 1) : "";
  return { stem: shortNameCharacters(base).slice(0, 6), extension: shortNameCharacters(extension).slice(0, 3) };
}

/**
 * Removes dots and spaces and replaces characters that cannot appear
 * in a Windows short name with underscores.
 *
 * @internal
 */
function shortNameCharacters(text: string): string {
  return text.replace(/[. ]/g, "").replace(/[+,;=[\]]/g, "_");
}

/**
 * The names from the storage root down to `uri` as a server on a
 * case-insensitive disk sees them: each name percent-decoded and then
 * with its ASCII letters in lower case, and no empty names, since the
 * disk reads `a//b` as `a/b`.
 *
 * @internal
 */
function namesBelowRoot(uri: string, storageRootUri: string): string[] | undefined {
  return segmentsBelowStorage(foldedAddress(uri), foldedAddress(storageRootUri))?.filter((name) => name !== "");
}

/**
 * `uri` with each path name decoded, put in lower case and encoded again,
 * so that `%54rash` and `Trash` both read as `trash`. An address that does
 * not parse is returned as it is, and the storage check refuses it.
 *
 * @internal
 */
function foldedAddress(uri: string): string {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return uri;
  }
  return `${url.origin}${url.pathname.split("/").map(foldedName).join("/")}`;
}

/** @internal */
function foldedName(encodedName: string): string {
  try {
    return encodeURIComponent(lowerAscii(decodeURIComponent(encodedName)));
  } catch {
    return lowerAscii(encodedName);
  }
}

/** @internal */
function lowerAscii(text: string): string {
  return text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}
