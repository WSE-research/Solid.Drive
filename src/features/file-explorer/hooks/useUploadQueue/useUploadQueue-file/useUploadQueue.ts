/**
 * Bulk upload pipeline backing the multi-file drag-and-drop path.
 *
 * @remarks
 * Transfers run concurrently up to a bounded pool; only the catalog write is
 * serialised. See the module notes on {@link useUploadQueue} for why the queue
 * is driven from a ref rather than from React state.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLdo } from "@ldo/solid-react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { isSolidContainer } from "@/infrastructure/solid/resourceGuards";
import { useFileUpload } from "@/features/file-explorer/hooks/useFileUpload";
import { catalogWriteRefusalMessage } from "@/features/file-explorer/services/catalogReadFailure";
import { createMutex, createTransferPool } from "@/features/file-explorer/services/transferPool";
import { findFileInFolder } from "@/features/file-explorer/services/catalogNameMatch";
import { knownUploadErrorMessage } from "@/features/file-explorer/services/uploadErrorMessage";
import { validateFile } from "@/infrastructure/validation/validateFile";
import { ENV } from "@/config";
import type { SolidContainer } from "@ldo/connected-solid";
import type { CatalogEntry } from "@/types";

/**
 * Status of one upload row in the tray.
 *
 * @public
 */
export type UploadStatus = "queued" | "uploading" | "success" | "error";

/**
 * Single row in the upload tray.
 *
 * @public
 */
export interface UploadQueueItem {
  id: string;
  file: File;
  destinationUri: string;
  destinationLabel: string;
  status: UploadStatus;
  error?: string;
}

/**
 * What the upload queue needs to know about the Pod and its catalog.
 *
 * @public
 */
export interface UploadQueueSettings {
  /** The catalog that tracks uploaded files. */
  catalogUri: string;
  /** Whether the profile already links to the catalog. */
  profileHasCatalog: boolean;
  /** Existing catalog entries, used to check for duplicate file names in the target folder. */
  catalogEntries: CatalogEntry[];
  /** URI of the Pod's storage root. Until it is known, a dropped file is refused with an error. */
  storageRootUri: string | undefined;
}

/**
 * Public surface of the hook.
 *
 * @public
 */
export interface UseUploadQueueReturn {
  items: UploadQueueItem[];
  enqueueInstant(files: File[], destinationUri: string, destinationLabel: string): void;
  dismiss(id: string): void;
  retry(id: string): void;
  hasActive: boolean;
}

/**
 * Key under which two files would fight over the same per-file container.
 * The container is named after the exact file name, so only the same name
 * in the same folder collides.
 */
function collisionKey(destinationUri: string, fileName: string): string {
  return `${destinationUri} ${fileName}`;
}

/** The message an upload row shows for an upload that threw `error`. */
function uploadRowError(error: unknown, item: UploadQueueItem, translate: TFunction): string {
  const refusal = catalogWriteRefusalMessage(error, translate);
  if (refusal) return refusal;
  const target = { fileName: item.file.name, folderLabel: item.destinationLabel };
  const known = knownUploadErrorMessage(error, target, translate);
  if (known) return known;
  return error instanceof Error ? error.message : String(error);
}

/**
 * Manages the bulk upload queue and schedules file transfers.
 *
 * @remarks
 * **Concurrency.** Uploads run through a {@link createTransferPool} with
 * a concurrency limit of `ENV.uploadConcurrency`. Container creation,
 * binary uploads, and metadata writes can run in parallel because each
 * operates within its own file container. Catalog updates, however, modify
 * a shared resource and must be serialised through `withCatalogLock`.
 * Each hook instance owns one mutex, as each tray manages one catalog.
 *
 * **Queue management.** The queue is stored in a `Map` inside a ref,
 * with React state used only for rendering. The scheduler needs to mark
 * an item as claimed immediately to prevent it from being picked up twice.
 * React state updates do not provide this guarantee, and awaiting a
 * microtask does not ensure that pending state updates have been committed.
 *
 * The previous implementation also kept a `handledIds` set that could
 * leave retried or newly queued items unprocessed during an active drain.
 * Keeping the queue in a ref allows the scheduler to read and update
 * its current state synchronously, preventing both duplicate transfers
 * and items getting stuck in the queue.
 *
 * @public
 */
export function useUploadQueue({
  catalogUri,
  profileHasCatalog,
  catalogEntries,
  storageRootUri,
}: UploadQueueSettings): UseUploadQueueReturn {
  const [items, setItems] = useState<UploadQueueItem[]>([]);
  const { upload } = useFileUpload();
  const { getResource } = useLdo();
  const [translate] = useTranslation();

  /** Authoritative model. Insertion-ordered, so the tray keeps enqueue order. */
  const modelRef = useRef(new Map<string, UploadQueueItem>());
  /** Ids handed to the pool and not yet finished; guards against double-start. */
  const inFlightRef = useRef(new Set<string>());
  /**
   * File names claimed by this tray, per folder, so two files of the same name
   * in one batch cannot both pass the duplicate check. The catalog prop cannot
   * cover this: it only refreshes after a round trip, so within a batch it is
   * always at least one upload stale.
   */
  const claimedNamesRef = useRef(new Set<string>());
  /**
   * Names under which something was actually written. Kept separately from the
   * model because a dismissed row leaves no model entry, and "dismissed" must
   * not be mistaken for "failed" when deciding whether the name is free again.
   */
  const succeededNamesRef = useRef(new Set<string>());

  const poolRef = useRef(createTransferPool(ENV.uploadConcurrency));
  const catalogMutexRef = useRef(createMutex());

  const catalogEntriesRef = useRef(catalogEntries);
  const catalogUriRef = useRef(catalogUri);
  const profileHasCatalogRef = useRef(profileHasCatalog);
  const storageRootUriRef = useRef(storageRootUri);
  useEffect(() => {
    catalogEntriesRef.current = catalogEntries;
    catalogUriRef.current = catalogUri;
    profileHasCatalogRef.current = profileHasCatalog;
    storageRootUriRef.current = storageRootUri;
  }, [catalogEntries, catalogUri, profileHasCatalog, storageRootUri]);

  const cancelledRef = useRef(false);
  useEffect(() => {
    cancelledRef.current = false;
    return () => {
      cancelledRef.current = true;
    };
  }, []);

  /** Pushes the model into React state so the tray re-renders. */
  const publish = useCallback(() => {
    if (cancelledRef.current) return;
    setItems([...modelRef.current.values()]);
  }, []);

  const patchItem = useCallback((id: string, patch: Partial<UploadQueueItem>) => {
    const current = modelRef.current.get(id);
    if (!current) return;
    modelRef.current.set(id, { ...current, ...patch });
    publish();
  }, [publish]);

  /**
   * Runs one item end to end.
   *
   * Errors are caught and recorded on the item rather than propagated.
   * This includes failures from `getResource`, not just the upload itself.
   * Without this, an unhandled rejection could leave the item stuck in
   * the uploading state, keeping `hasActive` true and preventing the
   * tray from closing.
   */
  const runItem = useCallback(async (item: UploadQueueItem) => {
    // The pool may have queued this item for a while, and the user can have
    // dismissed it meanwhile. A dismissed transfer must not still land on the
    // Pod, where it would leave a file and a catalog entry with no trace in
    // the UI.
    if (!modelRef.current.has(item.id)) return;

    patchItem(item.id, { status: "uploading", error: undefined });

    try {
      let validation;
      try {
        validation = await validateFile(item.file, "", "", "");
      } catch {
        validation = null;
      }
      if (cancelledRef.current) return;

      if (!validation || !validation.valid) {
        patchItem(item.id, {
          status: "error",
          error: validation?.violations[0]?.label ?? "Validation failed",
        });
        return;
      }

      const container = getResource(item.destinationUri);
      if (!isSolidContainer(container)) {
        patchItem(item.id, { status: "error", error: "Destination is not a container" });
        return;
      }
      const storageRoot = storageRootUriRef.current;
      if (!storageRoot) {
        patchItem(item.id, { status: "error", error: translate("fileExplorer.uploadStorageUnknown") });
        return;
      }

      await upload({
        file: item.file,
        title: item.file.name,
        description: "",
        mainContainer: container as SolidContainer,
        catalogUri: catalogUriRef.current,
        profileHasCatalog: profileHasCatalogRef.current,
        storageRootUri: storageRoot,
        withCatalogLock: (section) => catalogMutexRef.current.run(section),
      });
      succeededNamesRef.current.add(collisionKey(item.destinationUri, item.file.name));
      if (!cancelledRef.current) patchItem(item.id, { status: "success" });
    } catch (err) {
      if (cancelledRef.current) return;
      patchItem(item.id, {
        status: "error",
        error: uploadRowError(err, item, translate),
      });
    }
  }, [patchItem, getResource, upload, translate]);

  /**
   * Hands every unclaimed queued item to the pool. Safe to call as often as
   * anything changes: the pool bounds how many actually run, and `inFlightRef`
   * makes a second call a no-op for items already handed over.
   */
  const pump = useCallback(() => {
    for (const item of [...modelRef.current.values()]) {
      if (item.status !== "queued" || inFlightRef.current.has(item.id)) continue;

      // The catalog catches a file kept in an old lower-case container, whose
      // URL the Pod's own create-only write would not see as taken; the claimed
      // set catches a same-named file earlier in this batch, which the catalog
      // does not list yet.
      const key = collisionKey(item.destinationUri, item.file.name);
      const inFolder = findFileInFolder(catalogEntriesRef.current, item.destinationUri, item.file.name);
      if (inFolder || claimedNamesRef.current.has(key)) {
        patchItem(item.id, {
          status: "error",
          error: translate("fileExplorer.uploadDuplicate", {
            name: item.file.name,
            folder: item.destinationLabel,
          }),
        });
        continue;
      }
      claimedNamesRef.current.add(key);

      // Claimed synchronously, before any await, so a second pump in the same
      // tick cannot pick the same item.
      inFlightRef.current.add(item.id);
      void poolRef.current
        .run(() => runItem(item))
        .finally(() => {
          inFlightRef.current.delete(item.id);
          // Release the name only if nothing was written under it, so a retry
          // can proceed. `succeededNamesRef` is consulted rather than the
          // model, because a dismissed row is simply absent from the model and
          // would otherwise be indistinguishable from a failed one, which
          // would free a name whose container exists on the Pod.
          if (!succeededNamesRef.current.has(key)) {
            claimedNamesRef.current.delete(key);
          }
        });
    }
  }, [patchItem, runItem, translate]);

  const enqueueInstant = useCallback((files: File[], destinationUri: string, destinationLabel: string) => {
    if (files.length === 0) return;
    for (const file of files) {
      const id = crypto.randomUUID();
      modelRef.current.set(id, { id, file, destinationUri, destinationLabel, status: "queued" });
    }
    publish();
    pump();
  }, [publish, pump]);

  const dismiss = useCallback((id: string) => {
    modelRef.current.delete(id);
    publish();
  }, [publish]);

  const retry = useCallback((id: string) => {
    // Only rows that finished can be retried; re-queueing a running one would
    // double-start it once the pool frees its slot.
    if (inFlightRef.current.has(id)) return;
    patchItem(id, { status: "queued", error: undefined });
    pump();
  }, [patchItem, pump]);

  const hasActive = useMemo(
    () => items.some((item) => item.status === "queued" || item.status === "uploading"),
    [items]
  );

  return { items, enqueueInstant, dismiss, retry, hasActive };
}
