/**
 * @packageDocumentation
 * Encodes/decodes Solid drive folder URIs into URL search params for deep links.
 */

import type { SolidContainerUri } from "@ldo/connected-solid";
import type { Breadcrumb } from "@/features/file-explorer/hooks/useNavigation";
import type { FolderIndex } from "@/types";
import { isInsideStorage } from "@/infrastructure/solid/storageScope";

/** Search param storing the current Solid container URI for deep links and history. */
export const DRIVE_FOLDER_SEARCH_PARAM = "folder";

/** Ensures a container URI ends with a single trailing slash */
export function normalizeContainerUri(uri: string): string {
  const trimmed = uri.trim();
  return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

/**
 * Whether `candidate` resolves to `storageRoot` or a descendant container thereof.
 *
 * @remarks
 * Compared on normalised URLs ({@link isInsideStorage}), so a path that
 * leaves the storage through `..` segments, or a different host that merely
 * starts with the same characters, is not under it.
 */
export function isContainerUnderStorage(candidate: string, storageRoot: string): boolean {
  return isInsideStorage(normalizeContainerUri(candidate), normalizeContainerUri(storageRoot));
}

/**
 * Decodes raw search param content into a container URI string, if valid.
 */
export function decodeDriveFolderSearchParam(raw: string | null): SolidContainerUri | undefined {
  if (raw == null || !raw.trim()) return undefined;
  const decoded =
    /^https?:\/\//i.test(raw.trim()) ? raw.trim() : decodeURIComponent(raw.trim());
  if (!decoded || !decoded.startsWith("http")) return undefined;
  try {
    // Constructed only to validate the URL shape; the value is discarded.
    new URL(decoded);
  } catch {
    return undefined;
  }
  return decoded as SolidContainerUri;
}

/**
 * Builds breadcrumbs from storage root through `folderUri` using path segments.
 *
 * @remarks
 * Legacy fallback only, for a folder absent from the catalog entirely; a
 * cataloged folder gets its trail from {@link buildFolderPath} instead. The
 * optional `folderIndex` upgrades a segment's label to its catalog title
 * when one exists, falling back to the decoded URL segment otherwise.
 */
export function buildDriveBreadcrumbs(
  folderUri: string,
  storageRoot: string,
  storageLabel: string,
  folderIndex?: FolderIndex
): Breadcrumb[] {
  const root = normalizeContainerUri(storageRoot);
  const folder = normalizeContainerUri(folderUri);
  const titleFor = (uri: string, fallback: string) => folderIndex?.get(uri)?.title || fallback;

  if (!folder.startsWith(root)) {
    return [{ label: storageLabel, uri: root as SolidContainerUri }];
  }

  const breadcrumbs: Breadcrumb[] = [
    { label: titleFor(root, storageLabel), uri: root as SolidContainerUri },
  ];
  const remainder = folder.slice(root.length);
  const segments = remainder.replace(/^\//, "").split("/").filter(Boolean);

  const rootWithoutTrailingSlash = root.replace(/\/$/, "");
  for (let index = 0; index < segments.length; index += 1) {
    const segmentsUpToHere = segments.slice(0, index + 1);
    const accumulatedPath =
      `${rootWithoutTrailingSlash}${segmentsUpToHere.map((segment) => `/${segment}`).join("")}/`;
    breadcrumbs.push({
      label: titleFor(accumulatedPath, decodeURIComponent(segments[index])),
      uri: accumulatedPath as SolidContainerUri,
    });
  }

  return breadcrumbs;
}

/**
 * Serialized `folder` search value, since full URLs need explicit encoding.
 */
export function encodeDriveFolderSearchValue(uri: string): string {
  return encodeURIComponent(uri);
}
