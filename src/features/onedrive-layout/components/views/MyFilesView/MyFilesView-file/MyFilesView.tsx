/**
 * My Files view: the pod browser inside the OneDrive layout.
 *
 * Owns:
 *   - Folder navigation via {@link useNavigationHistory}, which wraps
 *     `useDriveInitialization` so browser back/forward and per-folder
 *     scroll position both work.
 *   - Drag-and-drop uploads at both the panel level and per folder,
 *     feeding the `useUploadQueue` hook that surfaces in-flight progress.
 *   - The local `prefilledFile` used by the upload form when the user
 *     drops a single file on the panel or picks one via the rail's
 *     Create menu (the picked file flows in via the `pickedFile` prop).
 *   - Branching between the browse table ({@link MyFilesTable}) and the
 *     search results table ({@link MyFilesSearchTable}).
 *
 * The page heading and contextual toolbar (Sort / Details) live in
 * {@link OneDriveLayout}'s page header, not in this component.
 *
 * @packageDocumentation
 */

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import type { DragEvent, FunctionComponent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigationHistory } from '@/features/onedrive-layout/hooks/useNavigationHistory';
import { useResource, useSolidAuth } from '@ldo/solid-react';
import { useProfileFacts } from '@/shared/hooks/useProfileFacts';
import { useDriveInitialization } from '@/features/file-explorer/hooks/useDriveInitialization';
import { useCatalogBreadcrumbs } from '@/features/file-explorer/hooks/useCatalogBreadcrumbs';
import { useCatalogVersion } from '@/shared/hooks/useCatalogVersion';
import { useFileSearch } from '@/features/file-explorer/hooks/useFileSearch';
import { useUploadQueue } from '@/features/file-explorer/hooks/useUploadQueue';
import { DropZone } from '@/features/file-explorer/components/DropZone';
import { CatalogProblemNotice } from '@/features/file-explorer/components/CatalogProblemNotice';
import { UploadTray } from '@/features/file-explorer/components/UploadTray';
import { NewFolderDialog } from '@/features/onedrive-layout/components/NewFolderDialog';
import { FileUpload } from '@/features/file-explorer/components/FileUpload';
import { hasUnsupportedFolderDrop } from '@/features/file-explorer/services/dragAndDrop';
import { useNotifications } from '@/shared/contexts/NotificationContext';
import { isSolidContainer } from '@/infrastructure/solid/resourceGuards';
import { isVisibleContainer, isVisibleLeafOfPod } from '@/features/file-explorer/services/fileFilter';
import type { SolidLeaf } from '@ldo/connected-solid';
import type { SelectedResource } from '@/features/onedrive-layout/hooks/useSelectedResource';
import type { SortState } from '@/features/onedrive-layout/hooks/useMyFilesSort';
import { MyFilesTable } from './MyFilesTable';
import { MyFilesSearchTable } from './MyFilesSearchTable';
import { decodeUriTail } from '@/features/onedrive-layout/formatting';

interface MyFilesViewProps {
  searchValue: string;
  sort: SortState;
  /** Called when a column header changes the sort. Without it the headers are plain labels. */
  onSortChange?: (next: SortState) => void;
  showNewFolder: boolean;
  showUpload: boolean;
  pickedFile?: File;
  onNewFolderDone: () => void;
  onUploadDone: () => void;
  onRequestUpload: () => void;
  selectedUri?: string;
  onSelect: (next: NonNullable<SelectedResource>) => void;
  /**
   * Counter the parent shell bumps when the open folder needs to be
   * re-read from the pod. Only the change matters, the value is opaque.
   */
  refreshNonce?: number;
}

/**
 * Renders the My Files pod browser. See the file-level docstring.
 *
 * @public
 */
export const MyFilesView: FunctionComponent<MyFilesViewProps> = ({
  searchValue,
  sort,
  onSortChange,
  showNewFolder,
  showUpload,
  pickedFile,
  onNewFolderDone,
  onUploadDone,
  onRequestUpload,
  selectedUri,
  onSelect,
  refreshNonce,
}) => {
  const [translate] = useTranslation();
  const { session } = useSolidAuth();
  const profile = useProfileFacts(session.webId);

  const {
    storageRootUri,
    currentUri,
    setCurrentUri,
    setBreadcrumbs,
    rootLabel,
    noStorageDetected,
    handleRetryStorage,
  } = useDriveInitialization();

  const {
    catalogUri,
    profileHasCatalog,
    catalogEntries,
    catalogContainerUris,
    folderTitles,
    breadcrumbs,
    catalogProblem,
  } = useCatalogBreadcrumbs({ profile, storageRootUri, currentUri, rootLabel });
  // Drives the container re-read below so uploads and deletes show up
  // without a manual refresh.
  const catalogVersion = useCatalogVersion(catalogUri);

  const {
    navigate: navigateToFolder,
    navigateToCrumb,
    attachScrollContainer,
  } = useNavigationHistory({
    currentUri,
    breadcrumbs,
    setCurrentUri,
    setBreadcrumbs,
  });
  const { debouncedQuery, results: searchResults } = useFileSearch(
    catalogEntries,
    searchValue,
  );
  const isSearching = debouncedQuery.length > 0;

  const safeCatalogUri = catalogUri ?? '';
  const {
    items: uploadItems,
    enqueueInstant,
    dismiss: dismissUpload,
    retry: retryUpload,
  } = useUploadQueue({ catalogUri: safeCatalogUri, profileHasCatalog, catalogEntries, storageRootUri });

  const { showError } = useNotifications();

  const [dragState, setDragState] = useState<
    'idle' | 'over-panel' | 'over-card'
  >('idle');
  const dragCounterRef = useRef(0);
  const isOverPanel = dragState === 'over-panel';
  const [prefilledFile, setPrefilledFile] = useState<File | undefined>(
    pickedFile,
  );

  // Subscribes to the pod's notifications endpoint so changes from
  // another tab, device, or a contact sharing a file trigger a
  // re-render. Pods without the protocol just fall back to manual reads.
  const currentContainer = useResource(currentUri, { subscribe: true });

  // Read through a ref, not an effect dependency, because the resource
  // hook mutates the container in place rather than returning a new
  // reference on update.
  const currentContainerRef = useRef(currentContainer);
  useEffect(() => {
    currentContainerRef.current = currentContainer;
  }, [currentContainer]);

  const [, setReloadTick] = useState(0);
  useEffect(() => {
    if (!refreshNonce && !catalogVersion) return;
    const container = currentContainerRef.current;
    if (!isSolidContainer(container)) return;
    let cancelled = false;
    void container.read().then(() => {
      if (!cancelled) setReloadTick((current) => current + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [refreshNonce, catalogVersion]);

  const currentFolderLabel =
    breadcrumbs.length > 0
      ? breadcrumbs[breadcrumbs.length - 1].label
      : translate('fileExplorer.myDrive');

  // Clear the prefilled file when the user navigates folders. The reset
  // happens during render rather than in an effect so we avoid the
  // cascading-render anti-pattern.
  // https://react.dev/reference/react/useState#storing-information-from-previous-renders
  const [previousUri, setPreviousUri] = useState(currentUri);
  if (previousUri !== currentUri) {
    setPreviousUri(currentUri);
    setPrefilledFile(undefined);
  }

  // Same approach for the pickedFile prop.
  const [previousPickedFile, setPreviousPickedFile] = useState(pickedFile);
  if (previousPickedFile !== pickedFile) {
    setPreviousPickedFile(pickedFile);
    if (pickedFile) setPrefilledFile(pickedFile);
  }

  const handleDragEnter = useCallback((event: DragEvent<HTMLElement>) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragCounterRef.current += 1;
    setDragState((current) =>
      current === 'over-card' ? 'over-card' : 'over-panel',
    );
  }, []);

  const handleDragOver = useCallback((event: DragEvent<HTMLElement>) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
  }, []);

  const handleDragLeave = useCallback(() => {
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) setDragState('idle');
  }, []);

  const dispatchDrop = useCallback(
    (files: File[], destinationUri: string, destinationLabel: string) => {
      if (files.length === 0) return;
      // Single-file drops on the current container open the upload form
      // prefilled with the file. Folder-row drops or multi-file drops go
      // straight to the queue.
      if (files.length === 1 && destinationUri === currentUri) {
        setPrefilledFile(files[0]);
        onRequestUpload();
        return;
      }
      enqueueInstant(files, destinationUri, destinationLabel);
    },
    [enqueueInstant, currentUri, onRequestUpload],
  );

  const handlePanelDrop = useCallback(
    (event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      dragCounterRef.current = 0;
      setDragState('idle');
      if (hasUnsupportedFolderDrop(event.dataTransfer)) {
        showError(translate('fileExplorer.unsupportedFolderDrop'));
        return;
      }
      if (!currentUri) return;
      const files = Array.from(event.dataTransfer.files);
      dispatchDrop(files, currentUri, currentFolderLabel);
    },
    [currentUri, currentFolderLabel, dispatchDrop, showError, translate],
  );

  const handleFolderDragOverChange = useCallback((isOver: boolean) => {
    setDragState(isOver ? 'over-card' : 'over-panel');
  }, []);

  const handleFolderDrop = useCallback(
    (
      files: File[],
      targetUri: string,
      dataTransfer: DataTransfer | null,
    ) => {
      dragCounterRef.current = 0;
      setDragState('idle');
      if (hasUnsupportedFolderDrop(dataTransfer)) {
        showError(translate('fileExplorer.unsupportedFolderDrop'));
        return;
      }
      dispatchDrop(files, targetUri, folderTitles.get(targetUri) ?? decodeUriTail(targetUri));
    },
    [dispatchDrop, showError, translate, folderTitles],
  );

  const handleUploadSuccess = useCallback(() => {
    setPrefilledFile(undefined);
    onUploadDone();
  }, [onUploadDone]);

  const handleNewFolderOpenChange = useCallback(
    (open: boolean) => {
      if (!open) onNewFolderDone();
    },
    [onNewFolderDone],
  );

  if (noStorageDetected) {
    return (
      <onedrive-view>
        <p>{translate('fileExplorer.noStorageFound')}</p>
        <button
          type="button"
          className="btn btn--ghost btn--small"
          onClick={handleRetryStorage}
        >
          {translate('fileExplorer.retry')}
        </button>
      </onedrive-view>
    );
  }

  if (!currentContainer) {
    return (
      <onedrive-view>
        <div className="spinner" />
        <span>{translate('fileExplorer.connecting')}</span>
      </onedrive-view>
    );
  }

  const containerIsContainer = isSolidContainer(currentContainer);
  const entries = containerIsContainer ? currentContainer.children() : [];
  const folderEntries = entries
    .filter(isSolidContainer)
    .filter((entry) => isVisibleContainer(entry, storageRootUri ?? ""));
  const leafEntries = entries
    .filter((entry) => !isSolidContainer(entry))
    .filter((entry) => isVisibleLeafOfPod(entry as SolidLeaf, storageRootUri)) as SolidLeaf[];

  const showBreadcrumb = breadcrumbs.length > 1;
  const lastCrumbIndex = breadcrumbs.length - 1;
  const breadcrumbLabel = translate('oneDriveLayout.breadcrumb', 'Breadcrumb');
  const canShowUpload = showUpload && containerIsContainer && !!catalogUri;
  const canShowNewFolderDialog = containerIsContainer && !!catalogUri;

  return (
    <onedrive-view
      ref={attachScrollContainer}
      data-view-id="my-files"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handlePanelDrop}
    >
      <CatalogProblemNotice problem={catalogProblem} catalogUri={catalogUri} />
      {isSearching ? (
        <MyFilesSearchTable
          query={debouncedQuery}
          results={searchResults}
          selectedUri={selectedUri}
          onSelect={onSelect}
        />
      ) : (
        <>
          {showBreadcrumb && (
            <nav className="odl-breadcrumb" aria-label={breadcrumbLabel}>
              {breadcrumbs.map((crumb, index) => {
                const isActive = index === lastCrumbIndex;
                const itemClass = isActive
                  ? 'odl-breadcrumb__item odl-breadcrumb__item--active'
                  : 'odl-breadcrumb__item';
                return (
                  <Fragment key={crumb.uri}>
                    {index > 0 && (
                      <span className="odl-breadcrumb__sep">›</span>
                    )}
                    <button
                      type="button"
                      className={itemClass}
                      onClick={() => navigateToCrumb(index, crumb.uri)}
                      disabled={isActive}
                    >
                      {crumb.label}
                    </button>
                  </Fragment>
                );
              })}
            </nav>
          )}
          <DropZone
            visible={isOverPanel}
            destinationLabel={currentFolderLabel}
          />
          {canShowUpload && storageRootUri && (
            <FileUpload
              mainContainer={currentContainer}
              catalogUri={catalogUri}
              profileHasCatalog={profileHasCatalog}
              storageRootUri={storageRootUri}
              catalogEntries={catalogEntries}
              onUploadSuccess={handleUploadSuccess}
              prefilledFile={prefilledFile}
            />
          )}
          {canShowNewFolderDialog && catalogUri && storageRootUri && (
            <NewFolderDialog
              open={showNewFolder}
              parentContainer={currentContainer}
              catalogUri={catalogUri}
              profileHasCatalog={profileHasCatalog}
              folderTitles={folderTitles}
              storageRootUri={storageRootUri}
              onOpenChange={handleNewFolderOpenChange}
            />
          )}
          <MyFilesTable
            folderEntries={folderEntries}
            leafEntries={leafEntries}
            catalogEntries={catalogEntries}
            catalogContainerUris={catalogContainerUris}
            folderTitles={folderTitles}
            sort={sort}
            onSortChange={onSortChange}
            selectedUri={selectedUri}
            onNavigate={navigateToFolder}
            onSelect={onSelect}
            onFolderDrop={handleFolderDrop}
            onFolderDragOverChange={handleFolderDragOverChange}
          />
        </>
      )}
      <UploadTray
        items={uploadItems}
        onDismiss={dismissUpload}
        onRetry={retryUpload}
      />
    </onedrive-view>
  );
};
