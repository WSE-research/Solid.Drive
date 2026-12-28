/**
 * Top-level shell for the OneDrive layout.
 *
 * Owns search, sort, selection, the details-panel toggle, and the
 * new-folder and upload state. Composes the nav rail, top bar, contextual
 * toolbar, the active view, and the detail panel. Wires the
 * selection actions (share, copy link, download, delete, plus the
 * move and rename placeholders) and the share dialog. Delete is not
 * offered for a selection the Pod or the app needs.
 *
 * The root element sets three CSS hooks: `data-rail-expanded`
 * (mirrors `useNavRailExpanded`), `data-view` (the active view id) and
 * `data-create-placement` (where the style puts the create control, see
 * `createPlacement`). In the `title-row` placement the shell draws the
 * create control in a `create-slot` on the page-title row; in the `top-bar`
 * placement it goes into the top bar and the My Files title row gets an
 * action bar (Upload, New folder); in the `rail` placement the nav rail
 * draws it.
 *
 * @packageDocumentation
 */

import type { FunctionComponent } from 'react';
import { useCallback, useMemo, useState } from 'react';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import { useSolidAuth } from '@ldo/solid-react';
import { useProfileFacts } from '@/shared/hooks/useProfileFacts';
import { useProfileDocument } from '@/shared/hooks/useProfileDocument';
import { resolveCatalogUri } from '@/infrastructure/solid/catalog';
import { getAppContainerUri } from '@/infrastructure/solid/sharedCatalog';
import { useDriveInitialization } from '@/features/file-explorer/hooks/useDriveInitialization';
import { useContacts } from '@/features/file-explorer/hooks/useContacts';
import { useCatalog } from '@/features/file-explorer/hooks/useCatalog';
import { useResourceDetails } from '@/features/onedrive-layout/hooks/useResourceDetails';
import { useOneDriveActions } from '@/features/onedrive-layout/hooks/useOneDriveActions';
import { isDeleteProtected } from '@/features/file-explorer/services/deleteProtection';
import { getProfileDisplayName } from '@/shared/utils/getProfileDisplayName';
import { NavRail } from '@/features/onedrive-layout/components/NavRail';
import { CreateActionBar, CreateMenu, useCreatePlacement } from '@/features/onedrive-layout/components/CreateMenu';
import { TopBar } from '@/features/onedrive-layout/components/TopBar';
import { ContextualToolbar } from '@/features/onedrive-layout/components/ContextualToolbar';
import { SelectionActions } from '@/features/onedrive-layout/components/SelectionActions';
import { DetailPanel } from '@/features/onedrive-layout/components/DetailPanel';
import { ShareDialog } from '@/features/onedrive-layout/components/ShareDialog';
import { useRefreshCatalogsOnFocus } from '@/shared/hooks/useRefreshCatalogsOnFocus';
import { CloseIcon } from '@/features/onedrive-layout/icons';
import { RecentView } from '@/features/onedrive-layout/components/views/RecentView';
import { HomeView } from '@/features/onedrive-layout/components/views/HomeView';
import { MyFilesView } from '@/features/onedrive-layout/components/views/MyFilesView';
import { SharedView } from '@/features/onedrive-layout/components/views/SharedView';
import { RequestsView } from '@/features/onedrive-layout/components/views/RequestsView';
import { PeopleView } from '@/features/onedrive-layout/components/views/PeopleView';
import { TrashView } from '@/features/onedrive-layout/components/views/TrashView';
import { StarredView } from '@/features/onedrive-layout/components/views/StarredView';
import { StarredProvider } from '@/features/onedrive-layout/contexts/StarredContext';
import type { SolidContainerUri } from '@ldo/connected-solid';
import { containerUriFromCatalogUri } from '@/features/onedrive-layout/formatting';
import { checkItemRow } from '@/infrastructure/solid/catalogRowTarget';
import { hasSeparateRecent, useViewParam, viewForStyle, type ViewId } from '@/features/onedrive-layout/hooks/useViewParam';
import { useStylePreference } from '@/features/onedrive-layout/hooks/useThemePreference';
import { useMyFilesSort } from '@/features/onedrive-layout/hooks/useMyFilesSort';
import { useSelectedResource } from '@/features/onedrive-layout/hooks/useSelectedResource';
import { useNavRailExpanded } from '@/features/onedrive-layout/hooks/useNavRailExpanded';
import type { CatalogEntry } from '@/types';
import { buildSharedEntry } from './buildSharedEntry';
import '@/features/onedrive-layout/OneDriveLayout.css';
import '@/features/onedrive-layout/OneDriveLayout.light.css';
// Loaded last so the accent color-scheme overrides win the cascade.
import '@/features/onedrive-layout/OneDriveLayout.schemes.css';
// The OneDrive style (measured Fluent values); scoped to data-theme="onedrive".
import '@/features/onedrive-layout/OneDriveTheme.css';
// After the schemes: each theme's surfaces and geometry win unconditionally,
// while its accent stays scoped to the default scheme. Order between the
// theme files is irrelevant — they key off different data-theme values.
import '@/features/onedrive-layout/DropboxTheme.css';
import '@/features/onedrive-layout/GoogleDriveTheme.css';

const NOOP = (): void => {};

/** Same keys as the rail items, so one override renames both. */
const VIEW_TITLE_KEYS: Record<ViewId, string> = {
  recent: 'oneDriveLayout.recent',
  'recently-changed': 'oneDriveLayout.recentView.heading',
  'my-files': 'oneDriveLayout.myFiles',
  shared: 'oneDriveLayout.shared',
  starred: 'oneDriveLayout.starred',
  requests: 'oneDriveLayout.requests',
  people: 'oneDriveLayout.people',
  trash: 'oneDriveLayout.trash',
};

/**
 * Renders the OneDrive-inspired application shell.
 *
 * @public
 */
export const OneDriveLayout: FunctionComponent = () => {
  const translate = useStyleLabel();
  const [style] = useStylePreference();
  const [requestedView, setView] = useViewParam();
  // A destination the style does not have (Starred in Dropbox, Recent in
  // Dropbox and OneDrive) shows Home instead.
  const view = viewForStyle(requestedView, style);
  // Where the product has a Recent destination, Home is an overview.
  const homeIsOverview = hasSeparateRecent(style);
  const [navRailExpanded] = useNavRailExpanded();
  const createPlacement = useCreatePlacement();
  const [searchValue, setSearchValue] = useState('');
  const { sort, setSort } = useMyFilesSort();
  const { selected, select, clear } = useSelectedResource();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [pickedFile, setPickedFile] = useState<File | undefined>();

  const { fetch: solidFetch, session } = useSolidAuth();
  void useProfileDocument(session.webId);
  const profile = useProfileFacts(session.webId);
  const { storageRootUri, setCurrentUri } = useDriveInitialization();
  const contacts = useContacts();
  // Bumped after a delete or upload so the My Files view re-reads the
  // open folder. The value is unused; only that it changes.
  const [refreshNonce, setRefreshNonce] = useState(0);
  const catalogUri = resolveCatalogUri(profile, storageRootUri);
  const { entries: catalogEntries } = useCatalog(catalogUri);

  const webId = session.webId ?? '';
  const profileName = getProfileDisplayName(profile, webId);
  const avatarSrc = profile?.img;

  // Refresh the user's own catalog plus every cached shared catalog
  // the moment the tab regains focus, so changes made from another
  // tab or device land before the user navigates back to a view.
  useRefreshCatalogsOnFocus(catalogUri);

  const catalogByContainer = useMemo(() => {
    const map = new Map<string, CatalogEntry>();
    for (const entry of catalogEntries) {
      map.set(containerUriFromCatalogUri(entry.uri), entry);
    }
    return map;
  }, [catalogEntries]);

  const appContainerUri = useMemo(
    () => (storageRootUri ? getAppContainerUri(storageRootUri) : undefined),
    [storageRootUri],
  );

  const details = useResourceDetails({
    selection: selected,
    catalogByContainer,
    rowContext: { storageRootUri, webId, catalogUri },
  });
  // Gets a new Map on every refetch, even with no real changes.
  const matchedCatalogEntry = selected ? catalogByContainer.get(selected.uri) : undefined;
  const sharedEntry = useMemo(
    () => {
      if (!selected) return null;
      const check = checkItemRow(selected.uri, matchedCatalogEntry, { storageRootUri, webId, catalogUri });
      return buildSharedEntry(selected, matchedCatalogEntry, check);
    },
    // Deliberately depending on matchedCatalogEntry's fields instead of the
    // object itself; see the comment above for why.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      selected,
      storageRootUri,
      webId,
      catalogUri,
      matchedCatalogEntry?.uri,
      matchedCatalogEntry?.accessURL,
      matchedCatalogEntry?.conformsTo,
      matchedCatalogEntry?.mediaType,
      matchedCatalogEntry?.byteSize,
      matchedCatalogEntry?.title,
      matchedCatalogEntry?.description,
      matchedCatalogEntry?.modified,
      matchedCatalogEntry?.parentUri,
    ],
  );

  const handleAfterDelete = useCallback(() => {
    clear();
    setDetailsOpen(false);
    setRefreshNonce((current) => current + 1);
  }, [clear]);

  const { removesRowOnly, handleCopyLink, handleDownload, handleDelete } = useOneDriveActions({
    selected,
    catalogByContainer,
    catalogUri,
    solidFetch,
    onAfterDelete: handleAfterDelete,
    storageRootUri,
    entry: sharedEntry,
    ownerWebId: webId,
  });

  // Folders the Pod or the app needs (the profile, the app's own folder,
  // ...) stay visible and browsable, but offer no delete action. The delete
  // services refuse them as well. A catalog row that points at one of them
  // can still be removed from the catalog on its own.
  const canDeleteSelection = useMemo(
    () => !!selected && (removesRowOnly || !isDeleteProtected(selected.uri, { storageRootUri, webId, catalogUri })),
    [selected, removesRowOnly, storageRootUri, webId, catalogUri],
  );

  const requestNewFolder = useCallback(() => {
    setView('my-files');
    setShowNewFolder(true);
  }, [setView]);
  const handleFilesPicked = useCallback(
    (files: File[]) => {
      setView('my-files');
      setPickedFile(files[0]);
      setShowUpload(true);
    },
    [setView],
  );
  const handleUploadDone = useCallback(() => {
    setShowUpload(false);
    setPickedFile(undefined);
    // Re-read the open folder so the newly uploaded container shows up
    // without the user having to refresh. The catalog re-fetch is handled
    // separately by the useCatalogVersion notification fired in useFileUpload.
    setRefreshNonce((current) => current + 1);
  }, []);

  const handleShare = useCallback(() => setShareOpen(true), []);

  // An own folder (starred, or picked on Home or in Recent) opens in My Files.
  const openOwnFolder = useCallback(
    (uri: string) => {
      setCurrentUri(uri as SolidContainerUri);
      setView('my-files');
    },
    [setCurrentUri, setView],
  );

  const handleDetailsClose = useCallback(() => {
    clear();
    setDetailsOpen(false);
  }, [clear]);

  // Clearing the selection when the active view changes is handled during
  // render to satisfy the project's react-hooks/set-state-in-effect rule.
  const [previousView, setPreviousView] = useState(view);
  if (previousView !== view) {
    setPreviousView(view);
    clear();
  }

  // Shared, People, and the recent list each render their own toolbar
  // inline, so we suppress the standard page-header for those views. Shared
  // additionally takes over the main grid slot. Home as an overview keeps
  // the page header with its title.
  const isMyFilesView = view === 'my-files';
  const isSharedView = view === 'shared';
  const isPeopleView = view === 'people';
  const isRecentView = (view === 'recent' && !homeIsOverview) || view === 'recently-changed';

  return (
    <StarredProvider storageRootUri={storageRootUri} catalogUri={catalogUri}>
      <onedrive-layout
        data-testid="onedrive-layout-root"
        data-rail-expanded={navRailExpanded ? 'true' : 'false'}
        data-view={view}
        data-create-placement={createPlacement}
      >
        <TopBar
          searchValue={searchValue}
          onSearchChange={setSearchValue}
          webId={webId}
          profileName={profileName}
          avatarSrc={avatarSrc}
          createControl={
            createPlacement === 'top-bar' ? (
              <CreateMenu
                placement="top-bar"
                labelLong={translate('oneDriveLayout.createOrUpload', 'Create or upload')}
                onNewFolder={requestNewFolder}
                onFilesPicked={handleFilesPicked}
              />
            ) : undefined
          }
        />
        <NavRail
          onNewFolder={requestNewFolder}
          onFilesPicked={handleFilesPicked}
          accountName={profileName}
          onOpenStarredFolder={openOwnFolder}
        />
        {/* While a My Files selection is active its action strip takes the
            whole title row, as the other commands give way to the selection. */}
        {createPlacement === 'title-row' && !(selected && isMyFilesView) && (
          <create-slot>
            <CreateMenu
              placement="title-row"
              labelLong={translate('oneDriveLayout.createOrUpload', 'Create or upload')}
              onNewFolder={requestNewFolder}
              onFilesPicked={handleFilesPicked}
            />
          </create-slot>
        )}
        {isSharedView ? (
          <SharedView onOpenOwnFolder={openOwnFolder} />
        ) : (
          <>
            {!isPeopleView && !isRecentView && (
            <page-header
              data-selection-active={selected && isMyFilesView ? 'true' : undefined}
            >
              {selected && isMyFilesView ? (
                <SelectionActions
                  selection={selected}
                  onShare={handleShare}
                  onCopyLink={handleCopyLink}
                  onDelete={handleDelete}
                  canDelete={canDeleteSelection}
                  onDownload={handleDownload}
                  onMoveTo={NOOP}
                  onRename={NOOP}
                />
              ) : (
                <h1 className="odl-page-title">{translate(VIEW_TITLE_KEYS[view])}</h1>
              )}
              {createPlacement === 'top-bar' && isMyFilesView && !selected && (
                <CreateActionBar onNewFolder={requestNewFolder} onFilesPicked={handleFilesPicked} />
              )}
              <page-header-right>
                {selected && isMyFilesView && (
                  <button
                    type="button"
                    className="odl-selection-badge"
                    aria-label={translate(
                      'oneDriveLayout.action.clearSelection',
                      'Clear selection',
                    )}
                    onClick={clear}
                  >
                    <CloseIcon aria-hidden focusable={false} />
                    <span>
                      {translate('oneDriveLayout.action.selectionCount', '{{count}} selected', {
                        count: 1,
                      })}
                    </span>
                  </button>
                )}
                {isMyFilesView && (
                  <ContextualToolbar
                    sort={sort}
                    onSortChange={setSort}
                    detailsOpen={detailsOpen}
                    onToggleDetails={() => setDetailsOpen((open) => !open)}
                  />
                )}
              </page-header-right>
            </page-header>
            )}
            <main data-view={view} className="odl-main">
              {isMyFilesView && (
                <MyFilesView
                  searchValue={searchValue}
                  sort={sort}
                  onSortChange={setSort}
                  showNewFolder={showNewFolder}
                  showUpload={showUpload}
                  pickedFile={pickedFile}
                  onNewFolderDone={() => setShowNewFolder(false)}
                  onUploadDone={handleUploadDone}
                  onRequestUpload={() => setShowUpload(true)}
                  selectedUri={selected?.uri}
                  onSelect={select}
                  refreshNonce={refreshNonce}
                />
              )}
              {view === 'recent' &&
                (homeIsOverview ? (
                  <HomeView storageRootUri={storageRootUri} catalogUri={catalogUri} onOpenFolder={openOwnFolder} />
                ) : (
                  <RecentView />
                ))}
              {view === 'recently-changed' && <RecentView variant="all" onOpenFolder={openOwnFolder} />}
              {view === 'starred' && <StarredView onOpenFolder={openOwnFolder} />}
              {view === 'requests' && <RequestsView />}
              {view === 'people' && <PeopleView />}
              {view === 'trash' && <TrashView catalogUri={catalogUri} />}
            </main>
          </>
        )}
        {isMyFilesView && (
          <DetailPanel
            open={detailsOpen}
            selected={selected}
            details={details}
            catalogUri={catalogUri}
            onClose={handleDetailsClose}
          />
        )}
        {selected && catalogUri && appContainerUri && sharedEntry && (
          <ShareDialog
            open={shareOpen}
            onOpenChange={setShareOpen}
            containerUri={selected.uri}
            catalogUri={catalogUri}
            appContainerUri={appContainerUri}
            contacts={contacts}
            sharedEntry={sharedEntry}
            storageRootUri={storageRootUri}
            catalogRow={matchedCatalogEntry}
            isFolder={selected.kind === 'folder'}
          />
        )}
      </onedrive-layout>
    </StarredProvider>
  );
};
