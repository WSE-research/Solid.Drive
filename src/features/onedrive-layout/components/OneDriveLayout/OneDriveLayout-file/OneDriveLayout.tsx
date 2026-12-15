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
 * The root element sets two CSS hooks: `data-rail-expanded`
 * (mirrors `useNavRailExpanded`) and `data-view` (the active view id).
 *
 * @packageDocumentation
 */

import type { FunctionComponent } from 'react';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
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
import { TopBar } from '@/features/onedrive-layout/components/TopBar';
import { ContextualToolbar } from '@/features/onedrive-layout/components/ContextualToolbar';
import { SelectionActions } from '@/features/onedrive-layout/components/SelectionActions';
import { DetailPanel } from '@/features/onedrive-layout/components/DetailPanel';
import { ShareDialog } from '@/features/onedrive-layout/components/ShareDialog';
import { useRefreshCatalogsOnFocus } from '@/shared/hooks/useRefreshCatalogsOnFocus';
import { CloseIcon } from '@/features/onedrive-layout/icons';
import { RecentView } from '@/features/onedrive-layout/components/views/RecentView';
import { MyFilesView } from '@/features/onedrive-layout/components/views/MyFilesView';
import { SharedView } from '@/features/onedrive-layout/components/views/SharedView';
import { RequestsView } from '@/features/onedrive-layout/components/views/RequestsView';
import { PeopleView } from '@/features/onedrive-layout/components/views/PeopleView';
import { TrashView } from '@/features/onedrive-layout/components/views/TrashView';
import { containerUriFromCatalogUri } from '@/features/onedrive-layout/formatting';
import { checkItemRow } from '@/infrastructure/solid/catalogRowTarget';
import type { ItemRowCheck } from '@/infrastructure/solid/catalogRowTarget';
import { useViewParam, type ViewId } from '@/features/onedrive-layout/hooks/useViewParam';
import { useMyFilesSort } from '@/features/onedrive-layout/hooks/useMyFilesSort';
import { useSelectedResource } from '@/features/onedrive-layout/hooks/useSelectedResource';
import { useNavRailExpanded } from '@/features/onedrive-layout/hooks/useNavRailExpanded';
import type { SelectedResource } from '@/features/onedrive-layout/hooks/useSelectedResource';
import { INDEX_FILE } from '@/config';
import type { CatalogEntry, SharedEntry } from '@/types';
import '@/features/onedrive-layout/OneDriveLayout.css';
import '@/features/onedrive-layout/OneDriveLayout.light.css';
// Loaded last so the accent color-scheme overrides win the cascade.
import '@/features/onedrive-layout/OneDriveLayout.schemes.css';
// After the schemes: each theme's surfaces and geometry win unconditionally,
// while its accent stays scoped to the default scheme. Order between the
// theme files is irrelevant — they key off different data-theme values.
import '@/features/onedrive-layout/DropboxTheme.css';
import '@/features/onedrive-layout/GoogleDriveTheme.css';

const NOOP = (): void => {};

const VIEW_TITLE_KEYS: Record<ViewId, string> = {
  recent: 'oneDriveLayout.viewTitle.recent',
  'my-files': 'oneDriveLayout.viewTitle.myFiles',
  shared: 'oneDriveLayout.viewTitle.shared',
  requests: 'oneDriveLayout.viewTitle.requests',
  people: 'oneDriveLayout.viewTitle.people',
  trash: 'oneDriveLayout.viewTitle.trash',
};

/**
 * Builds a {@link SharedEntry} from the current selection and its catalog entry.
 * Catalog-backed fields fall back to the selection name and empty
 * values when no entry exists, which keeps the share flow usable for
 * folders and for freshly uploaded files not yet in the catalog.
 *
 * @remarks
 * `metadataUri` is `<selection>/index.ttl`, the key under which the item
 * is listed in a contact's shared catalog, except for a row that stands
 * for nothing of the owner's (`check.refusal`, see `catalogRowTarget`):
 * then it is the row itself, so that sharing and deleting check the row
 * the catalog holds, not an address made up from the selection. The
 * binary is the row's only when it is the file's own.
 *
 * @internal
 */
const buildSharedEntry = (
  selection: NonNullable<SelectedResource>,
  entry: CatalogEntry | undefined,
  check: ItemRowCheck,
): SharedEntry => ({
  metadataUri: entry && check.refusal ? entry.uri : `${selection.uri}${INDEX_FILE}`,
  binaryUri: check.binaryUri ?? selection.uri,
  classUri: entry?.conformsTo ?? '',
  mediaType: entry?.mediaType ?? '',
  byteSize: entry?.byteSize ?? 0,
  title: entry?.title ?? selection.name,
  description: entry?.description ?? '',
  modified: entry?.modified ?? '',
  parentUri: entry?.parentUri ?? '',
});

/**
 * Renders the OneDrive-inspired application shell.
 *
 * @public
 */
export const OneDriveLayout: FunctionComponent = () => {
  const [translate] = useTranslation();
  const [view, setView] = useViewParam();
  const [navRailExpanded] = useNavRailExpanded();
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
  const { storageRootUri } = useDriveInitialization();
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

  // Shared, People, and Recent each render their own toolbar inline,
  // so we suppress the standard page-header for those views. Shared
  // additionally takes over the main grid slot.
  const isMyFilesView = view === 'my-files';
  const isSharedView = view === 'shared';
  const isPeopleView = view === 'people';
  const isRecentView = view === 'recent';

  return (
    <onedrive-layout
      data-testid="onedrive-layout-root"
      data-rail-expanded={navRailExpanded ? 'true' : 'false'}
      data-view={view}
    >
      <TopBar
        searchValue={searchValue}
        onSearchChange={setSearchValue}
        webId={webId}
        profileName={profileName}
        avatarSrc={avatarSrc}
      />
      <NavRail
        onNewFolder={requestNewFolder}
        onFilesPicked={handleFilesPicked}
        accountName={profileName}
      />
      {isSharedView ? (
        <SharedView />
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
            {view === 'recent' && <RecentView />}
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
        />
      )}
    </onedrive-layout>
  );
};
