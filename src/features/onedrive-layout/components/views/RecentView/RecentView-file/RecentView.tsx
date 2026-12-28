/**
 * Home / Recent view for the OneDrive inspired layout.
 *
 * Sorts the user's catalog by `modified` desc. As Home of the Dropbox and
 * OneDrive styles (variant `home`) it shows the 10 most recent files in a
 * flat Name / Modified / Owner table. As the Recent view of the Google Drive
 * style (variant `all`) it shows every own file and folder under period
 * headings, 50 rows at a time, with a Name / Date modified / Owner table.
 * The toolbar carries type chips and a person/name filter. Clicking a file
 * row opens it in the shared {@link FilePreviewDialog}; a folder row opens
 * the folder in My Files.
 *
 * A row is opened and downloaded only when it stands for a file or folder
 * of the owner's storage in the app's layout, and a file only through its
 * own binary that the row names (see `catalogRowTarget`). For any other
 * row, a toast says why, and nothing is read.
 *
 * @packageDocumentation
 */

import { useCallback, useMemo, useState } from 'react';
import type { FunctionComponent } from 'react';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import { useSolidAuth } from '@ldo/solid-react';
import { useProfileFacts } from '@/shared/hooks/useProfileFacts';
import { isFolderEntry, resolveCatalogUri } from '@/infrastructure/solid/catalog';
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
import { RECENT_PAGE_SIZE, RecentPeriodTable } from './RecentPeriodTable';

const NO_ROWS: readonly CatalogEntry[] = [];

/**
 * Which list the view shows: `home`, the 10 newest files (Home of the
 * Dropbox and OneDrive styles), or `all`, every own file and folder under
 * period headings (the Recent view of the Google Drive style).
 *
 * @public
 */
export type RecentViewVariant = 'home' | 'all';

/**
 * Props for {@link RecentView}.
 *
 * @public
 */
export interface RecentViewProps {
  /** Defaults to `home`. */
  variant?: RecentViewVariant;
  /** Opens an own folder in My Files; the `all` variant lists folders too. */
  onOpenFolder?: (uri: string) => void;
}

/**
 * How many rows of the `all` variant are shown: {@link RECENT_PAGE_SIZE}
 * at first, and again after every change of the filter.
 */
function useShownRows(filterKey: string): readonly [number, () => void] {
  const [state, setState] = useState({ filterKey, shown: RECENT_PAGE_SIZE });
  // Adjusted during render, as the project's react-hooks rules ask.
  if (state.filterKey !== filterKey) setState({ filterKey, shown: RECENT_PAGE_SIZE });
  const showMore = useCallback(() => setState((current) => ({ ...current, shown: current.shown + RECENT_PAGE_SIZE })), []);
  return [state.filterKey === filterKey ? state.shown : RECENT_PAGE_SIZE, showMore] as const;
}

/**
 * Renders the Home / Recent view body.
 *
 * @public
 */
export const RecentView: FunctionComponent<RecentViewProps> = ({ variant = 'home', onOpenFolder }) => {
  const translate = useStyleLabel();
  const { session, fetch: solidFetch } = useSolidAuth();
  const { storageRootUri } = useDriveInitialization();
  const profile = useProfileFacts(session.webId);
  const catalogUri = resolveCatalogUri(profile, storageRootUri);
  const { entries: fileEntries, folderEntries, loading } = useCatalog(catalogUri);
  const showsAll = variant === 'all';
  // The Recent view lists folders too, but not the storage root (My Files
  // itself), which is the one folder without a parent.
  const catalogEntries = useMemo(() => {
    if (!showsAll) return fileEntries;
    const folders = (folderEntries ?? NO_ROWS).filter((entry) => !!entry.parentUri);
    return [...fileEntries, ...folders];
  }, [showsAll, fileEntries, folderEntries]);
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
      if (isFolderEntry(entry)) {
        if (result.ok && result.target.kind === 'folder') {
          onOpenFolder?.(result.target.containerUri);
          return;
        }
        const problem = result.ok ? 'notInLayout' : result.problem;
        showError(translate('catalogRowTarget.openRefused', { reason: translate(`catalogRowTarget.${problem}`) }));
        return;
      }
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
    [storageRootUri, session.webId, catalogUri, showError, translate, onOpenFolder],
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
  } = useRecentFilters({ catalogEntries, ownerName, limit: showsAll ? null : undefined });
  const [shown, showMore] = useShownRows(`${query}\n${[...selectedChips].join('|')}`);
  // The periods are counted from when the list was last read or filtered.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(() => new Date(), [visibleEntries]);
  const viewId = showsAll ? 'recently-changed' : 'recent';

  // Only show the spinner on the first, empty load. A background
  // revalidation flips `loading` again but keeps entries around (see useCatalog).
  if (loading && catalogEntries.length === 0) {
    return (
      <onedrive-view data-view-id={viewId}>
        <div className="spinner" />
        <span>
          {translate('oneDriveLayout.recentView.loading', 'Loading recent files…')}
        </span>
      </onedrive-view>
    );
  }

  return (
    <onedrive-view data-view-id={viewId}>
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

      {!showsAll ? (
        <RecentFilesTable
          entries={visibleEntries}
          ownerName={ownerName}
          onOpen={handleOpen}
        />
      ) : visibleEntries.length === 0 ? (
        <p className="odl-recent-empty">
          {catalogEntries.length === 0
            ? translate('oneDriveLayout.recentView.empty', 'No recent files yet. Files you add or change will show up here.')
            : translate('oneDriveLayout.recentView.noMatch', 'No recent files match the filter.')}
        </p>
      ) : (
        <RecentPeriodTable
          entries={visibleEntries}
          shown={shown}
          onShowMore={showMore}
          ownerName={ownerName}
          onOpen={handleOpen}
          now={now}
        />
      )}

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
