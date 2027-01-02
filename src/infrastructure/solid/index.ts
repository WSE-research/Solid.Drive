/**
 * @packageDocumentation
 * Solid protocol infrastructure exports
 *
 * Provides utilities for working with Solid pods including resource guards,
 * profile management, catalog operations, and display name resolution.
 */

export { isLoadable, isReadable, isBinary, isDeletable, isReloadable, isSolidContainer, isSolidLeaf } from "./resourceGuards";
export { saveProfileFields, ensureProfileDocType, addContact, removeContact } from "./profile";
export type { ProfileFields } from "./profile";
export { resolveCatalogUri, appendToCatalog, appendFolderToCatalog, ensureCatalogRootEntry, isFolderEntry, FOLDER_CLASS_URI, LEGACY_FOLDER_CLASS_URI, removeFromCatalog, parseCatalog, parseCatalogRecovering, linkCatalogToProfile, resourceFileName, buildEmptyCatalogTurtle } from "./catalog";
export type { ParseCatalogRecoveringResult } from "./catalog";
export { getAppContainerUri, getSharedCatalogUri, getSharedCatalogFileName, getCandidateSharedCatalogUris, getLegacySharedCatalogUris, sharedCatalogKey, isSharedCatalogFile, normalizeShareCatalogId, toContainerUri, hasAccess } from "./sharedCatalog";
export { resolveDisplayName } from "./displayName";
export { discoverStorageRoot } from "./storageDiscovery";
export {
  getTrashContainerUri,
  getTrashCatalogUri,
  getTrashItemContainerUri,
  getTrashPayloadUri,
  getTrashFolderPayloadContainerUri,
  getTrashCatalogSnapshotUri,
  getTombstoneUri,
  getAclSnapshotUri,
  getTrashNestedAclSnapshotsContainerUri,
  getTrashNestedAclSnapshotUri,
  getNestedAclSnapshotRelativePath,
  isNestedAclSnapshotsSubcontainer,
} from "./trashPaths";
export {
  buildTombstoneTurtle,
  parseTombstone,
  writeTombstone,
  readTombstone,
  computeExpiry,
  isExpired,
} from "./tombstone";
export type { Tombstone } from "./tombstone";
export { listContainerChildren } from "./containerListing";
export { copyResource, ensureContainer, copyContainerTree } from "./resourceCopy";
export { collectSubtreeCatalogEntries } from "./catalogSubtree";
export { resolveCatalogRowTarget, checkItemRow, isTargetContainer, rowBinaryUri, isRemovableRow, rowTargetProblemOfReason, ROW_TARGET_REASONS, holdsOnlyTheFile, containerHoldsOnlyTheFile, removeCatalogRow } from "./catalogRowTarget";
export type { ItemRowCheck, RowTarget, RowTargetContext, RowTargetProblem, RowTargetResult } from "./catalogRowTarget";
export { podSystemResourceAt, podSystemResourceContaining } from "./podSystemResources";
export type { PodSystemContext, PodSystemResourceKind } from "./podSystemResources";
export { CatalogReadError, readWholeCatalog, readTrashCatalogSnapshot, summarizeTrashFolder, readTrashFolderContents, writeCatalogEntry } from "./catalogSnapshot";
export type { CatalogReadFailure, TrashCatalogSnapshot, TrashFolderContents } from "./catalogSnapshot";
// Re-export storage config for convenience
export { APP_CONTAINER_PATH, SHARED_CATALOG_PREFIX } from "@/config";
