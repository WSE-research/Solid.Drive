/**
 * @packageDocumentation
 * Recycle bin view for the OneDrive layout. Lists soft-deleted files via
 * {@link useTrashEntries} and owns the restore, purge, and empty-trash
 * confirm prompts and toasts, mirroring {@link useOneDriveActions}'s
 * delete wiring.
 *
 * "Empty recycle bin" purges every entry using the same per-item `purge`
 * the table's own row action already uses, just behind one confirm that
 * covers all of them.
 */

import { useCallback, useState } from 'react';
import type { FunctionComponent } from 'react';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import { useDriveInitialization } from '@/features/file-explorer/hooks/useDriveInitialization';
import { useTrashEntries, type TrashEntry } from '@/features/file-explorer/hooks/useTrashEntries';
import { useNotifications } from '@/shared/contexts/NotificationContext';
import { PurgeIcon } from '@/features/onedrive-layout/icons';
import { RestoreConflictDialog } from '@/features/onedrive-layout/components/RestoreConflictDialog';
import type {
  RestoreConflict,
  RestoreFailureNotes,
  RestoreResolution,
  RestoreTrashedFileResult,
} from '@/features/file-explorer/services/restoreTrashedFile';
import type { RestoreTrashedFolderResult } from '@/features/file-explorer/services/restoreTrashedFolder';
import { NOT_A_TRASH_ENTRY } from '@/features/file-explorer/services/resourceBoundaries';
import { containerUriFromCatalogUri, safeDecodeUriTail } from '@/features/onedrive-layout/formatting';
import { CATALOG_ENTRY_NOT_REMOVED } from '@/features/file-explorer/services/deleteResource';
import { CatalogProblemNotice } from '@/features/file-explorer/components/CatalogProblemNotice';
import { TrashTable } from './TrashTable';

/** How many items a toast names before it cuts the list short. */
const MAX_NAMED_ITEMS = 3;

/**
 * The names of the restored items whose access rule was not written back,
 * the first few of them, for a toast. A file's description document and
 * its binary count as the file.
 *
 * @internal
 */
function namesOfItems(uris: readonly string[]): string {
  const names = [...new Set(uris.map((uri) => safeDecodeUriTail(containerUriFromCatalogUri(uri))))];
  const shown = names.slice(0, MAX_NAMED_ITEMS).join(', ');
  return names.length > MAX_NAMED_ITEMS ? `${shown}, …` : shown;
}

/**
 * Props of {@link TrashView}.
 *
 * @public
 */
export interface TrashViewProps {
  /** The signed-in user's catalog, where a restore puts its catalog rows; `undefined` while it's still resolving. */
  catalogUri?: string;
}

/**
 * Renders the Recycle bin view body.
 *
 * @public
 */
export const TrashView: FunctionComponent<TrashViewProps> = ({ catalogUri }) => {
  const translate = useStyleLabel();
  const { storageRootUri } = useDriveInitialization();
  const { entries, loading, error, catalogProblem, trashCatalogUri, restore, purge } = useTrashEntries(storageRootUri, catalogUri);
  const { showSuccess, showError, confirm } = useNotifications();
  const [busyContainerUri, setBusyContainerUri] = useState<string | undefined>(undefined);
  const [emptying, setEmptying] = useState(false);
  const [conflict, setConflict] = useState<{ item: TrashEntry; conflict: RestoreConflict } | null>(null);
  const [resolvingConflict, setResolvingConflict] = useState(false);

  /**
   * What a failed restore also changed: a "replace" that moved all or part
   * of the item in the way, and restored items that the rollback could
   * not remove. Shown for "occupied" too, which can follow either.
   */
  const reportFailureNotes = useCallback(
    (result: RestoreFailureNotes): boolean => {
      const notes: string[] = [];
      if (result.occupantPartlyMovedToTrash) {
        notes.push(
          translate(
            'oneDriveLayout.trashView.toast.restoreFailAfterPartialReplace',
            'Restore failed: the item that was in the way could only partly be moved to the Recycle Bin, because someone else changed it meanwhile or a step failed. What was not moved is still in place, and the Recycle Bin holds a copy of the whole item as it was.',
          ),
        );
      } else if (result.occupantMovedToTrash) {
        notes.push(
          translate(
            'oneDriveLayout.trashView.toast.restoreFailAfterReplace',
            'Restore failed, but the file that was in the way is now in the Recycle Bin',
          ),
        );
      }
      if (result.restoredCopiesLeft) {
        notes.push(
          translate(
            'oneDriveLayout.trashView.toast.restoredCopiesLeft',
            'Restore failed, and some restored items were left at the original location, because someone else wrote there at the same time or a step failed. Check that folder; the Recycle Bin still holds the complete copy.',
          ),
        );
      }
      notes.forEach((note) => showError(note));
      return notes.length > 0;
    },
    [showError, translate],
  );

  const reportRestoreOutcome = useCallback(
    (item: TrashEntry, result: RestoreTrashedFileResult | RestoreTrashedFolderResult) => {
      if (result.ok) {
        showSuccess(
          result.restoredBesideReservedPlace
            ? translate('oneDriveLayout.trashView.toast.restoredBesideReservedPlace', {
                defaultValue: '"{{name}}" restored next to its old place, because your Pod or Solid.Drive uses that place',
                name: item.entry.title,
              })
            : translate('oneDriveLayout.trashView.toast.restoreSuccess', {
                defaultValue: '"{{name}}" restored',
                name: item.entry.title,
              }),
        );
        const accessRulesNotRestored = 'accessRulesNotRestored' in result ? result.accessRulesNotRestored ?? [] : [];
        if (accessRulesNotRestored.length > 0) {
          showError(
            translate('oneDriveLayout.trashView.toast.accessRulesNotRestored', {
              defaultValue:
                'Restored, but the sharing settings of these items could not be restored, so only you have access to them now: {{names}}. Share them again if others need them.',
              names: namesOfItems(accessRulesNotRestored),
            }),
          );
        } else if (!result.aclRestored && item.tombstone?.hasAclSnapshot) {
          showError(
            translate(
              'oneDriveLayout.trashView.toast.aclNotRestored',
              'Restored, but its sharing settings could not be restored, so only you have access to it now. Share it again if others need it.',
            ),
          );
        }
        if ('catalogSnapshotDamaged' in result && result.catalogSnapshotDamaged) {
          showError(
            translate(
              'oneDriveLayout.trashView.toast.catalogSnapshotDamaged',
              'Restored, but part of the saved details of the files in it could not be read: some files are back without their titles and descriptions.',
            ),
          );
        }
        if ('catalogSnapshotNotACatalog' in result && result.catalogSnapshotNotACatalog) {
          showError(
            translate(
              'oneDriveLayout.trashView.toast.catalogSnapshotNotACatalog',
              'Restored, but the saved details of the files in it are not a catalog that Solid.Drive can read: the files are back without their titles and descriptions.',
            ),
          );
        }
        return;
      }
      if (result.reason === 'occupied') return;
      if (reportFailureNotes(result)) return;
      if (result.targetProblem) {
        showError(translate(`oneDriveLayout.trashView.toast.restoreRefused.${result.targetProblem}`));
        return;
      }
      showError(translate('oneDriveLayout.trashView.toast.restoreFail', 'Restore failed'));
    },
    [showSuccess, showError, translate, reportFailureNotes],
  );

  const handleRestore = useCallback(
    async (item: TrashEntry) => {
      setBusyContainerUri(item.containerUri);
      let result: RestoreTrashedFileResult | RestoreTrashedFolderResult;
      try {
        result = await restore(item);
      } catch {
        showError(translate('oneDriveLayout.trashView.toast.restoreFail', 'Restore failed'));
        return;
      } finally {
        setBusyContainerUri(undefined);
      }

      if (!result.ok && result.reason === 'occupied') {
        setConflict({ item, conflict: result.conflict });
        reportFailureNotes(result);
        return;
      }
      reportRestoreOutcome(item, result);
    },
    [restore, reportRestoreOutcome, reportFailureNotes, showError, translate],
  );

  const handleResolveConflict = useCallback(
    async (resolution: RestoreResolution) => {
      if (!conflict) return;
      const { item } = conflict;
      setResolvingConflict(true);
      try {
        const result = await restore(item, resolution);
        if (!result.ok && result.reason === 'occupied') {
          // Another client took the place after the check: ask again, with what is there now.
          setConflict({ item, conflict: result.conflict });
          reportFailureNotes(result);
          return;
        }
        setConflict(null);
        reportRestoreOutcome(item, result);
      } catch {
        setConflict(null);
        showError(translate('oneDriveLayout.trashView.toast.restoreFail', 'Restore failed'));
      } finally {
        setResolvingConflict(false);
      }
    },
    [conflict, restore, reportRestoreOutcome, reportFailureNotes, showError, translate],
  );

  const handleCancelConflict = useCallback(() => setConflict(null), []);

  const handlePurge = useCallback(
    async (item: TrashEntry) => {
      const confirmed = await confirm(
        translate('oneDriveLayout.trashView.confirm.purge', {
          defaultValue: 'Permanently delete "{{name}}"? This cannot be undone.',
          name: item.entry.title,
        }),
      );
      if (!confirmed) return;

      setBusyContainerUri(item.containerUri);
      const result = await purge(item).finally(() => setBusyContainerUri(undefined));

      if (result.ok) {
        showSuccess(
          translate('oneDriveLayout.trashView.toast.purgeSuccess', {
            defaultValue: '"{{name}}" permanently deleted',
            name: item.entry.title,
          }),
        );
        return;
      }

      // A row of the trash catalog that names something outside the
      // Recycle bin is not deleted, and an item whose row could not be
      // removed is still listed; say so in the user's language.
      if (result.reason === NOT_A_TRASH_ENTRY) {
        showError(
          translate(
            'oneDriveLayout.trashView.toast.notATrashEntry',
            'This is not an item of the Recycle bin, so it was left alone.',
          ),
        );
      } else if (result.reason === CATALOG_ENTRY_NOT_REMOVED) {
        showError(translate('fileExplorer.deleteCatalogEntryLeft'));
      } else {
        showError(`${translate('oneDriveLayout.trashView.toast.purgeFail', 'Delete failed')}: ${result.reason}`);
      }
    },
    [confirm, purge, showSuccess, showError, translate],
  );

  const handleEmptyTrash = useCallback(async () => {
    if (entries.length === 0) return;

    const confirmed = await confirm(
      translate('oneDriveLayout.trashView.confirm.emptyTrash', {
        defaultValue: 'Permanently delete all {{count}} items in the Recycle bin? This cannot be undone.',
        count: entries.length,
      }),
    );
    if (!confirmed) return;

    setEmptying(true);
    const results = [];
    try {
      for (const item of entries) {
        results.push(await purge(item));
      }
    } finally {
      setEmptying(false);
    }

    const failedCount = results.filter((result) => !result.ok).length;
    if (failedCount === 0) {
      showSuccess(translate('oneDriveLayout.trashView.toast.emptyTrashSuccess', 'Recycle bin emptied'));
      return;
    }
    showError(
      translate('oneDriveLayout.trashView.toast.emptyTrashPartialFail', {
        defaultValue: '{{count}} items could not be deleted',
        count: failedCount,
      }),
    );
  }, [entries, purge, confirm, showSuccess, showError, translate]);

  // Show recovered entries even when the trash catalog only parsed partially.
  const body = loading ? (
    <p className="odl-trash-loading">{translate('oneDriveLayout.trashView.loading', 'Loading…')}</p>
  ) : error && entries.length === 0 ? (
    <p className="odl-trash-error">
      {translate('oneDriveLayout.trashView.loadError', 'Could not load the Recycle bin')}
    </p>
  ) : (
    <>
      {error && (
        <p className="odl-trash-warning">
          {translate(
            'oneDriveLayout.trashView.loadPartialError',
            "Some items couldn't be loaded. Refresh to try again.",
          )}
        </p>
      )}
      <TrashTable
        entries={entries}
        busyContainerUri={busyContainerUri}
        onRestore={handleRestore}
        onPurge={handlePurge}
      />
    </>
  );

  return (
    <>
      <onedrive-view data-view-id="trash">
        <trash-header>
          <p className="odl-trash-retention-note">
            {translate(
              'oneDriveLayout.trashView.retentionNote',
              'Items are permanently deleted after 30 days.',
            )}
          </p>
          {entries.length > 0 && (
            <button
              type="button"
              className="odl-trash-empty-button"
              disabled={emptying}
              onClick={handleEmptyTrash}
            >
              <PurgeIcon aria-hidden focusable={false} />
              <span>{translate('oneDriveLayout.trashView.action.emptyTrash', 'Empty recycle bin')}</span>
            </button>
          )}
        </trash-header>
        <CatalogProblemNotice problem={catalogProblem} catalogUri={trashCatalogUri} scope="trash" />
        {body}
      </onedrive-view>
      {conflict && (
        <RestoreConflictDialog
          open
          itemTitle={conflict.item.entry.title}
          conflict={conflict.conflict}
          isResolving={resolvingConflict}
          onResolve={handleResolveConflict}
          onCancel={handleCancelConflict}
        />
      )}
    </>
  );
};
