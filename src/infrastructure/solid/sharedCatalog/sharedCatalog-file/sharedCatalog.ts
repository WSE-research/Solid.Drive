/**
 * @packageDocumentation
 * Helpers for per-contact shared catalog URIs and access checks.
 *
 * @remarks
 * The owner's Pod holds one shared catalog per agent the owner shared
 * files with: `<app container>.shared-<key>.ttl`, where the key stands for
 * the agent's full WebID (see {@link sharedCatalogKey}). Earlier versions
 * named it after the WebID without its fragment, so two agents described
 * in one document (`card#me`, `card#bot`) shared a catalog; those old
 * names are still read (see {@link getLegacySharedCatalogUris}).
 */

import type { FetchFn } from "@/types";
import { APP_CONTAINER_PATH, SHARED_CATALOG_PREFIX } from "@/config";

/**
 * Strips the fragment from a WebID.
 *
 * @remarks
 * Only for the old shared catalog name, see
 * {@link getLegacySharedCatalogUris}. A WebID without its fragment is the
 * document the agent is described in, which may describe other agents
 * too, so it does not name one agent.
 *
 * @public
 */
export function normalizeShareCatalogId(webId: string): string {
  return webId.trim().split("#")[0];
}

/** Whether a byte stays as it is in a {@link sharedCatalogKey}: `a`-`z`, `0`-`9`, `.`, `-`. */
function isKeptByte(byte: number): boolean {
  return (byte >= 0x61 && byte <= 0x7a) || (byte >= 0x30 && byte <= 0x39) || byte === 0x2e || byte === 0x2d;
}

/**
 * The part of a shared catalog's name that stands for its agent: the full
 * WebID, fragment included, in UTF-8, with every byte other than `a`-`z`,
 * `0`-`9`, `.`, and `-` written as `_` and two lower-case hex digits.
 *
 * @remarks
 * `https://pod.example/profile/card#me` becomes
 * `https_3a_2f_2fpod.example_2fprofile_2fcard_23me`.
 *
 * - Unique: `_` is always written as `_5f`, so the key can be read back
 *   byte by byte and two WebIDs never share a key.
 * - URL-safe: the key holds only unreserved characters, so it is one path
 *   segment that needs no percent-encoding, and a server that stores files
 *   on disk keeps it as written.
 * - No upper-case letters (`A` is `_41`), so a case-insensitive file system
 *   cannot merge the keys of `…/Alice#me` and `…/alice#me`.
 *
 * Surrounding white space is ignored, as everywhere a WebID is typed in.
 *
 * @param webId - The agent's WebID
 *
 * @public
 */
export function sharedCatalogKey(webId: string): string {
  let key = "";
  for (const byte of new TextEncoder().encode(webId.trim())) {
    key += isKeptByte(byte) ? String.fromCharCode(byte) : `_${byte.toString(16).padStart(2, "0")}`;
  }
  return key;
}

/**
 * Returns the app container URI for a given storage root.
 *
 * @public
 */
export function getAppContainerUri(storageRoot: string): string {
  return `${storageRoot}${APP_CONTAINER_PATH}`;
}

/**
 * Builds the filename for a per-contact shared catalog.
 *
 * @param granteeWebId - The full WebID of the agent the catalog is for
 *
 * @public
 */
export function getSharedCatalogFileName(granteeWebId: string): string {
  return `${SHARED_CATALOG_PREFIX}${sharedCatalogKey(granteeWebId)}.ttl`;
}

/**
 * Returns the full URI of a per-contact shared catalog.
 *
 * @public
 */
export function getSharedCatalogUri(appContainerUri: string, granteeWebId: string): string {
  return `${appContainerUri}${getSharedCatalogFileName(granteeWebId)}`;
}

/**
 * Returns the URIs under which earlier versions kept an agent's shared
 * catalog.
 *
 * @remarks
 * `.shared-` and the percent-encoded WebID without its fragment, the name
 * up to #273, and with its fragment, the name before that. The first may
 * also hold rows of another agent described in the same document, so it
 * is only read for the files the agent can open.
 *
 * @public
 */
export function getLegacySharedCatalogUris(appContainerUri: string, granteeWebId: string): string[] {
  const rawId = granteeWebId.trim();
  const ids = [normalizeShareCatalogId(granteeWebId), rawId];
  return [...new Set(ids.map((id) => `${appContainerUri}${SHARED_CATALOG_PREFIX}${encodeURIComponent(id)}.ttl`))];
}

/**
 * Returns the URI of an agent's shared catalog first, then the URIs that
 * earlier versions used for it (see {@link getLegacySharedCatalogUris}).
 *
 * @remarks
 * A reader uses the first one as soon as it exists; the others only
 * before that.
 *
 * @public
 */
export function getCandidateSharedCatalogUris(appContainerUri: string, granteeWebId: string): string[] {
  return [
    getSharedCatalogUri(appContainerUri, granteeWebId),
    ...getLegacySharedCatalogUris(appContainerUri, granteeWebId),
  ];
}

/**
 * Returns true if the filename matches the shared catalog pattern.
 *
 * @public
 */
export function isSharedCatalogFile(fileName: string): boolean {
  return fileName.startsWith(SHARED_CATALOG_PREFIX) && fileName.endsWith(".ttl");
}

/**
 * Converts a catalog entry URI to its parent container URI.
 *
 * @remarks
 * Handles three shapes the catalog can produce:
 * - `…/file/index.ttl` (current FileCard layout) → `…/file/`
 * - `…/file/binary.ext` (legacy entries that point straight at the binary) → `…/file/`
 * - `…/file/` (already a container) → unchanged
 *
 * @public
 */
export function toContainerUri(instanceUri: string): string {
  if (instanceUri.endsWith("/")) return instanceUri;
  const lastSlash = instanceUri.lastIndexOf("/");
  if (lastSlash === -1) return instanceUri;
  return instanceUri.slice(0, lastSlash + 1);
}

/**
 * Checks if the user can read a container.
 *
 * @public
 */
export async function hasAccess(containerUri: string, fetch: FetchFn): Promise<boolean> {
  try {
    const response = await fetch(containerUri, { method: "HEAD" });
    return response.ok;
  } catch {
    return false;
  }
}
