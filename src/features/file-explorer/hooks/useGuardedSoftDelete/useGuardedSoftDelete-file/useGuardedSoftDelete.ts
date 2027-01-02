/**
 * @packageDocumentation
 * Shared confirm-then-delete flow for anything that soft-deletes a file
 * with a hard-delete fallback: a re-entrancy guard, the confirm prompt,
 * running the delete, and reporting the result. Previously duplicated
 * almost verbatim between `FileCard` and `useOneDriveActions`.
 */

import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useNotifications } from "@/shared/contexts/NotificationContext";
import { deleteProtectionKindOfReason } from "@/features/file-explorer/services/deleteProtection";
import { HOLDS_MORE_THAN_ONE_FILE, RECYCLE_BIN_UNAVAILABLE, TRASH_NOT_RECYCLE_BIN } from "@/features/file-explorer/services/resourceBoundaries";
import { catalogReadFailureOfReason } from "@/features/file-explorer/services/catalogReadFailure";
import { CATALOG_ENTRY_NOT_REMOVED } from "@/features/file-explorer/services/deleteResource";
import { FILE_CHANGED_DURING_DELETE } from "@/features/file-explorer/services/softDeleteFile";
import { FOLDER_CHANGED_DURING_DELETE, FOLDER_CHANGED_WHILE_MOVED } from "@/features/file-explorer/services/softDeleteFolder";
import { rowTargetProblemOfReason } from "@/infrastructure/solid/catalogRowTarget";

/**
 * Translation keys of the reasons a move to the Recycle Bin gives when
 * another client changed the item meanwhile.
 */
const CHANGED_BY_OTHERS_KEYS: ReadonlyMap<string, string> = new Map([
  [FILE_CHANGED_DURING_DELETE, "fileExplorer.deleteChangedByOthers.file"],
  [FOLDER_CHANGED_DURING_DELETE, "fileExplorer.deleteChangedByOthers.folder"],
  [FOLDER_CHANGED_WHILE_MOVED, "fileExplorer.deleteChangedByOthers.folderWhileMoved"],
]);

/**
 * Result shape both {@link deleteResource} and {@link softDeleteFile}
 * already return, so either can be passed straight through as `run`.
 */
export type GuardedDeleteResult = { ok: true } | { ok: false; reason: string };

/**
 * Arguments for {@link useGuardedSoftDelete}'s `runGuardedDelete`.
 *
 * @public
 */
export interface RunGuardedDeleteArgs {
  /** URI of the resource being deleted, guarding re-entrancy per resource rather than globally. */
  resourceUri: string;
  /** Confirm-dialog message, already resolved for whichever branch will run. */
  confirmMessage: string;
  /** Prefix shown before the failure reason, e.g. "Delete failed". */
  failedMessage: string;
  /** Success toast message. Omitted entirely when there's nothing to say beyond the UI updating. */
  successMessage?: string;
  /** Runs once, after a successful delete and its toast (if any). */
  onSuccess?: () => void;
  /** The delete itself — soft-delete, hard-delete, whichever the caller already decided on. */
  run: () => Promise<GuardedDeleteResult>;
}

/**
 * Return shape of {@link useGuardedSoftDelete}.
 *
 * @public
 */
export interface UseGuardedSoftDeleteReturn {
  runGuardedDelete: (args: RunGuardedDeleteArgs) => Promise<void>;
}

/**
 * Guards a delete behind a per-resource in-flight lock, confirms with the
 * user, runs the caller-supplied delete, and reports the outcome as a
 * toast.
 *
 * The lock is keyed by `resourceUri` and set synchronously, before the
 * confirm await, so a second click landing on the *same* resource while
 * its confirm dialog (or delete) is still in flight is a no-op instead of
 * opening a second dialog or firing a second delete on it. Deleting a
 * different resource is unaffected — its own key is free even while
 * another delete is still finishing up in the background. A thrown or
 * rejected `run()` is reported the same way as an `{ ok: false }` result,
 * so a delete never fails silently.
 *
 * When a service refuses to delete something the Pod or the app needs
 * (see `deleteProtection`), refuses a catalog row that stands for no file
 * or folder of the owner (see `catalogRowTarget`; the toast names the
 * reason), refuses to delete for good a folder that
 * only looks like a file (`HOLDS_MORE_THAN_ONE_FILE`), did not move anything
 * because `trash/` is not the Recycle Bin (`TRASH_NOT_RECYCLE_BIN`) or
 * could not be read or created (`RECYCLE_BIN_UNAVAILABLE`), or did not move a
 * folder because the catalog could not be read completely (see
 * `catalogReadFailure`), the toast is the translated explanation of that
 * refusal instead of `failedMessage` with the service's reason. The same
 * holds for a delete that removed the item but not its catalog row
 * (`CATALOG_ENTRY_NOT_REMOVED`): it is no success, so `onSuccess` does
 * not run, and the toast says that the item is still listed and that
 * deleting it again removes the entry. And it holds for a move that
 * another client's change stopped (`FILE_CHANGED_DURING_DELETE`,
 * `FOLDER_CHANGED_DURING_DELETE`, `FOLDER_CHANGED_WHILE_MOVED`): the
 * toast says what was kept.
 *
 * @public
 */
export function useGuardedSoftDelete(): UseGuardedSoftDeleteReturn {
  const [translate] = useTranslation();
  const { confirm, showSuccess, showError } = useNotifications();
  const deletingUris = useRef(new Set<string>());

  const runGuardedDelete = useCallback(
    async ({ resourceUri, confirmMessage, failedMessage, successMessage, onSuccess, run }: RunGuardedDeleteArgs) => {
      if (deletingUris.current.has(resourceUri)) return;
      deletingUris.current.add(resourceUri);

      try {
        const confirmed = await confirm(confirmMessage);
        if (!confirmed) return;

        const result = await run();
        if (!result.ok) {
          const protection = deleteProtectionKindOfReason(result.reason);
          const catalogFailure = catalogReadFailureOfReason(result.reason);
          const changedByOthers = CHANGED_BY_OTHERS_KEYS.get(result.reason);
          const rowProblem = rowTargetProblemOfReason(result.reason);
          if (protection) {
            showError(translate(`fileExplorer.deleteProtected.${protection}`));
          } else if (rowProblem) {
            showError(translate("catalogRowTarget.deleteRefused", { reason: translate(`catalogRowTarget.${rowProblem}`) }));
          } else if (catalogFailure) {
            showError(translate(`fileExplorer.deleteCatalogNotRead.${catalogFailure}`));
          } else if (result.reason === HOLDS_MORE_THAN_ONE_FILE) {
            showError(translate("fileExplorer.deleteHoldsMoreThanOneFile"));
          } else if (result.reason === TRASH_NOT_RECYCLE_BIN) {
            showError(translate("fileExplorer.deleteTrashNotRecycleBin"));
          } else if (result.reason === RECYCLE_BIN_UNAVAILABLE) {
            showError(translate("fileExplorer.deleteRecycleBinUnavailable"));
          } else if (result.reason === CATALOG_ENTRY_NOT_REMOVED) {
            showError(translate("fileExplorer.deleteCatalogEntryLeft"));
          } else if (changedByOthers) {
            showError(translate(changedByOthers));
          } else {
            showError(`${failedMessage}: ${result.reason}`);
          }
          return;
        }
        if (successMessage) showSuccess(successMessage);
        onSuccess?.();
      } catch (error) {
        showError(`${failedMessage}: ${error instanceof Error ? error.message : "Unknown error"}`);
      } finally {
        deletingUris.current.delete(resourceUri);
      }
    },
    [confirm, showSuccess, showError, translate],
  );

  return { runGuardedDelete };
}
