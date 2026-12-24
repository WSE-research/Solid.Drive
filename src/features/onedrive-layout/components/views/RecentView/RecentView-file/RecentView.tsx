/**
 * Home / Recent view for the OneDrive inspired layout.
 *
 * Sorts the user's catalog by `modified` desc and shows the 10 most
 * recent in a flat Name / Opened / Owner table. The toolbar carries
 * type chips and a person/name filter. Clicking a row opens it in the
 * shared {@link FilePreviewDialog}.
 *
 * A row is opened and downloaded only when it stands for a file of the
 * owner's storage in the app's layout, and only through the file's own
 * binary that the row names (see `catalogRowTarget`). For any other row,
 * a toast says why, and nothing is read.
 *
 * @packageDocumentation
 */

import { useCallback, useState } from 'react';
import type { FunctionComponent } from 'react';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import { useSolidAuth } from '@ldo/solid-react';
import { useProfileFacts } from '@/shared/hooks/useProfileFacts';
import { resolveCatalogUri } from '@/infrastructure/solid/catalog';
import { resolveCatalogRowTarget, rowBinaryUri } from '@/infrastructure/solid/catalogRowTarget';
import { useDriveInitialization } from '@/features/file-explorer/hooks/useDriveInitialization';
import { useCatalog } from '@/features/file-explorer/hooks/useCatalog';
import { getProfileDisplayName } from '@/shared/utils/getProfileDisplayName';
import { useNotifications } from '@/shared/contexts/NotificationContext';
import { downloadResource } from '@/features/file-explorer/services/downloadResource';
import { FilePreviewDialog } from '@/features/onedrive-layout/components/FilePreviewDialog';
import {
  TypeFilterChips,
  TypeFilterChipsDropdown,
} from '@/features/onedrive-layout/components/filters/TypeFilterChips';
import { PersonNameFilter } from '@/features/onedrive-layout/components/filters/PersonNameFilter';
import { useRecentFilters } from '@/features/onedrive-layout/hooks/useRecentFilters';
import { safeDecodeUriTail } from '@/features/onedrive-layout/formatting';
import type { CatalogEntry } from '@/types';
import { RecentFilesTable } from './RecentFilesTable';

/**
 * Renders the Home / Recent view body.
 *
 * @public
 */
export const RecentView: FunctionComponent = () => {
  const translate = useStyleLabel();
  const { session, fetch: solidFetch } = useSolidAuth();
  const { storageRootUri } = useDriveInitialization();
  const profile = useProfileFacts(session.webId);
  const catalogUri = resolveCatalogUri(profile, storageRootUri);
  const { entries: catalogEntries, loading } = useCatalog(catalogUri);
  const { showError } = useNotifications();
  const [previewEntry, setPreviewEntry] = useState<{ entry: CatalogEntry; binaryUri: string } | null>(null);

  const ownerWebId = session.webId ?? '';
  const ownerName = getProfileDisplayName(profile, ownerWebId);

  const handlePreviewOpenChange = useCallback((open: boolean) => {
    if (!open) setPreviewEntry(null);
  }, []);

  const handleOpen = useCallback(
    (entry: CatalogEntry) => {
      const result = resolveCatalogRowTarget(entry.uri, { storageRootUri, webId: session.webId, catalogUri });
      const binaryUri = result.ok ? rowBinaryUri(result.target, entry.accessURL) : undefined;
      if (!binaryUri) {
        // A file row of the owner that names no binary at all is no foreign row.
        const namesNoBinary = result.ok && result.target.kind === 'file' && !entry.accessURL;
        const problem = result.ok ? (namesNoBinary ? 'binaryUnknown' : 'notInLayout') : result.problem;
        showError(translate('catalogRowTarget.openRefused', { reason: translate(`catalogRowTarget.${problem}`) }));
        return;
      }
      setPreviewEntry({ entry, binaryUri });
    },
    [storageRootUri, session.webId, catalogUri, showError, translate],
  );

  const handleDownload = useCallback(async () => {
    if (!previewEntry) return;
    const { entry, binaryUri } = previewEntry;
    const result = await downloadResource(binaryUri, entry.title, solidFetch);
    if (!result.ok) {
      showError(
        `${translate('oneDriveLayout.toast.downloadFail', 'Download failed')}: ${result.reason}`,
      );
    }
  }, [previewEntry, solidFetch, showError, translate]);

  const {
    chips,
    selectedChips,
    query,
    visibleEntries,
    setQuery,
    toggleChip,
    resetChips,
  } = useRecentFilters({ catalogEntries, ownerName });

  // Only show the spinner on the first, empty load. A background
  // revalidation flips `loading` again but keeps entries around (see useCatalog).
  if (loading && catalogEntries.length === 0) {
    return (
      <onedrive-view data-view-id="recent">
        <div className="spinner" />
        <span>
          {translate('oneDriveLayout.recentView.loading', 'Loading recent files…')}
        </span>
      </onedrive-view>
    );
  }

  return (
    <onedrive-view data-view-id="recent">
      <recent-toolbar>
        <h2 className="odl-recent__heading">
          {translate('oneDriveLayout.recentView.heading', 'Recent')}
        </h2>

        <recent-toolbar-chips className="odl-shared-toolbar__chips--inline">
          <TypeFilterChips
            chips={chips}
            selected={selectedChips}
            onToggle={toggleChip}
            onReset={resetChips}
          />
        </recent-toolbar-chips>
        <recent-toolbar-chips className="odl-shared-toolbar__chips--collapsed">
          <TypeFilterChipsDropdown
            chips={chips}
            selected={selectedChips}
            onToggle={toggleChip}
            onReset={resetChips}
          />
        </recent-toolbar-chips>

        <recent-toolbar-search>
          <PersonNameFilter value={query} onChange={setQuery} />
        </recent-toolbar-search>
      </recent-toolbar>

      <RecentFilesTable
        entries={visibleEntries}
        ownerName={ownerName}
        onOpen={handleOpen}
      />

      {previewEntry && (
        <FilePreviewDialog
          open
          onOpenChange={handlePreviewOpenChange}
          binaryUri={previewEntry.binaryUri}
          title={previewEntry.entry.title || safeDecodeUriTail(previewEntry.entry.uri)}
          mediaType={previewEntry.entry.mediaType}
          solidFetch={solidFetch}
          onDownload={handleDownload}
        />
      )}
    </onedrive-view>
  );
};
