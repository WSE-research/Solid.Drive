/**
 * @packageDocumentation
 * Provides selection-aware actions for the OneDrive layout, including
 * copy link, download, and delete. Handles confirmation prompts and
 * notifications outside the layout component.
 *
 * A selection's catalog row is data that other apps can write. Download
 * and delete act on what a row names only when the row stands for exactly
 * the selection, as a file or folder of the owner's storage in the app's
 * layout (see `catalogRowTarget`). For any other row, nothing it points
 * to is downloaded, moved, or deleted, and the toast or prompt says why;
 * the delete offers to remove only the row from the catalog instead,
 * where that cannot hide a file of the owner (see `isRemovableRow`). A
 * file row's container is moved only when it holds that one file (see
 * `softDeleteFile`); for a row `<folder>/index.ttl` of a folder that holds
 * more, the delete lists the container first and offers to remove only the
 * row, since nothing else can be done with it; a row that stands for a folder moves the folder,
 * even when the selection came from search, where every hit is shown as
 * a file. A selection without a row is acted on as it is listed.
 */

import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import { useNotifications } from '@/shared/contexts/NotificationContext';
import { useGuardedSoftDelete } from '@/features/file-explorer/hooks/useGuardedSoftDelete';
import { copyToClipboard } from '@/shared/utils/copyToClipboard';
import { forgetDeletedStars } from '@/features/file-explorer/services/forgetDeletedStars';
import { deleteResource } from '@/features/file-explorer/services/deleteResource';
import { softDeleteFile } from '@/features/file-explorer/services/softDeleteFile';
import { softDeleteFolder } from '@/features/file-explorer/services/softDeleteFolder';
import { downloadResource } from '@/features/file-explorer/services/downloadResource';
import { catalogWriteRefusalMessage } from '@/features/file-explorer/services/catalogReadFailure';
import { checkItemRow, containerHoldsOnlyTheFile, isRemovableRow, removeCatalogRow } from '@/infrastructure/solid/catalogRowTarget';
import { notifyCatalogChanged } from '@/shared/hooks/useCatalogVersion';
import type { RowTargetContext, RowTargetProblem } from '@/infrastructure/solid/catalogRowTarget';
import { decodeUriTail } from '@/features/onedrive-layout/formatting';
import type { SelectedResource } from '@/features/onedrive-layout/hooks/useSelectedResource';
import type { CatalogEntry, SharedEntry } from '@/types';

export interface UseOneDriveActionsArgs {
  selected: SelectedResource;
  catalogByContainer: Map<string, CatalogEntry>;
  catalogUri: string | null | undefined;
  solidFetch: typeof fetch;
  onAfterDelete: () => void;
  /** Pod storage root. Required for soft delete; falls back to permanent deletion without it. */
  storageRootUri?: string | null;
  /** The selection's catalog-row payload, built by the caller (`OneDriveLayout`'s `sharedEntry` memo). Only files need this — a folder's soft delete reads its own catalog subtree directly. */
  entry?: SharedEntry | null;
  /** WebID used as the trash catalog entry's publisher. */
  ownerWebId?: string;
}

export interface UseOneDriveActionsReturn {
  /**
   * Why the selection's catalog row stands for nothing of the owner's
   * (see `catalogRowTarget`), or null when it does or there is no row.
   */
  rowRefusal: RowTargetProblem | null;
  /** True when the delete of the selection would remove only its refused row from the catalog. */
  removesRowOnly: boolean;
  handleCopyLink: () => Promise<void>;
  handleDownload: () => Promise<void>;
  /**
   * Moves the selection to the Recycle bin, falling back to permanent
   * deletion when required owner/catalog data isn't available. For a
   * selection whose catalog row stands for nothing of the owner's, it
   * offers to remove only the row from the catalog.
   */
  handleDelete: () => Promise<void>;
}

/**
 * Returns stable handlers for the selection-aware OneDrive actions.
 *
 * @public
 */
export function useOneDriveActions({
  selected,
  catalogByContainer,
  catalogUri,
  solidFetch,
  onAfterDelete,
  storageRootUri,
  entry,
  ownerWebId,
}: UseOneDriveActionsArgs): UseOneDriveActionsReturn {
  const [translate] = useTranslation();
  const styleLabel = useStyleLabel();
  const { showSuccess, showError } = useNotifications();
  const { runGuardedDelete } = useGuardedSoftDelete();

  const rowContext = useMemo<RowTargetContext>(
    () => ({ storageRootUri, webId: ownerWebId, catalogUri }),
    [storageRootUri, ownerWebId, catalogUri],
  );
  const row = selected ? catalogByContainer.get(selected.uri) : undefined;
  const rowCheck = useMemo(() => (selected ? checkItemRow(selected.uri, row, rowContext) : null), [selected, row, rowContext]);
  const rowRefusal = rowCheck?.refusal ?? null;
  const refusalReason = rowRefusal ? translate(`catalogRowTarget.${rowRefusal}`) : null;
  // The row itself may go from the catalog, which is the owner's own list,
  // when removing it cannot take other statements with it. While the
  // storage root is unknown, no row is judged, so none is offered for
  // removal either.
  const removesRowOnly =
    rowRefusal !== null && rowRefusal !== 'storageUnknown' && !!row && !!catalogUri && isRemovableRow(row.uri, rowContext);

  const handleCopyLink = useCallback(async () => {
    if (!selected) return;
    const ok = await copyToClipboard(selected.uri);
    if (ok) {
      showSuccess(
        translate('oneDriveLayout.toast.linkCopied', {
          defaultValue: 'Link to "{{name}}" copied to clipboard',
          name: selected.name,
        }),
      );
    } else {
      showError(
        translate('oneDriveLayout.toast.linkCopyFail', 'Could not copy link'),
      );
    }
  }, [selected, showSuccess, showError, translate]);

  const handleDownload = useCallback(async () => {
    if (!selected || selected.kind !== 'file') return;
    // With a row, only the file's own binary that the row names is downloaded.
    const binaryUri = row ? rowCheck?.binaryUri : (entry?.binaryUri ?? selected.uri);
    if (!binaryUri) {
      // A row of the owner's file that names no binary at all is no foreign
      // row; it only cannot say what to download.
      const namesNoBinary = !refusalReason && rowCheck?.target?.kind === 'file' && !row?.accessURL;
      const reason = refusalReason ?? translate(namesNoBinary ? 'catalogRowTarget.binaryUnknown' : 'catalogRowTarget.notInLayout');
      showError(translate('catalogRowTarget.downloadRefused', { reason }));
      return;
    }
    const fileName = decodeUriTail(binaryUri) || selected.name;
    const result = await downloadResource(binaryUri, fileName, solidFetch);
    if (!result.ok) {
      showError(
        `${translate('oneDriveLayout.toast.downloadFail', 'Download failed')}: ${result.reason}`,
      );
    }
  }, [selected, row, rowCheck, refusalReason, entry, solidFetch, showError, translate]);

  // Confirms, then removes only the selection's row from the catalog.
  const removeRowOnly = useCallback(
    (reason: string) =>
      runGuardedDelete({
        resourceUri: selected!.uri,
        confirmMessage: translate('catalogRowTarget.removeRowConfirm', { reason, name: selected!.name }),
        failedMessage: translate('oneDriveLayout.toast.deleteFail', 'Delete failed'),
        successMessage: translate('catalogRowTarget.removeRowSuccess', { name: selected!.name }),
        onSuccess: onAfterDelete,
        run: async () => {
          // Only the row goes: no tombstone, nothing in the Recycle Bin.
          try {
            await removeCatalogRow(catalogUri!, row!.uri, solidFetch);
          } catch (error) {
            // A catalog that refused the write says why, in words.
            const refusal = catalogWriteRefusalMessage(error, translate);
            if (refusal) return { ok: false, reason: refusal };
            throw error;
          }
          notifyCatalogChanged(catalogUri!);
          return { ok: true };
        },
      }),
    [runGuardedDelete, selected, row, catalogUri, solidFetch, translate, onAfterDelete],
  );

  const handleDelete = useCallback(async () => {
    if (!selected) return;

    // A row that stands for nothing of the owner's: nothing it points to is
    // touched, and at most the row is removed from the catalog.
    if (refusalReason !== null) {
      if (!removesRowOnly) {
        showError(translate('catalogRowTarget.deleteRefused', { reason: refusalReason }));
        return;
      }
      return removeRowOnly(refusalReason);
    }

    // Soft-deletes when the owner and catalog data are available, otherwise
    // falls back to a permanent delete. A file also needs its own catalog
    // row (`entry`) and a container of its own, which holds the binary and
    // its `index.ttl`; a plain file that another app put straight into a
    // folder has neither, so it is deleted for good after the matching
    // confirmation. A folder gets what it needs from its catalog subtree.
    const isFileContainer = selected.uri.endsWith('/');
    // Search shows every hit as a file; a row that stands for a folder is one.
    const isFolder = selected.kind === 'folder' || rowCheck?.target?.kind === 'folder';
    const canSoftDeleteFile = !isFolder && isFileContainer && !!storageRootUri && !!entry && !!catalogUri && !!ownerWebId;
    const canSoftDeleteFolder = isFolder && !!storageRootUri && !!catalogUri && !!ownerWebId;
    const canSoftDelete = canSoftDeleteFile || canSoftDeleteFolder;

    // A file row `<folder>/index.ttl` names the folder, whatever it holds.
    // For a folder with more than one file the move would be refused, and
    // the row could neither be removed nor acted on: it is offered for
    // removal on its own, and what the folder holds stays as it is. A
    // container that cannot be listed is left to the delete, which
    // checks it again.
    const fileTarget = rowCheck?.target?.kind === 'file' ? rowCheck.target : null;
    if (canSoftDeleteFile && fileTarget && row) {
      const holdsOneFile = await containerHoldsOnlyTheFile(fileTarget, solidFetch).catch(() => true);
      if (!holdsOneFile) return removeRowOnly(translate('catalogRowTarget.notOneFile'));
    }

    return runGuardedDelete({
      resourceUri: selected.uri,
      confirmMessage: canSoftDelete
        ? styleLabel('oneDriveLayout.toast.deleteConfirm', {
            defaultValue: 'Move "{{name}}" to the Recycle bin?',
            name: selected.name,
          })
        : translate('oneDriveLayout.toast.deleteConfirmPermanent', {
            defaultValue: 'Delete "{{name}}"? This cannot be undone.',
            name: selected.name,
          }),
      failedMessage: translate('oneDriveLayout.toast.deleteFail', 'Delete failed'),
      successMessage: canSoftDelete
        ? styleLabel('oneDriveLayout.toast.deleteSuccess', {
            defaultValue: '"{{name}}" moved to the Recycle bin',
            name: selected.name,
          })
        : translate('oneDriveLayout.toast.deleteSuccessPermanent', {
            defaultValue: '"{{name}}" deleted',
            name: selected.name,
          }),
      onSuccess: onAfterDelete,
      run: () => {
        if (canSoftDeleteFile) {
          return softDeleteFile({
            containerUri: selected.uri,
            storageRootUri: storageRootUri!,
            catalogUri: catalogUri!,
            entry: entry!,
            catalogRow: row,
            ownerWebId: ownerWebId!,
            fetch: solidFetch,
          });
        }
        if (canSoftDeleteFolder) {
          return softDeleteFolder({
            containerUri: selected.uri,
            storageRootUri: storageRootUri!,
            catalogUri: catalogUri!,
            ownerWebId: ownerWebId!,
            fetch: solidFetch,
          });
        }
        return deleteResource({
          containerUri: selected.uri,
          metadataUri: isFolder ? selected.uri : catalogByContainer.get(selected.uri)?.uri,
          catalogUri: catalogUri ?? undefined,
          fetch: solidFetch,
          protect: { storageRootUri, webId: ownerWebId, catalogUri },
          // A file row stands for one file; a folder that only looks like one is not deleted for good as a file.
          singleFileOnly: !isFolder,
        }).then(async (result) => {
          // Deleted for good: so are its stars, and those of what was inside it.
          if (result.ok) await forgetDeletedStars(storageRootUri, selected.uri, solidFetch);
          return result;
        });
      },
    });
  }, [
    runGuardedDelete,
    selected,
    row,
    rowCheck,
    refusalReason,
    removesRowOnly,
    removeRowOnly,
    showError,
    catalogUri,
    storageRootUri,
    entry,
    ownerWebId,
    catalogByContainer,
    solidFetch,
    translate,
    styleLabel,
    onAfterDelete,
  ]);

  return { rowRefusal, removesRowOnly, handleCopyLink, handleDownload, handleDelete };
}
