/**
 * Shared view. Owns the active tab, the row selection, the open folder,
 * and the preview dialog state, then composes the toolbar (or its
 * selection variant) with the body and the dialog.
 *
 * @packageDocumentation
 */

import { useCallback, useState } from 'react';
import type { FunctionComponent } from 'react';
import { useSolidAuth } from '@ldo/solid-react';
import { useTranslation } from 'react-i18next';
import { useContacts } from '@/features/file-explorer/hooks/useContacts';
import { useSharedFilters } from '@/features/onedrive-layout/hooks/useSharedFilters';
import { useSharedFolderParam } from '@/features/onedrive-layout/hooks/useViewParam';
import { useNotifications } from '@/shared/contexts/NotificationContext';
import { notifySharedCatalogsChanged } from '@/shared/hooks/useSharedCatalogVersion';
import { downloadResource } from '@/features/file-explorer/services/downloadResource';
import { FilePreviewDialog } from '@/features/onedrive-layout/components/FilePreviewDialog';
import { containerUriFromCatalogUri } from '@/features/onedrive-layout/formatting';
import { SharedToolbar, type SharedTabId } from './SharedToolbar';
import { SharedSelectionToolbar } from './SharedSelectionToolbar';
import { SharedBody } from './SharedBody';
import { useObservedSharedTypes } from './useObservedSharedTypes';
import { useSharedSelection, type SharedSelection } from './useSharedSelection';
import { isSameAddress, type SharedFolderCrumb } from './sharedFolders';

/**
 * Props for {@link SharedView}.
 *
 * @public
 */
export interface SharedViewProps {
  /** Opens a folder of the user's own in My Files: a folder of the By-you list. */
  onOpenOwnFolder?: (folderUri: string) => void;
}

/**
 * The Shared view.
 *
 * @remarks
 * A folder a contact shares opens in the view itself (`?shared-folder=`),
 * listing the rows directly in it, with the path to it above the table.
 * A folder of the By-you list is the user's own and opens in My Files. A
 * folder is not shown in the preview and not downloaded.
 *
 * @public
 */
export const SharedView: FunctionComponent<SharedViewProps> = ({ onOpenOwnFolder }) => {
  const [translate] = useTranslation();
  const { session, fetch: solidFetch } = useSolidAuth();
  const contacts = useContacts();
  const filters = useSharedFilters();
  const { chips, report, reset } = useObservedSharedTypes();
  const { showError } = useNotifications();
  const [tab, setTab] = useState<SharedTabId>('with-you');
  const { selected, select: handleSelect, clear: clearSelection } = useSharedSelection();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [sharedFolder, setSharedFolder] = useSharedFolderParam();
  const [trail, setTrail] = useState<{ folderUri: string; crumbs: SharedFolderCrumb[] } | null>(null);
  // Only the With-you list holds folders of contacts.
  const folderUri = tab === 'with-you' ? (sharedFolder ?? undefined) : undefined;

  const ownerWebId = session.webId ?? '';
  const otherContacts = contacts.filter((webId: string) => webId !== ownerWebId);

  const handleTabChange = useCallback(
    (next: SharedTabId) => {
      // Either tab opens at its top, also the one already active.
      setSharedFolder(null);
      setTab((current) => {
        if (current === next) return current;
        filters.resetClasses();
        reset();
        notifySharedCatalogsChanged();
        return next;
      });
    },
    [filters, reset, setSharedFolder],
  );

  // The type chips follow the rows listed, so a type picked for one folder
  // is let go when another is opened.
  const navigateFolder = useCallback(
    (next: string | null) => {
      clearSelection();
      filters.resetClasses();
      setSharedFolder(next);
    },
    [clearSelection, filters, setSharedFolder],
  );

  const openFolder = useCallback(
    (selection: SharedSelection) => {
      if (!selection.folderUri) return;
      if (tab === 'by-you') {
        clearSelection();
        onOpenOwnFolder?.(selection.folderUri);
        return;
      }
      navigateFolder(selection.folderUri);
    },
    [tab, clearSelection, onOpenOwnFolder, navigateFolder],
  );

  const reportTrail = useCallback((reportedFolderUri: string, crumbs: SharedFolderCrumb[]) => {
    setTrail({ folderUri: reportedFolderUri, crumbs });
  }, []);
  const folderTrail = folderUri && trail && isSameAddress(trail.folderUri, folderUri) ? trail.crumbs : [];

  const handleOpen = useCallback(() => {
    if (!selected) return;
    if (selected.folderUri) {
      openFolder(selected);
      return;
    }
    setPreviewOpen(true);
  }, [selected, openFolder]);

  const handleDownload = useCallback(async () => {
    if (!selected || selected.folderUri) return;
    const result = await downloadResource(
      selected.binaryUri,
      selected.title,
      solidFetch,
    );
    if (!result.ok) {
      showError(
        `${translate('oneDriveLayout.toast.downloadFail', 'Download failed')}: ${result.reason}`,
      );
    }
  }, [selected, solidFetch, showError, translate]);

  return (
    <>
      {selected ? (
        <SharedSelectionToolbar
          count={1}
          onOpen={handleOpen}
          onDownload={handleDownload}
          onClear={clearSelection}
          starUri={containerUriFromCatalogUri(selected.entryUri)}
          starName={selected.title}
          canDownload={!selected.folderUri}
        />
      ) : (
        <SharedToolbar
          tab={tab}
          onTabChange={handleTabChange}
          chips={chips}
          filters={filters}
        />
      )}
      <SharedBody
        tab={tab}
        contacts={otherContacts}
        viewerWebId={ownerWebId}
        filters={filters}
        chips={chips}
        onObserve={report}
        selectedEntryUri={selected?.entryUri}
        onSelect={handleSelect}
        folderUri={folderUri}
        folderTrail={folderTrail}
        onNavigateFolder={navigateFolder}
        onOpenFolder={openFolder}
        onFolderTrail={reportTrail}
      />
      {selected && !selected.folderUri && (
        <FilePreviewDialog
          open={previewOpen}
          onOpenChange={setPreviewOpen}
          binaryUri={selected.binaryUri}
          title={selected.title}
          mediaType={selected.mediaType}
          solidFetch={solidFetch}
          onDownload={handleDownload}
        />
      )}
    </>
  );
};
