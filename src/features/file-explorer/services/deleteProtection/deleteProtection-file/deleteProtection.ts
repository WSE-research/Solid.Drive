/**
 * @packageDocumentation
 * Names the resources that Solid.Drive must never delete, because the Pod
 * or the app stops working without them: the storage root, the signed-in
 * user's WebID document, the catalog, the app container, and the Recycle
 * Bin itself. A delete is refused for any of them and for every container
 * that holds one of them. Deleting the container of the WebID document,
 * for example, removes the document the identity provider checks at
 * sign-in, so the owner could no longer open the Recycle Bin to restore it.
 *
 * What a user creates stays deletable, at the storage root and inside the
 * app container alike; so does every entry inside the Recycle Bin.
 */

import { DEFAULT_CATALOG_FILENAME } from "@/config";
import { getAppContainerUri } from "@/infrastructure/solid/sharedCatalog";
import { podSystemResourceAt, podSystemResourceContaining } from "@/infrastructure/solid/podSystemResources";
import type { PodSystemResourceKind } from "@/infrastructure/solid/podSystemResources";
import { getTrashContainerUri } from "@/infrastructure/solid/trashPaths";

/**
 * Why a resource is protected from deletion.
 *
 * @public
 */
export type DeleteProtectionKind =
  | "storageRoot"
  | "profile"
  | "catalog"
  | "appContainer"
  | "trash"
  | "inbox"
  | "settings"
  | "podResource";

/**
 * Which delete protection each kind of Pod resource at the storage root
 * gets. The `profile` folder is protected only if it contains the WebID document.
 * Otherwise, it is treated as a user-owned folder, even if it has the
 * conventional name (see {@link podResourceProtection}).
 *
 * @internal
 */
const PROTECTION_OF_POD_RESOURCE: Readonly<Record<Exclude<PodSystemResourceKind, "profile">, DeleteProtectionKind>> = {
  catalog: "catalog",
  trash: "trash",
  appData: "appContainer",
  inbox: "inbox",
  settings: "settings",
  public: "podResource",
  systemFile: "podResource",
  windowsShortName: "podResource",
};

/**
 * What a delete has to know to tell protected resources from the rest.
 * Every field is optional, so a caller passes whatever it has resolved;
 * a resource can only be protected by a field that is given.
 *
 * @public
 */
export interface DeleteProtectionContext {
  /** Pod storage root. The app container and the Recycle Bin are located below it. */
  storageRootUri?: string | null;
  /** WebID of the signed-in user. */
  webId?: string | null;
  /** The user's main catalog. The default location below the storage root is protected even without it. */
  catalogUri?: string | null;
}

/**
 * The failure reason a service returns when it refuses to delete a
 * protected resource, by kind. English, like every other service reason;
 * the UI shows its own translated text for the kind, which it gets back
 * from the reason through {@link deleteProtectionKindOfReason}.
 *
 * @public
 */
export const DELETE_PROTECTION_REASONS: Readonly<Record<DeleteProtectionKind, string>> = {
  storageRoot: "This is the root of your Pod storage. It cannot be deleted.",
  profile: "This holds your WebID profile, which you need to sign in. It cannot be deleted.",
  catalog: "This holds the catalog of your files. It cannot be deleted.",
  appContainer: "Solid.drive keeps its own data here. It cannot be deleted.",
  trash: "This is the Recycle bin itself. It cannot be deleted.",
  inbox: "This is your inbox, where other people send you messages. It cannot be deleted.",
  settings: "This holds your settings. It cannot be deleted.",
  podResource: "Your Pod keeps this for its own use. It cannot be deleted.",
};

/**
 * Brings a URI into one form for comparison: no fragment and no query,
 * scheme and host in lower case, dot segments resolved, and every path
 * segment percent-encoded the same way. Returns null for a relative or
 * malformed URI.
 *
 * @remarks
 * Two URIs that a server treats as one resource should compare equal in
 * this form, so that another spelling of a URI is no way around a check.
 *
 * @public
 */
export function toComparableUri(uri: string): string | null {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return null;
  }
  const path = url.pathname
    .split("/")
    .map((segment) => {
      try {
        return encodeURIComponent(decodeURIComponent(segment));
      } catch {
        return segment;
      }
    })
    .join("/");
  return `${url.protocol}//${url.host}${path}`;
}

/**
 * True when `candidate` is `resource` itself or a container above it.
 * Both are in {@link toComparableUri} form.
 *
 * @internal
 */
function isOrHolds(candidate: string, resource: string): boolean {
  if (candidate === resource) return true;
  return resource.startsWith(candidate.endsWith("/") ? candidate : `${candidate}/`);
}

/**
 * Lists the protected resources the context knows, most general first, so
 * that the storage root is reported as such and not as "holds the profile".
 *
 * @internal
 */
function protectedResources(context: DeleteProtectionContext): Array<{ kind: DeleteProtectionKind; uri: string }> {
  const resources: Array<{ kind: DeleteProtectionKind; uri: string }> = [];
  const storageRootUri = context.storageRootUri
    ? context.storageRootUri.endsWith("/") ? context.storageRootUri : `${context.storageRootUri}/`
    : null;

  if (storageRootUri) resources.push({ kind: "storageRoot", uri: storageRootUri });
  if (context.webId) resources.push({ kind: "profile", uri: context.webId });
  if (context.catalogUri) resources.push({ kind: "catalog", uri: context.catalogUri });
  if (storageRootUri) {
    resources.push({ kind: "catalog", uri: `${storageRootUri}${DEFAULT_CATALOG_FILENAME}` });
    resources.push({ kind: "appContainer", uri: getAppContainerUri(storageRootUri) });
    resources.push({ kind: "trash", uri: getTrashContainerUri(storageRootUri) });
  }
  return resources;
}

/**
 * Tells whether deleting `resourceUri` would remove something the Pod or
 * the app needs, and what.
 *
 * @remarks
 * In addition to the storage root, the WebID document, the catalog, the app
 * container and the Recycle Bin, this protects all Pod-owned resources at
 * the storage root: the inbox and the settings, and as `podResource` the
 * public folder, the system files and Windows short names.
 *
 * Resource names follow the same comparison rules as `podSystemResourceAt`.
 * For example, `Trash/` is treated as the Recycle Bin on case-insensitive
 * servers.
 *
 * Protection applies only to the resources themselves, not their contents.
 * For example, messages inside the inbox can still be deleted. A folder
 * named `profile` remains deletable if the WebID document is stored
 * elsewhere.
 *
 * @param resourceUri - The file or container a delete is asked for
 * @param context - What is known about the Pod and the signed-in user
 * @returns The kind of protected resource that `resourceUri` is or holds,
 * or null when it may be deleted.
 *
 * @public
 */
export function findDeleteProtection(resourceUri: string, context: DeleteProtectionContext): DeleteProtectionKind | null {
  const candidate = toComparableUri(resourceUri);
  if (candidate === null) return null;
  for (const { kind, uri } of protectedResources(context)) {
    const resource = toComparableUri(uri);
    if (resource !== null && isOrHolds(candidate, resource)) return kind;
  }
  return podResourceProtection(resourceUri, context);
}

/**
 * Returns the protection kind for a Pod-owned resource at the storage root,
 * or null if the resource is not protected or the storage root is unknown
 * or invalid.
 *
 * @internal
 */
function podResourceProtection(resourceUri: string, context: DeleteProtectionContext): DeleteProtectionKind | null {
  if (!context.storageRootUri || toComparableUri(context.storageRootUri) === null) return null;
  const podContext = { storageRootUri: context.storageRootUri, webId: context.webId, catalogUri: context.catalogUri };
  const kind = podSystemResourceAt(resourceUri, podContext);
  if (kind !== "profile") return kind ? PROTECTION_OF_POD_RESOURCE[kind] : null;
  return isWebIdFolder(resourceUri, podContext) ? "profile" : null;
}

/**
 * Checks whether `resourceUri` is the profile folder that contains the
 * WebID document. A folder named `profile` is not protected if the WebID
 * document is stored elsewhere. Call it only for a resource that
 * {@link podSystemResourceAt} counts as the profile.
 *
 * @internal
 */
function isWebIdFolder(resourceUri: string, context: { storageRootUri: string; webId?: string | null }): boolean {
  const byFixedNameOnly = { storageRootUri: context.storageRootUri };
  if (podSystemResourceAt(resourceUri, byFixedNameOnly) === null) return true;
  return !!context.webId && podSystemResourceContaining(context.webId, byFixedNameOnly) === "profile";
}

/**
 * True when `resourceUri` must not be deleted. See {@link findDeleteProtection}.
 *
 * @public
 */
export function isDeleteProtected(resourceUri: string, context: DeleteProtectionContext): boolean {
  return findDeleteProtection(resourceUri, context) !== null;
}

/**
 * Maps a service's failure reason back to the kind of protection that
 * caused it, so the UI can show a translated explanation.
 *
 * @returns The kind, or null when the reason is not a refusal to delete a
 * protected resource.
 *
 * @public
 */
export function deleteProtectionKindOfReason(reason: string): DeleteProtectionKind | null {
  const kinds = Object.keys(DELETE_PROTECTION_REASONS) as DeleteProtectionKind[];
  return kinds.find((kind) => DELETE_PROTECTION_REASONS[kind] === reason) ?? null;
}
