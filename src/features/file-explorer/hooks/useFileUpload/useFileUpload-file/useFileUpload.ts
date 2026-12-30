/**
 * React hook for uploading files to Solid pods.
 *
 * @remarks
 * Handles file upload, metadata creation, and catalog updates.
 *
 * @packageDocumentation
 */

import { useState, useCallback } from "react";
import { useLdo, useSolidAuth } from "@ldo/solid-react";
import type { SolidContainer } from "@ldo/connected-solid";
import { CatalogEntryShShapeType } from "@/.ldo/catalogEntry.shapeTypes";
import { CONTENT_TYPES, INDEX_FILE } from "@/config";
import { appendToCatalog, linkCatalogToProfile } from "@/infrastructure/solid/catalog";
import { createContainer, createResource } from "@/infrastructure/solid/conditionalWrite";
import { podSystemResourceAt } from "@/infrastructure/solid/podSystemResources";
import type { PodSystemContext } from "@/infrastructure/solid/podSystemResources";
import { isSolidLeaf } from "@/infrastructure/solid/resourceGuards";
import { childContainerUri, childResourceUri, InvalidResourceNameError, whyNameCannotBeUploaded } from "@/infrastructure/solid/resourceName";
import { resolveClass } from "@/infrastructure/validation/fileTypeRegistry";
import { notifyCatalogChanged } from "@/shared/hooks/useCatalogVersion";
import type { FetchFn } from "@/types/solid";

/**
 * Parameters for uploading a file.
 *
 * @public
 */
interface UploadParams {
  /** The file to upload. */
  file: File;
  /** Human-readable title for the file. */
  title: string;
  /** Optional description of the file. */
  description: string;
  /** Parent container to upload into. */
  mainContainer: SolidContainer;
  /** URI of the catalog to update. */
  catalogUri: string;
  /** Whether the profile already links to the catalog. */
  profileHasCatalog: boolean;
  /** The Pod's storage root, to refuse names the Pod reserves directly in it. */
  storageRootUri: string;
  /**
   * Wraps the catalog write so a caller running several uploads at once can
   * serialise just that part.
   *
   * Everything else an upload does is scoped to the file's own container and is
   * safe to run in parallel. The catalog is not: every upload appends to the
   * same document, and `appendToCatalog` bootstraps a missing one with
   * `404 → PUT empty → PATCH`. Run two of those concurrently against a fresh
   * Pod and both see the 404, both PUT the empty catalog, and the later PUT
   * erases the entry the earlier PATCH just wrote.
   *
   * Defaults to running the section inline, so a lone upload is unaffected.
   */
  withCatalogLock?: <T>(section: () => Promise<T>) => Promise<T>;
}

/**
 * Return value from the useFileUpload hook.
 *
 * @public
 */
interface UseFileUploadReturn {
  /** True while upload is in progress. */
  isUploading: boolean;
  /** Function to trigger file upload. */
  upload: (params: UploadParams) => Promise<void>;
}

type LdoMethods = Pick<ReturnType<typeof useLdo>, "getResource" | "createData" | "commitData">;

/** What an upload stores about the file, besides its bytes. */
interface UploadDetails {
  file: File;
  title: string;
  description: string;
  publisherWebId: string;
}

/**
 * Hook for uploading files to Solid pods with metadata and catalog management.
 *
 * @remarks
 * Each file is stored in a dedicated container named after the file,
 * alongside its metadata in `index.ttl`. A corresponding dataset entry
 * is added to the catalog.
 *
 * The container and file are created only if their respective URLs are
 * unoccupied, preventing existing resources from being overwritten.
 * If the upload fails, all resources created during the operation are removed.
 * 
 * @returns Object with isUploading flag and upload function
 *
 * @throws {@link InvalidResourceNameError} When the file name is invalid or reserved.
 * @throws {@link ResourceExistsError} When a file with the same name already exists.
 * @throws Error When no user is authenticated, the Pod rejects a write,
 * or the catalog update fails.
 *
 * @public
 */
export function useFileUpload(): UseFileUploadReturn {
  const { session, fetch: solidFetch } = useSolidAuth();
  const { createData, commitData, getResource } = useLdo();
  const [isUploading, setIsUploading] = useState(false);

  const upload = useCallback(async ({
    file,
    title,
    description,
    mainContainer,
    catalogUri,
    profileHasCatalog,
    storageRootUri,
    withCatalogLock = (section) => section(),
  }: UploadParams): Promise<void> => {
    if (!session.webId) throw new Error("Not logged in");
    const publisherWebId = session.webId;
    const location = fileLocationIn(mainContainer.uri, file.name, { storageRootUri, webId: publisherWebId, catalogUri });
    const details = { file, title: title.trim() || file.name, description: description.trim(), publisherWebId };

    setIsUploading(true);
    try {
      await storeFile({ location, details, ldo: { getResource, createData, commitData }, fetch: solidFetch });
      // Critical section: both calls write documents shared with every other
      // upload, so a concurrent caller serialises from here to the end of the
      // profile link. The rollback stays inside it, since releasing the lock
      // before cleaning up would let the next upload see a half-written catalog.
      await withCatalogLock(async () => {
        await addCatalogRow({ location, details, parentUri: mainContainer.uri, catalogUri, fetch: solidFetch });
        if (!profileHasCatalog) {
          // Best-effort: the file is stored and listed; a later upload tries the link again.
          await linkCatalogToProfile(catalogUri, publisherWebId, solidFetch).catch(() => {});
        }
      });

      // The catalog PATCH bypassed LDO, so the resource subscription
      // in useCatalog has no way of knowing the catalog changed. Push
      // a local notification so consumers re-fetch immediately.
      notifyCatalogChanged(catalogUri);
      // The same goes for LDO's cached listing of the folder. Best-effort:
      // the file is stored, and a later reload shows it anyway.
      await mainContainer.read().catch(() => {});
    } finally {
      setIsUploading(false);
    }
  }, [session, solidFetch, createData, commitData, getResource]);

  return { isUploading, upload };
}

/** Where a file and its description are stored. */
interface FileLocation {
  containerUri: string;
  binaryUri: string;
  indexUri: string;
}

/**
 * Throws an `InvalidResourceNameError` for a name the Pod cannot hold, that
 * a new file must not get, or that the Pod reserves at the top of its
 * storage.
 */
function fileLocationIn(parentUri: string, fileName: string, pod: PodSystemContext): FileLocation {
  const problem = whyNameCannotBeUploaded(fileName);
  if (problem) throw new InvalidResourceNameError(fileName, problem);
  const containerUri = childContainerUri(parentUri, fileName);
  if (podSystemResourceAt(containerUri, pod)) throw new InvalidResourceNameError(fileName, "pod-system-name");
  return {
    containerUri,
    binaryUri: childResourceUri(containerUri, fileName),
    indexUri: `${containerUri}${INDEX_FILE}`,
  };
}

interface StoreFileParams {
  location: FileLocation;
  details: UploadDetails;
  ldo: LdoMethods;
  fetch: FetchFn;
}

/**
 * Creates the file's container, the file, and its description. On failure,
 * removes what it created and rethrows; something that was already there is
 * never touched.
 */
async function storeFile({ location, details, ldo, fetch }: StoreFileParams): Promise<void> {
  const createdUris: string[] = [];
  const binary = { body: details.file, contentType: details.file.type || CONTENT_TYPES.OCTET_STREAM };
  try {
    await createContainer(location.containerUri, fetch);
    createdUris.push(location.containerUri);
    await createResource(location.binaryUri, binary, fetch);
    createdUris.push(location.binaryUri);
    // Recorded before the write: a commit that fails half-way may still have created it.
    createdUris.push(location.indexUri);
    await writeMetadata(ldo, location.indexUri, details);
  } catch (error) {
    await removeInReverse(createdUris, fetch);
    throw error;
  }
}

interface AddCatalogRowParams {
  location: FileLocation;
  details: UploadDetails;
  parentUri: string;
  catalogUri: string;
  fetch: FetchFn;
}

/** Adds the stored file's catalog row; if that fails, removes the file again. */
async function addCatalogRow({ location, details, parentUri, catalogUri, fetch }: AddCatalogRowParams): Promise<void> {
  const { file } = details;
  try {
    await appendToCatalog({
      catalogUri,
      instanceUri: location.indexUri,
      binaryUri: location.binaryUri,
      classUri: resolveClass(file.type),
      parentUri,
      mediaType: file.type,
      byteSize: file.size,
      title: details.title,
      description: details.description,
      modified: new Date().toISOString(),
      publisherWebId: details.publisherWebId,
      fetch,
    });
  } catch (catalogErr) {
    await removeInReverse([location.containerUri, location.binaryUri, location.indexUri], fetch);
    throw new Error(`Catalog could not be updated. ${(catalogErr as Error).message}`, { cause: catalogErr });
  }
}

/** Writes the file's `index.ttl` through LDO. */
async function writeMetadata(ldo: LdoMethods, indexUri: string, details: UploadDetails): Promise<void> {
  const indexResource = ldo.getResource(indexUri);
  if (!isSolidLeaf(indexResource)) throw new Error("Could not create metadata resource.");

  const { file } = details;
  const metadata = ldo.createData(CatalogEntryShShapeType, indexResource.uri, indexResource);
  metadata.name = details.title;
  metadata.encodingFormat = file.type || undefined;
  metadata.contentSize = file.size.toString();
  metadata.uploadDate = new Date().toISOString();
  metadata.publisher = { "@id": details.publisherWebId };
  if (details.description) metadata.description = details.description;

  const commitResult = await ldo.commitData(metadata);
  if (commitResult.isError) throw new Error(`File metadata is invalid: ${commitResult.message}`);
}

/** Deletes what an upload created, the container last. */
async function removeInReverse(uris: readonly string[], fetch: FetchFn): Promise<void> {
  for (const uri of [...uris].reverse()) {
    // Best-effort: the upload has already failed, and reports that.
    await fetch(uri, { method: "DELETE" }).catch(() => {});
  }
}
