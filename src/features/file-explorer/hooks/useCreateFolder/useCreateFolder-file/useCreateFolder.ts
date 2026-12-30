/**
 * React hook for creating new folders (LDP BasicContainers) on Solid pods.
 *
 * @remarks
 * Provides folder name validation, container creation via the LDP protocol,
 * and catalog registration so the folder has an addressable, titled entry.
 *
 * @packageDocumentation
 */

import { useState, useCallback } from "react";
import { useSolidAuth } from "@ldo/solid-react";
import type { SolidContainer } from "@ldo/connected-solid";
import { appendFolderToCatalog, linkCatalogToProfile } from "@/infrastructure/solid/catalog";
import { createContainer, ResourceExistsError } from "@/infrastructure/solid/conditionalWrite";
import { podSystemResourceAt } from "@/infrastructure/solid/podSystemResources";
import { childContainerUri, whyNameCannotBeStored } from "@/infrastructure/solid/resourceName";
import { notifyCatalogChanged } from "@/shared/hooks/useCatalogVersion";
import { findFolderInFolder } from "@/features/file-explorer/services/catalogNameMatch";

/** Characters that are not allowed in folder names. */
const INVALID_CHARS_REGEX = /[/\\:*?"<>|]/;

/** The message for a name that one of the Pod's own resources has at the top of My Files. */
const POD_SYSTEM_NAME_KEY = "fileExplorer.nameProblem.pod-system-name";

/**
 * Validates a folder name and returns an i18n error key, or null if valid.
 *
 * @param name - The proposed folder name (may contain surrounding whitespace).
 * @returns An i18n key string if invalid, or null if the name is acceptable.
 *
 * @public
 */
export function validateFolderName(folderName: string): string | null {
  const trimmedFolderName = folderName.trim();
  if (trimmedFolderName.length === 0) {
    return "fileExplorer.newFolderEmpty";
  }
  if (INVALID_CHARS_REGEX.test(trimmedFolderName)) {
    return "fileExplorer.newFolderInvalidChars";
  }
  const nameProblem = whyNameCannotBeStored(trimmedFolderName);
  if (nameProblem) {
    return `fileExplorer.nameProblem.${nameProblem}`;
  }
  return null;
}

/**
 * Thrown by createFolder for a name that validateFolderName refuses.
 *
 * @public
 */
export class InvalidFolderNameError extends Error {
  readonly folderName: string;
  /** The i18n key of the reason, as validateFolderName returns it. */
  readonly key: string;

  constructor(folderName: string, key: string) {
    super(`The folder name "${folderName}" cannot be used (${key}).`);
    this.name = "InvalidFolderNameError";
    this.folderName = folderName;
    this.key = key;
  }
}

/**
 * Returns the i18n key of the message for a folder that could not be created.
 *
 * @public
 */
export function folderCreationErrorKey(error: unknown): string {
  if (error instanceof InvalidFolderNameError) return error.key;
  return error instanceof ResourceExistsError ? "fileExplorer.newFolderExists" : "fileExplorer.newFolderError";
}

/**
 * Parameters for creating a folder.
 *
 * @public
 */
interface CreateFolderParams {
  /** Container the new folder is created under. */
  parentContainer: SolidContainer;
  /** Name the user typed; saved as both the container name and the catalog title. */
  folderName: string;
  /** URI of the catalog to register the folder in. */
  catalogUri: string;
  /** Whether the profile already links to the catalog. */
  profileHasCatalog: boolean;
  /** Each folder's URL and title as the catalog lists them, to refuse a title the parent already holds. */
  folderTitles: ReadonlyMap<string, string>;
  /** The Pod's storage root, to refuse names the Pod reserves directly in it. */
  storageRootUri: string;
}

/**
 * Return value from the useCreateFolder hook.
 *
 * @public
 */
interface UseCreateFolderReturn {
  /** True while the container creation request is in progress. */
  isCreating: boolean;
  /** Creates a new child container and registers it in the catalog. */
  createFolder: (params: CreateFolderParams) => Promise<string>;
  /** Validates a folder name; delegates to validateFolderName. */
  validateName: (folderName: string) => string | null;
}

/**
 * Hook for creating new folders as LDP BasicContainers on a Solid pod.
 *
 * @remarks
 * The container is named after the typed name, trimmed, and is created only
 * if nothing of that name is there yet, neither on the Pod nor, for a folder
 * stored in the earlier lower-case container, in the catalog. Registers the folder in the catalog
 * so it has an addressable, titled entry; if the catalog write fails, the
 * container is removed so no orphaned folder is left behind.
 *
 * @returns Object with isCreating flag, createFolder function, and validateName function.
 *
 * @throws {@link InvalidFolderNameError} from createFolder for a name validateName refuses.
 * @throws {@link ResourceExistsError} from createFolder when the name is taken.
 * @throws Error from createFolder when nobody is signed in, when the pod
 * refuses the folder, or when the catalog cannot be updated; the folder is removed again in the last case.
 *
 * @public
 */
export function useCreateFolder(): UseCreateFolderReturn {
  const { session, fetch: solidFetch } = useSolidAuth();
  const [isCreating, setIsCreating] = useState(false);

  const createFolder = useCallback(async ({
    parentContainer,
    folderName,
    catalogUri,
    profileHasCatalog,
    folderTitles,
    storageRootUri,
  }: CreateFolderParams): Promise<string> => {
    if (!session.webId) throw new Error("Not logged in");
    const refusal = validateFolderName(folderName);
    if (refusal) throw new InvalidFolderNameError(folderName, refusal);
    const title = folderName.trim();
    const folderUri = childContainerUri(parentContainer.uri, title);
    if (podSystemResourceAt(folderUri, { storageRootUri, webId: session.webId, catalogUri })) {
      throw new InvalidFolderNameError(folderName, POD_SYSTEM_NAME_KEY);
    }
    const sameTitle = findFolderInFolder(folderTitles, parentContainer.uri, title);
    if (sameTitle) throw new ResourceExistsError(sameTitle);
    setIsCreating(true);
    try {
      await createContainer(folderUri, solidFetch);

      try {
        await appendFolderToCatalog({
          catalogUri,
          folderUri,
          parentUri: parentContainer.uri,
          title,
          modified: new Date().toISOString(),
          publisherWebId: session.webId,
          fetch: solidFetch,
        });
      } catch (catalogErr) {
        await solidFetch(folderUri, { method: "DELETE" }).catch(() => {});
        throw new Error(`Catalog could not be updated. ${(catalogErr as Error).message}`, { cause: catalogErr });
      }

      if (!profileHasCatalog) {
        await linkCatalogToProfile(catalogUri, session.webId, solidFetch).catch(() => {});
      }

      // The catalog PATCH bypassed LDO, so push a local notification to
      // wake every useCatalog consumer immediately, without a manual refresh.
      notifyCatalogChanged(catalogUri);
      // The same goes for LDO's cached listing of the parent. Best-effort:
      // the folder exists, and a later reload shows it anyway.
      await parentContainer.read().catch(() => {});

      return folderUri;
    } finally {
      setIsCreating(false);
    }
  }, [session, solidFetch]);

  return { isCreating, createFolder, validateName: validateFolderName };
}
